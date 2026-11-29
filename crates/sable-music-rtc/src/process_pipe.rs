use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::{Child, Command};

const MAX_CAPTURED_STDERR: usize = 2048;

pub(crate) struct PlayParams {
    pub(crate) generation: u64,
    pub(crate) ffmpeg_bin: String,
    pub(crate) ytdlp_bin: Option<String>,
    pub(crate) ytdlp_args: Vec<String>,
    pub(crate) cookies_file: Option<String>,
    pub(crate) stream_url: Option<String>,
    pub(crate) start_ms: u64,
    pub(crate) loudnorm_enabled: bool,
}

pub(crate) struct TempCookieFile {
    pub(crate) src: PathBuf,
    pub(crate) temp: PathBuf,
}

impl TempCookieFile {
    pub(crate) fn persist_back(&self) {
        let Ok(bytes) = std::fs::read(&self.temp) else {
            return;
        };
        if bytes.len() >= 100
            && let Err(error) = std::fs::write(&self.src, &bytes)
        {
            tracing::debug!(%error, "could not persist refreshed cookies back to source file");
        }
    }
}

impl Drop for TempCookieFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.temp);
    }
}

pub(crate) fn stage_cookies(
    src: &Path,
    generation: u64,
    attempt: u8,
) -> Option<TempCookieFile> {
    if !src.exists() {
        return None;
    }
    let temp = std::env::temp_dir().join(format!(
        "sable-rtc-cookies-{}-{generation}-{attempt}.txt",
        std::process::id()
    ));
    if let Err(error) = std::fs::copy(src, &temp) {
        tracing::warn!(%error, "failed to copy cookies file for worker playback");
        return None;
    }
    Some(TempCookieFile {
        src: src.to_path_buf(),
        temp,
    })
}

pub(crate) fn spawn_ytdlp_process(
    params: &PlayParams,
    staged_cookies: Option<&TempCookieFile>,
) -> Option<Child> {
    let ytdlp_bin = params.ytdlp_bin.as_ref()?;
    let mut cmd = Command::new(ytdlp_bin);
    if let Some(file) = staged_cookies {
        cmd.args(["--cookies", &file.temp.display().to_string()]);
    }
    cmd.args(&params.ytdlp_args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    match cmd.spawn() {
        Ok(child) => Some(child),
        Err(error) => {
            tracing::error!(%error, "failed to spawn yt-dlp");
            None
        }
    }
}

pub(crate) fn spawn_ffmpeg_process(params: &PlayParams, piped_input: bool) -> Option<Child> {
    let mut cmd = Command::new(&params.ffmpeg_bin);
    cmd.args(["-nostdin", "-hide_banner", "-loglevel", "error"]);
    if piped_input {
        cmd.args(["-i", "pipe:0", "-vn"]);
        if params.start_ms > 0 {
            let start_secs = format!("{}.{:03}", params.start_ms / 1000, params.start_ms % 1000);
            cmd.args(["-ss", &start_secs]);
        }
    } else {
        let url = params.stream_url.as_ref()?;
        cmd.args([
            "-reconnect",
            "1",
            "-reconnect_streamed",
            "1",
            "-reconnect_delay_max",
            "5",
        ]);
        if params.start_ms > 0 {
            let start_secs = format!("{}.{:03}", params.start_ms / 1000, params.start_ms % 1000);
            cmd.args(["-ss", &start_secs]);
        }
        cmd.args(["-i", url, "-vn"]);
    }
    if params.loudnorm_enabled {
        cmd.args(["-af", "loudnorm=I=-16:TP=-1.5:LRA=11"]);
    }
    cmd.args(["-f", "s16le", "-ac", "2", "-ar", "48000", "pipe:1"])
        .stdin(if piped_input {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    match cmd.spawn() {
        Ok(child) => Some(child),
        Err(error) => {
            tracing::error!(%error, "failed to spawn ffmpeg");
            None
        }
    }
}

pub(crate) fn spawn_stderr_collector<R>(reader: Option<R>) -> tokio::task::JoinHandle<String>
where
    R: AsyncRead + Unpin + Send + 'static,
{
    tokio::spawn(async move {
        let Some(mut reader) = reader else {
            return String::new();
        };
        let mut buf = Vec::new();
        let mut chunk = [0u8; 512];
        while let Ok(n) = reader.read(&mut chunk).await {
            if n == 0 {
                break;
            }
            let remaining = MAX_CAPTURED_STDERR.saturating_sub(buf.len());
            if remaining > 0
                && let Some(slice) = chunk.get(..n.min(remaining))
            {
                buf.extend_from_slice(slice);
            }
        }
        String::from_utf8_lossy(&buf).trim().to_owned()
    })
}

pub(crate) async fn read_stderr_task(handle: tokio::task::JoinHandle<String>) -> String {
    match tokio::time::timeout(Duration::from_millis(300), handle).await {
        Ok(Ok(text)) => text,
        _ => String::new(),
    }
}

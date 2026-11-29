use std::borrow::Cow;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use livekit::webrtc::audio_frame::AudioFrame;
use livekit::webrtc::audio_source::native::NativeAudioSource;
use tokio::io::AsyncReadExt;
use tokio_util::sync::CancellationToken;

pub(crate) use crate::process_pipe::PlayParams;
use crate::process_pipe::{
    read_stderr_task, spawn_ffmpeg_process, spawn_stderr_collector, spawn_ytdlp_process,
    stage_cookies,
};

const SAMPLE_RATE: u32 = 48_000;
const CHANNELS: u32 = 2;
const SAMPLES_PER_CHANNEL: u32 = 960;
const SAMPLES_PER_CHANNEL_USIZE: usize = 960;
const CHANNELS_USIZE: usize = 2;
const FRAME_BYTES: usize = SAMPLES_PER_CHANNEL_USIZE * CHANNELS_USIZE * 2;
const FRAME_DURATION_MS: u64 = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StreamOutcome {
    Finished,
    Cancelled,
    Failed,
}

impl StreamOutcome {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Finished => "finished",
            Self::Cancelled => "cancelled",
            Self::Failed => "failed",
        }
    }
}

#[derive(Clone)]
pub(crate) struct PlaybackHandle {
    paused: Arc<AtomicBool>,
    cancel: CancellationToken,
}

impl PlaybackHandle {
    pub(crate) fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::Release);
    }

    pub(crate) fn cancel(&self) {
        self.cancel.cancel();
    }
}

pub(crate) fn spawn_audio_stream<FStarted, FDone>(
    params: PlayParams,
    source: NativeAudioSource,
    on_started: FStarted,
    on_done: FDone,
) -> PlaybackHandle
where
    FStarted: FnOnce() + Send + 'static,
    FDone: FnOnce(StreamOutcome) + Send + 'static,
{
    let paused = Arc::new(AtomicBool::new(false));
    let cancel = CancellationToken::new();
    let handle = PlaybackHandle {
        paused: paused.clone(),
        cancel: cancel.clone(),
    };

    tokio::spawn(async move {
        let mut on_started = Some(on_started);
        let outcome = if params.ytdlp_bin.is_some() {
            let has_cookies = params.cookies_file.is_some();
            let (first_outcome, frames) =
                run_pipeline(&params, has_cookies, 0, &source, &paused, &cancel, &mut on_started)
                    .await;
            if first_outcome == StreamOutcome::Failed
                && frames == 0
                && has_cookies
                && !cancel.is_cancelled()
            {
                tracing::warn!(
                    generation = params.generation,
                    "yt-dlp piped stream failed with cookies; retrying without cookies"
                );
                run_pipeline(&params, false, 1, &source, &paused, &cancel, &mut on_started)
                    .await
                    .0
            } else {
                first_outcome
            }
        } else {
            run_pipeline(&params, false, 0, &source, &paused, &cancel, &mut on_started)
                .await
                .0
        };
        on_done(outcome);
    });

    handle
}

async fn run_pipeline<FStarted>(
    params: &PlayParams,
    use_cookies: bool,
    attempt: u8,
    source: &NativeAudioSource,
    paused: &AtomicBool,
    cancel: &CancellationToken,
    on_started: &mut Option<FStarted>,
) -> (StreamOutcome, u64)
where
    FStarted: FnOnce() + Send + 'static,
{
    let staged_cookies = if use_cookies {
        params
            .cookies_file
            .as_deref()
            .and_then(|path| stage_cookies(Path::new(path), params.generation, attempt))
    } else {
        None
    };

    let mut yt_child = if params.ytdlp_bin.is_some() {
        let Some(child) = spawn_ytdlp_process(params, staged_cookies.as_ref()) else {
            return (StreamOutcome::Failed, 0);
        };
        Some(child)
    } else {
        None
    };

    let piped_input = yt_child.is_some();
    let Some(mut ff_child) = spawn_ffmpeg_process(params, piped_input) else {
        if let Some(mut yt) = yt_child {
            let _ = yt.kill().await;
        }
        return (StreamOutcome::Failed, 0);
    };

    let yt_err_task = yt_child
        .as_mut()
        .map(|yt| spawn_stderr_collector(yt.stderr.take()));
    let ff_err_task = spawn_stderr_collector(ff_child.stderr.take());

    let pump_task = yt_child
        .as_mut()
        .and_then(|yt| yt.stdout.take().zip(ff_child.stdin.take()))
        .map(|(mut yt_out, mut ff_in)| {
            tokio::spawn(async move {
                let _ = tokio::io::copy(&mut yt_out, &mut ff_in).await;
            })
        });

    let Some(mut ff_stdout) = ff_child.stdout.take() else {
        if let Some(pump) = pump_task {
            pump.abort();
        }
        let _ = ff_child.kill().await;
        if let Some(mut yt) = yt_child {
            let _ = yt.kill().await;
        }
        return (StreamOutcome::Failed, 0);
    };

    let mut raw_buf = vec![0u8; FRAME_BYTES];
    let mut pcm_buf = vec![0i16; SAMPLES_PER_CHANNEL_USIZE * CHANNELS_USIZE];
    let mut frames_sent = 0u64;

    let outcome = loop {
        if cancel.is_cancelled() {
            let _ = ff_child.kill().await;
            break StreamOutcome::Cancelled;
        }

        if paused.load(Ordering::Acquire) {
            tokio::select! {
                () = cancel.cancelled() => {
                    let _ = ff_child.kill().await;
                    break StreamOutcome::Cancelled;
                }
                () = tokio::time::sleep(Duration::from_millis(FRAME_DURATION_MS)) => {}
            }
            continue;
        }

        let read_result = tokio::select! {
            () = cancel.cancelled() => {
                let _ = ff_child.kill().await;
                break StreamOutcome::Cancelled;
            }
            res = ff_stdout.read_exact(&mut raw_buf) => res,
        };

        match read_result {
            Ok(_) => {
                for (dst, pair) in pcm_buf.iter_mut().zip(raw_buf.chunks_exact(2)) {
                    if let (Some(&lo), Some(&hi)) = (pair.first(), pair.get(1)) {
                        *dst = i16::from_le_bytes([lo, hi]);
                    }
                }
                let frame = AudioFrame {
                    data: Cow::Borrowed(&pcm_buf),
                    sample_rate: SAMPLE_RATE,
                    num_channels: CHANNELS,
                    samples_per_channel: SAMPLES_PER_CHANNEL,
                };
                if let Err(error) = source.capture_frame(&frame).await {
                    tracing::warn!(?error, "LiveKit capture_frame failed");
                    let _ = ff_child.kill().await;
                    break StreamOutcome::Failed;
                }
                if frames_sent == 0
                    && let Some(notify) = on_started.take()
                {
                    notify();
                }
                frames_sent = frames_sent.saturating_add(1);
            }
            Err(error) if error.kind() == std::io::ErrorKind::UnexpectedEof => {
                let status = ff_child.wait().await;
                if frames_sent > 0 && status.is_ok_and(|exit| exit.success()) {
                    break StreamOutcome::Finished;
                }
                let ff_err = read_stderr_task(ff_err_task).await;
                let yt_err = match yt_err_task {
                    Some(task) => read_stderr_task(task).await,
                    None => String::new(),
                };
                tracing::warn!(
                    generation = params.generation,
                    frames_sent,
                    ffmpeg_stderr = %ff_err,
                    ytdlp_stderr = %yt_err,
                    "audio pipeline ended before completion"
                );
                break StreamOutcome::Failed;
            }
            Err(error) => {
                tracing::warn!(%error, "reading ffmpeg PCM stream failed");
                let _ = ff_child.kill().await;
                break StreamOutcome::Failed;
            }
        }
    };

    if let Some(pump) = pump_task {
        if outcome == StreamOutcome::Finished {
            let _ = tokio::time::timeout(Duration::from_secs(2), pump).await;
        } else {
            pump.abort();
        }
    }
    if let Some(mut yt) = yt_child {
        if outcome == StreamOutcome::Finished {
            if tokio::time::timeout(Duration::from_secs(2), yt.wait())
                .await
                .is_err()
            {
                let _ = yt.kill().await;
            }
        } else {
            let _ = yt.kill().await;
        }
    }
    if outcome == StreamOutcome::Finished
        && let Some(ref cookies) = staged_cookies
    {
        cookies.persist_back();
    }
    drop(staged_cookies);
    (outcome, frames_sent)
}

use std::path::{Path, PathBuf};

use thiserror::Error;
use tokio::process::Command;
use uuid::Uuid;

use crate::protocol::{MusicTrack, SearchResultItem};
use crate::ytdlp_parse::{YtDlpJson, is_playlist_url, is_youtube_url};

#[derive(Debug, Error)]
pub(crate) enum ResolveError {
    #[error("failed to execute yt-dlp: {0}")]
    Spawn(#[from] std::io::Error),
    #[error("yt-dlp failed: {0}")]
    Process(String),
    #[error("no playable audio tracks found")]
    Empty,
    #[error("failed to parse yt-dlp metadata: {0}")]
    Parse(#[from] serde_json::Error),
}

#[derive(Debug, Clone)]
pub(crate) struct ResolveOutcome {
    pub(crate) tracks: Vec<MusicTrack>,
    pub(crate) notice: Option<String>,
}

#[derive(Debug, Clone)]
pub(crate) struct YtDlpResolver {
    pub(crate) ytdlp_bin: String,
    pub(crate) cookies_file: Option<PathBuf>,
    pub(crate) pot_provider_url: Option<String>,
    pub(crate) extra_args: Vec<String>,
    pub(crate) max_playlist_items: usize,
}

struct TempCookieFile {
    src: PathBuf,
    temp: PathBuf,
}

impl TempCookieFile {
    fn persist_back(&self) {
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

impl YtDlpResolver {
    fn stage_writable_cookies(&self) -> Option<TempCookieFile> {
        let src = self.cookies_file.as_ref()?;
        if !src.exists() {
            return None;
        }
        let temp = std::env::temp_dir().join(format!("sable-ytdlp-cookies-{}.txt", Uuid::new_v4()));
        if let Err(error) = std::fs::copy(src, &temp) {
            tracing::warn!(%error, "failed to copy cookies file to writable temp path");
            return None;
        }
        Some(TempCookieFile { src: src.clone(), temp })
    }

    fn base_args(&self, cookie_path: Option<&Path>) -> Vec<String> {
        let mut args = vec![
            "--no-warnings".to_owned(),
            "--no-progress".to_owned(),
            "--ignore-errors".to_owned(),
        ];
        if let Some(path) = cookie_path {
            args.push("--cookies".to_owned());
            args.push(path.display().to_string());
        }
        if let Some(pot_url) = &self.pot_provider_url
            && !pot_url.is_empty()
        {
            args.push("--extractor-args".to_owned());
            args.push(format!("youtubepot-bgutilhttp:base_url={pot_url}"));
        }
        for extra in &self.extra_args {
            let trimmed = extra.trim();
            if !trimmed.is_empty() {
                args.push(trimmed.to_owned());
            }
        }
        args
    }

    async fn run_json(&self, extra_args: &[String], use_cookies: bool) -> Result<YtDlpJson, ResolveError> {
        let bytes = self.run_raw(extra_args, use_cookies).await?;
        Ok(serde_json::from_slice::<YtDlpJson>(&bytes)?)
    }

    fn has_active_cookies(&self) -> bool {
        self.cookies_file.as_ref().is_some_and(|p| p.exists())
    }

    pub(crate) async fn resolve_input(
        &self,
        query: &str,
        added_by: &str,
    ) -> Result<ResolveOutcome, ResolveError> {
        let trimmed = query.trim();
        let is_url = is_youtube_url(trimmed);
        let target = if is_url { trimmed.to_owned() } else { format!("ytsearch1:{trimmed}") };
        let mut args = vec!["--dump-single-json".to_owned(), "--flat-playlist".to_owned()];
        if is_url && is_playlist_url(trimmed) {
            args.push("--playlist-end".to_owned());
            args.push(self.max_playlist_items.to_string());
        } else if is_url {
            args.push("--no-playlist".to_owned());
        }
        args.push(target);

        let use_cookies = self.has_active_cookies();
        let mut notice = None;
        let json = match self.run_json(&args, use_cookies).await {
            Ok(json) => json,
            Err(err) if use_cookies => {
                tracing::warn!(%err, "yt-dlp failed with cookies; retrying without cookies");
                notice = Some(
                    "YouTube cookies may have expired — using public lookup fallback.".to_owned(),
                );
                self.run_json(&args, false).await?
            }
            Err(err) => return Err(err),
        };

        let mut tracks = Vec::new();
        if let Some(entries) = json.entries {
            for entry in entries.into_iter().take(self.max_playlist_items) {
                if !use_cookies && entry.is_premium_only() {
                    continue;
                }
                if let Some(track) = entry.into_track(added_by) {
                    tracks.push(track);
                }
            }
        } else if !use_cookies && json.is_premium_only() {
            let fallback_query = format!(
                "ytsearch1:{} {} official audio",
                json.title.as_deref().unwrap_or(""),
                json.author().as_deref().unwrap_or("")
            );
            let fallback_args = vec![
                "--dump-single-json".to_owned(),
                "--flat-playlist".to_owned(),
                fallback_query,
            ];
            if let Ok(fallback) = self.run_json(&fallback_args, false).await
                && let Some(first) = fallback.entries.into_iter().flatten().next()
                && let Some(track) = first.into_track(added_by)
            {
                tracks.push(track);
                notice = Some("Premium-only track — playing public match instead.".to_owned());
            }
        } else if let Some(track) = json.into_track(added_by) {
            tracks.push(track);
        }

        if tracks.is_empty() {
            return Err(ResolveError::Empty);
        }
        Ok(ResolveOutcome { tracks, notice })
    }

    pub(crate) async fn search(
        &self,
        query: &str,
        limit: usize,
    ) -> Result<Vec<SearchResultItem>, ResolveError> {
        let count = limit.clamp(1, 10);
        let args = vec![
            "--dump-single-json".to_owned(),
            "--flat-playlist".to_owned(),
            format!("ytsearch{count}:{}", query.trim()),
        ];
        let use_cookies = self.has_active_cookies();
        let bytes = self.run_raw_with_fallback(&args, use_cookies).await?;
        let json = serde_json::from_slice::<YtDlpJson>(&bytes)?;
        Ok(json
            .entries.into_iter().flatten()
            .filter(|entry| use_cookies || !entry.is_premium_only())
            .filter_map(YtDlpJson::into_search_item)
            .take(count)
            .collect())
    }

    pub(crate) async fn resolve_related_track(
        &self,
        seed: &MusicTrack,
        recent_video_ids: &[String],
        added_by: &str,
    ) -> Result<Option<MusicTrack>, ResolveError> {
        let use_cookies = self.has_active_cookies();
        let mix_url = format!(
            "https://www.youtube.com/watch?v={}&list=RD{}",
            seed.video_id, seed.video_id
        );
        let mix_args = vec![
            "--dump-single-json".to_owned(),
            "--flat-playlist".to_owned(),
            "--playlist-end".to_owned(),
            "15".to_owned(),
            mix_url,
        ];
        if let Ok(bytes) = self.run_raw_with_fallback(&mix_args, use_cookies).await
            && let Ok(json) = serde_json::from_slice::<YtDlpJson>(&bytes)
            && let Some(track) = Self::pick_related_entry(
                json.entries.into_iter().flatten(),
                recent_video_ids,
                use_cookies,
                added_by,
            )
        {
            return Ok(Some(track));
        }

        let query = format!(
            "ytsearch8:{} {}",
            seed.author.as_deref().unwrap_or(""),
            seed.title
        );
        let search_args = vec![
            "--dump-single-json".to_owned(),
            "--flat-playlist".to_owned(),
            query,
        ];
        let bytes = self.run_raw_with_fallback(&search_args, use_cookies).await?;
        let json = serde_json::from_slice::<YtDlpJson>(&bytes)?;
        Ok(Self::pick_related_entry(
            json.entries.into_iter().flatten(),
            recent_video_ids,
            use_cookies,
            added_by,
        ))
    }

    fn pick_related_entry(
        entries: impl IntoIterator<Item = YtDlpJson>,
        recent_video_ids: &[String],
        use_cookies: bool,
        added_by: &str,
    ) -> Option<MusicTrack> {
        for entry in entries {
            if !use_cookies && entry.is_premium_only() {
                continue;
            }
            if entry.is_live.unwrap_or(false) {
                continue;
            }
            let Some(track) = entry.into_track(added_by) else {
                continue;
            };
            if !recent_video_ids.iter().any(|id| id == &track.video_id) {
                return Some(track);
            }
        }
        None
    }

    pub(crate) fn cookies_file_path(&self) -> Option<String> {
        self.cookies_file
            .as_ref()
            .filter(|path| path.exists())
            .map(|path| path.display().to_string())
    }

    pub(crate) fn stream_args(&self, video_id: &str) -> Vec<String> {
        let mut args = self.base_args(None);
        args.extend([
            "-f".to_owned(),
            "bestaudio[acodec=opus]/bestaudio/best".to_owned(),
            "--no-playlist".to_owned(),
            "-o".to_owned(),
            "-".to_owned(),
            format!("https://www.youtube.com/watch?v={video_id}"),
        ]);
        args
    }

    async fn run_raw_with_fallback(&self, extra_args: &[String], use_cookies: bool) -> Result<Vec<u8>, ResolveError> {
        match self.run_raw(extra_args, use_cookies).await {
            Ok(out) => Ok(out),
            Err(_) if use_cookies => self.run_raw(extra_args, false).await,
            Err(err) => Err(err),
        }
    }

    async fn run_raw(&self, extra_args: &[String], use_cookies: bool) -> Result<Vec<u8>, ResolveError> {
        let staged = use_cookies.then(|| self.stage_writable_cookies()).flatten();
        let cookie_path = staged.as_ref().map(|file| file.temp.as_path());
        let mut cmd = Command::new(&self.ytdlp_bin);
        cmd.args(self.base_args(cookie_path))
            .args(extra_args)
            .kill_on_drop(true);
        let output = cmd.output().await?;
        if output.status.success() {
            if let Some(ref file) = staged {
                file.persist_back();
            }
            drop(staged);
            return Ok(output.stdout);
        }
        drop(staged);
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        Err(ResolveError::Process(if stderr.is_empty() {
            format!("exit status {}", output.status)
        } else {
            stderr
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::YtDlpResolver;
    use crate::ytdlp_parse::{is_playlist_url, is_youtube_url};

    #[test]
    fn detects_youtube_and_playlist_urls() {
        assert!(is_youtube_url("https://music.youtube.com/watch?v=dQw4w9WgXcQ"));
        assert!(is_youtube_url("https://youtu.be/dQw4w9WgXcQ"));
        assert!(!is_youtube_url("never gonna give you up"));
        assert!(!is_youtube_url("https://example.com/watch?v=123"));

        assert!(is_playlist_url("https://www.youtube.com/playlist?list=PL123"));
        assert!(is_playlist_url("https://music.youtube.com/watch?v=abc&list=RD123"));
        assert!(!is_playlist_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
    }

    #[test]
    fn stages_persists_back_and_cleans_up_cookies() {
        let src = std::env::temp_dir().join(format!("sable-src-cookies-{}.txt", uuid::Uuid::new_v4()));
        std::fs::write(&src, "# Netscape HTTP Cookie File\n").unwrap();
        let resolver = YtDlpResolver {
            ytdlp_bin: "yt-dlp".to_owned(), cookies_file: Some(src.clone()),
            pot_provider_url: None, extra_args: Vec::new(), max_playlist_items: 100,
        };
        let refreshed = format!("# Netscape HTTP Cookie File\n{}", "cookie\n".repeat(20));
        let staged_path = {
            let staged = resolver.stage_writable_cookies().unwrap();
            assert_ne!(staged.temp, src);
            assert!(staged.temp.exists());
            std::fs::write(&staged.temp, &refreshed).unwrap();
            staged.persist_back();
            staged.temp.clone()
        };
        assert!(!staged_path.exists());
        assert_eq!(std::fs::read_to_string(&src).unwrap(), refreshed);
        let _ = std::fs::remove_file(&src);
    }
}

use serde::Deserialize;
use uuid::Uuid;

use url::Url;

use crate::protocol::{MusicTrack, SearchResultItem};

pub(crate) fn is_youtube_url(raw: &str) -> bool {
    let Ok(parsed) = Url::parse(raw.trim()) else {
        return false;
    };
    if !matches!(parsed.scheme(), "http" | "https") {
        return false;
    }
    matches!(
        parsed.host_str(),
        Some(
            "youtube.com" | "www.youtube.com" | "m.youtube.com" | "music.youtube.com"
                | "youtu.be" | "youtube-nocookie.com" | "www.youtube-nocookie.com"
        )
    )
}

pub(crate) fn is_playlist_url(raw: &str) -> bool {
    let Ok(parsed) = Url::parse(raw.trim()) else {
        return false;
    };
    parsed.path() == "/playlist"
        || parsed
            .query_pairs()
            .any(|(k, v)| k == "list" && !v.is_empty())
}

#[derive(Debug, Deserialize)]
pub(crate) struct YtDlpJson {
    #[serde(default)]
    pub(crate) id: Option<String>,
    #[serde(default)]
    pub(crate) title: Option<String>,
    #[serde(default)]
    pub(crate) uploader: Option<String>,
    #[serde(default)]
    pub(crate) channel: Option<String>,
    #[serde(default)]
    pub(crate) artist: Option<String>,
    #[serde(default)]
    pub(crate) duration: Option<f64>,
    #[serde(default)]
    pub(crate) thumbnail: Option<String>,
    #[serde(default)]
    pub(crate) webpage_url: Option<String>,
    #[serde(default)]
    pub(crate) url: Option<String>,
    #[serde(default)]
    pub(crate) is_live: Option<bool>,
    #[serde(default)]
    pub(crate) availability: Option<String>,
    #[serde(default)]
    pub(crate) entries: Option<Vec<YtDlpJson>>,
}

impl YtDlpJson {
    pub(crate) fn video_id(&self) -> Option<String> {
        self.id
            .clone()
            .filter(|id| !id.is_empty())
            .or_else(|| self.url.clone().filter(|u| u.len() == 11))
    }

    pub(crate) fn author(&self) -> Option<String> {
        self.artist
            .clone()
            .or_else(|| self.channel.clone())
            .or_else(|| self.uploader.clone())
            .filter(|s| !s.is_empty())
    }

    pub(crate) fn duration_ms(&self) -> Option<u64> {
        self.duration
            .filter(|d| d.is_finite() && *d >= 0.0)
            .map(|d| {
                #[expect(
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss,
                    reason = "duration is non-negative and finite"
                )]
                let ms = (d * 1000.0).round() as u64;
                ms
            })
    }

    pub(crate) fn is_premium_only(&self) -> bool {
        matches!(
            self.availability.as_deref(),
            Some("premium_only" | "subscriber_only")
        )
    }

    pub(crate) fn into_track(self, added_by: &str) -> Option<MusicTrack> {
        let video_id = self.video_id()?;
        let author = self.author();
        let duration_ms = self.duration_ms();
        let thumbnail_url = self
            .thumbnail
            .filter(|t| t.starts_with("https://"))
            .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{video_id}/mqdefault.jpg"));
        let webpage_url = self
            .webpage_url
            .filter(|u| u.starts_with("http"))
            .unwrap_or_else(|| format!("https://www.youtube.com/watch?v={video_id}"));
        Some(MusicTrack {
            id: Uuid::new_v4().to_string(),
            video_id,
            title: self.title.unwrap_or_else(|| "Unknown track".to_owned()),
            author,
            duration_ms,
            thumbnail_url,
            webpage_url,
            is_live: self.is_live.unwrap_or(false),
            added_by: added_by.to_owned(),
        })
    }

    pub(crate) fn into_search_item(self) -> Option<SearchResultItem> {
        let video_id = self.video_id()?;
        let author = self.author();
        let duration_ms = self.duration_ms();
        let thumbnail_url = self
            .thumbnail
            .filter(|t| t.starts_with("https://"))
            .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{video_id}/mqdefault.jpg"));
        let webpage_url = self
            .webpage_url
            .filter(|u| u.starts_with("http"))
            .unwrap_or_else(|| format!("https://www.youtube.com/watch?v={video_id}"));
        Some(SearchResultItem {
            video_id,
            title: self.title.unwrap_or_else(|| "Unknown track".to_owned()),
            author,
            duration_ms,
            thumbnail_url,
            webpage_url,
            is_live: self.is_live.unwrap_or(false),
        })
    }
}

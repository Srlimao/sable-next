use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub(crate) enum WorkerCommand {
    Connect {
        url: String,
        jwt: String,
        encrypt_media: bool,
    },
    Key {
        identity: String,
        key_index: u8,
        key: String,
        own: bool,
    },
    Play {
        generation: u64,
        ffmpeg_bin: String,
        #[serde(default)]
        ytdlp_bin: Option<String>,
        #[serde(default)]
        ytdlp_args: Vec<String>,
        #[serde(default)]
        cookies_file: Option<String>,
        #[serde(default)]
        stream_url: Option<String>,
        start_ms: u64,
        loudnorm_enabled: bool,
    },
    Pause {
        paused: bool,
    },
    Stop,
    Close,
}

#[derive(Debug, Serialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub(crate) enum WorkerEvent {
    Ready { remote_count: usize },
    Participants { remote_count: usize },
    TrackStarted { generation: u64 },
    TrackEnded { generation: u64, outcome: &'static str },
    Error { message: String },
    Disconnected,
}

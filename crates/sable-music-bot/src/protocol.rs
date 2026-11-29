use serde::{Deserialize, Serialize};

pub(crate) const MUSIC_STATE_EVENT_TYPE: &str = "moe.sable.music.state";
pub(crate) const MUSIC_ACTION_EVENT_TYPE: &str = "moe.sable.music.action";
pub(crate) const MUSIC_SEARCH_EVENT_TYPE: &str = "moe.sable.music.search_results";
pub(crate) const CALL_DISCONNECT_EVENT_TYPE: &str = "moe.sable.call.disconnect";
pub(crate) const MSC4391_COMMAND_DESC_EVENT: &str = "org.matrix.msc4391.command_description";
pub(crate) const MSC4391_COMMAND_FIELD: &str = "org.matrix.msc4391.command";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum PlaybackStatus {
    Idle,
    Loading,
    Playing,
    Paused,
    Disconnected,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum LoopMode {
    #[default]
    Off,
    Track,
    Queue,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MusicTrack {
    pub(crate) id: String,
    pub(crate) video_id: String,
    pub(crate) title: String,
    pub(crate) author: Option<String>,
    pub(crate) duration_ms: Option<u64>,
    pub(crate) thumbnail_url: String,
    pub(crate) webpage_url: String,
    pub(crate) is_live: bool,
    pub(crate) added_by: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MusicStateSnapshot {
    pub(crate) v: u8,
    pub(crate) bot_user_id: String,
    pub(crate) session_id: String,
    pub(crate) voice_room_id: String,
    pub(crate) host_user_id: Option<String>,
    pub(crate) locked: bool,
    pub(crate) status: PlaybackStatus,
    pub(crate) loop_mode: LoopMode,
    pub(crate) shuffled: bool,
    #[serde(default)]
    pub(crate) auto_dj: bool,
    pub(crate) position_ms: u64,
    pub(crate) sent_at_ms: u64,
    pub(crate) current: Option<MusicTrack>,
    pub(crate) queue: Vec<MusicTrack>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum MusicActionKind {
    Enqueue,
    Play,
    Pause,
    Skip,
    Seek,
    Remove,
    Move,
    PlayItem,
    Shuffle,
    Loop,
    Lock,
    Clear,
    AutoDj,
    Sync,
    Stop,
    Search,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MusicActionPayload {
    pub(crate) v: u8,
    pub(crate) action: MusicActionKind,
    #[serde(default)]
    pub(crate) query: Option<String>,
    #[serde(default)]
    pub(crate) video_id: Option<String>,
    #[serde(default)]
    pub(crate) item_id: Option<String>,
    #[serde(default)]
    pub(crate) target_index: Option<usize>,
    #[serde(default)]
    pub(crate) position_ms: Option<u64>,
    #[serde(default)]
    pub(crate) loop_mode: Option<LoopMode>,
    #[serde(default)]
    pub(crate) locked: Option<bool>,
    #[serde(default)]
    pub(crate) auto_dj: Option<bool>,
    #[serde(default)]
    pub(crate) request_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SearchResultItem {
    pub(crate) video_id: String,
    pub(crate) title: String,
    pub(crate) author: Option<String>,
    pub(crate) duration_ms: Option<u64>,
    pub(crate) thumbnail_url: String,
    pub(crate) webpage_url: String,
    pub(crate) is_live: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SearchResultsPayload {
    pub(crate) v: u8,
    pub(crate) request_id: String,
    pub(crate) requested_by: String,
    pub(crate) query: String,
    pub(crate) results: Vec<SearchResultItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub(crate) struct CallDisconnectPayload {
    pub(crate) v: u8,
    pub(crate) target_user_id: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn call_disconnect_payload_deserializes() {
        let raw = json!({"v": 1, "target_user_id": "@music:example.org"});
        let decoded: CallDisconnectPayload = serde_json::from_value(raw).unwrap();
        assert_eq!(decoded.v, 1);
        assert_eq!(decoded.target_user_id, "@music:example.org");
    }

    #[test]
    fn snapshot_and_action_round_trip() {
        let snapshot = MusicStateSnapshot {
            v: 1,
            bot_user_id: "@music:example.org".to_owned(),
            session_id: "sess-1".to_owned(),
            voice_room_id: "!voice:example.org".to_owned(),
            host_user_id: Some("@alice:example.org".to_owned()),
            locked: false,
            status: PlaybackStatus::Playing,
            loop_mode: LoopMode::Queue,
            shuffled: false,
            auto_dj: false,
            position_ms: 12_000,
            sent_at_ms: 1_700_000_000_000,
            current: Some(MusicTrack {
                id: "t1".to_owned(),
                video_id: "dQw4w9WgXcQ".to_owned(),
                title: "Never Gonna Give You Up".to_owned(),
                author: Some("Rick Astley".to_owned()),
                duration_ms: Some(212_000),
                thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg".to_owned(),
                webpage_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ".to_owned(),
                is_live: false,
                added_by: "@alice:example.org".to_owned(),
            }),
            queue: Vec::new(),
        };
        let encoded = serde_json::to_value(&snapshot).unwrap();
        let decoded: MusicStateSnapshot = serde_json::from_value(encoded).unwrap();
        assert_eq!(decoded, snapshot);

        let action_json = json!({
            "v": 1,
            "action": "seek",
            "positionMs": 45000
        });
        let action: MusicActionPayload = serde_json::from_value(action_json).unwrap();
        assert_eq!(action.action, MusicActionKind::Seek);
        assert_eq!(action.position_ms, Some(45_000));
    }
}

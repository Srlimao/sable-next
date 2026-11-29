use std::sync::Arc;

use sable_core::Core;
use sable_core::api::room_state::SendEventParams;
use sable_core::ruma::OwnedRoomId;
use serde_json::Value;

use crate::msc4391::msc4391_descriptions;
use crate::protocol::{LoopMode, MSC4391_COMMAND_DESC_EVENT, MSC4391_COMMAND_FIELD};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum BotCommandInput {
    Play { query: String },
    Help,
    Skip,
    Pause,
    Resume,
    Stop,
    Queue,
    Seek { position_ms: u64 },
    Loop { mode: Option<LoopMode> },
    Shuffle,
    Lock { locked: Option<bool> },
    Clear,
    AutoDj { enabled: Option<bool> },
    Leave,
}

pub(crate) fn parse_timestamp_ms(raw: &str) -> Option<u64> {
    let trimmed = raw.trim().trim_end_matches('s').trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(seconds) = trimmed.parse::<u64>() {
        return seconds.checked_mul(1000);
    }
    let parts: Vec<&str> = trimmed.split(':').collect();
    let total_secs = match parts.as_slice() {
        [mins, secs] => {
            let m = mins.parse::<u64>().ok()?;
            let s = secs.parse::<u64>().ok()?;
            if s >= 60 {
                return None;
            }
            m.checked_mul(60)?.checked_add(s)?
        }
        [hours, mins, secs] => {
            let h = hours.parse::<u64>().ok()?;
            let m = mins.parse::<u64>().ok()?;
            let s = secs.parse::<u64>().ok()?;
            if m >= 60 || s >= 60 {
                return None;
            }
            h.checked_mul(3600)?
                .checked_add(m.checked_mul(60)?)?
                .checked_add(s)?
        }
        _ => return None,
    };
    total_secs.checked_mul(1000)
}

fn parse_loop_mode(raw: &str) -> Option<LoopMode> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "off" | "none" => Some(LoopMode::Off),
        "track" | "one" | "song" => Some(LoopMode::Track),
        "queue" | "all" => Some(LoopMode::Queue),
        _ => None,
    }
}

pub(crate) fn parse_msc4391_command(content: &Value) -> Option<BotCommandInput> {
    let cmd = content.get(MSC4391_COMMAND_FIELD)?;
    let name = cmd.get("command").and_then(Value::as_str)?.trim();
    let args = cmd.get("arguments");

    match name {
        "play" | "p" => {
            let query = args
                .and_then(|map| map.get("query"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|q| !q.is_empty())?;
            Some(BotCommandInput::Play {
                query: query.to_owned(),
            })
        }
        "skip" | "s" => Some(BotCommandInput::Skip),
        "pause" => Some(BotCommandInput::Pause),
        "resume" => Some(BotCommandInput::Resume),
        "stop" => Some(BotCommandInput::Stop),
        "queue" | "q" => Some(BotCommandInput::Queue),
        "seek" => {
            let raw = args
                .and_then(|map| map.get("timestamp"))
                .and_then(Value::as_str)?;
            Some(BotCommandInput::Seek {
                position_ms: parse_timestamp_ms(raw)?,
            })
        }
        "loop" => {
            let mode = args
                .and_then(|map| map.get("mode"))
                .and_then(Value::as_str)
                .and_then(parse_loop_mode);
            Some(BotCommandInput::Loop { mode })
        }
        "shuffle" => Some(BotCommandInput::Shuffle),
        "lock" => {
            let locked = args
                .and_then(|map| map.get("locked"))
                .and_then(Value::as_bool);
            Some(BotCommandInput::Lock { locked })
        }
        "clear" => Some(BotCommandInput::Clear),
        "autodj" => {
            let enabled = args
                .and_then(|map| map.get("enabled"))
                .and_then(Value::as_bool);
            Some(BotCommandInput::AutoDj { enabled })
        }
        "leave" => Some(BotCommandInput::Leave),
        _ => None,
    }
}

pub(crate) fn parse_text_command(prefix: &str, body: &str) -> Option<BotCommandInput> {
    let trimmed = body.trim();
    let rest = trimmed.strip_prefix(prefix)?;
    let mut parts = rest.splitn(2, char::is_whitespace);
    let head = parts.next()?.trim().to_ascii_lowercase();
    let tail = parts.next().map_or("", str::trim);

    match head.as_str() {
        "play" | "p" => {
            if tail.is_empty() {
                Some(BotCommandInput::Help)
            } else {
                Some(BotCommandInput::Play {
                    query: tail.to_owned(),
                })
            }
        }
        "help" => Some(BotCommandInput::Help),
        "skip" | "s" => Some(BotCommandInput::Skip),
        "pause" => Some(BotCommandInput::Pause),
        "resume" => Some(BotCommandInput::Resume),
        "stop" => Some(BotCommandInput::Stop),
        "queue" | "q" => Some(BotCommandInput::Queue),
        "seek" => Some(BotCommandInput::Seek {
            position_ms: parse_timestamp_ms(tail)?,
        }),
        "loop" => {
            let mode = if tail.is_empty() {
                None
            } else {
                Some(parse_loop_mode(tail)?)
            };
            Some(BotCommandInput::Loop { mode })
        }
        "shuffle" => Some(BotCommandInput::Shuffle),
        "lock" => {
            let locked = match tail.to_ascii_lowercase().as_str() {
                "" => None,
                "on" | "true" | "1" => Some(true),
                "off" | "false" | "0" => Some(false),
                _ => return None,
            };
            Some(BotCommandInput::Lock { locked })
        }
        "clear" => Some(BotCommandInput::Clear),
        "autodj" => {
            let enabled = match tail.to_ascii_lowercase().as_str() {
                "" => None,
                "on" | "true" | "1" => Some(true),
                "off" | "false" | "0" => Some(false),
                _ => return None,
            };
            Some(BotCommandInput::AutoDj { enabled })
        }
        "leave" | "dc" | "disconnect" => Some(BotCommandInput::Leave),
        _ => None,
    }
}

pub(crate) async fn publish_command_descriptions(core: &Arc<Core>, room_id: &OwnedRoomId) {
    for (state_key, content) in msc4391_descriptions() {
        if let Err(error) = core
            .run(SendEventParams {
                room_id: room_id.clone(),
                event_type: MSC4391_COMMAND_DESC_EVENT.to_owned(),
                state_key: state_key.to_owned(),
                content,
            })
            .await
        {
            tracing::debug!(
                room_id = %room_id,
                state_key,
                ?error,
                "could not publish MSC4391 command description (room may restrict state events)"
            );
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn parses_timestamps() {
        assert_eq!(parse_timestamp_ms("90"), Some(90_000));
        assert_eq!(parse_timestamp_ms("90s"), Some(90_000));
        assert_eq!(parse_timestamp_ms("1:30"), Some(90_000));
        assert_eq!(parse_timestamp_ms("1:02:03"), Some(3_723_000));
        assert_eq!(parse_timestamp_ms("1:75"), None);
        assert_eq!(parse_timestamp_ms(""), None);
    }

    #[test]
    fn parses_text_commands() {
        assert_eq!(
            parse_text_command("!", "!p never gonna give you up"),
            Some(BotCommandInput::Play {
                query: "never gonna give you up".to_owned()
            })
        );
        assert_eq!(parse_text_command("!", "!play   "), Some(BotCommandInput::Help));
        assert_eq!(parse_text_command("!", "!help"), Some(BotCommandInput::Help));
        assert_eq!(
            parse_text_command("!", "!seek 2:15"),
            Some(BotCommandInput::Seek {
                position_ms: 135_000
            })
        );
        assert_eq!(
            parse_text_command("!", "!loop track"),
            Some(BotCommandInput::Loop {
                mode: Some(LoopMode::Track)
            })
        );
        assert_eq!(
            parse_text_command("!", "!lock on"),
            Some(BotCommandInput::Lock { locked: Some(true) })
        );
        assert_eq!(parse_text_command("!", "!clear"), Some(BotCommandInput::Clear));
        assert_eq!(
            parse_text_command("!", "!autodj on"),
            Some(BotCommandInput::AutoDj { enabled: Some(true) })
        );
        assert_eq!(
            parse_text_command("!", "!autodj"),
            Some(BotCommandInput::AutoDj { enabled: None })
        );
    }

    #[test]
    fn parses_msc4391_command() {
        let content = json!({
            "msgtype": "m.text",
            "body": "/play lofi beats",
            "org.matrix.msc4391.command": {
                "command": "play",
                "arguments": { "query": "lofi beats" }
            }
        });
        assert_eq!(
            parse_msc4391_command(&content),
            Some(BotCommandInput::Play {
                query: "lofi beats".to_owned()
            })
        );
    }
}

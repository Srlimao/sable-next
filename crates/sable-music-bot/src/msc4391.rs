use serde_json::json;

fn desc_text(body: &str) -> serde_json::Value {
    json!({ "m.text": [{ "body": body }] })
}

pub(crate) fn msc4391_descriptions() -> Vec<(&'static str, serde_json::Value)> {
    let mut list = playback_descriptions();
    list.extend(queue_descriptions());
    list
}

fn simple_command(
    key: &'static str,
    command: &'static str,
    aliases: &[&'static str],
    description: &str,
) -> (&'static str, serde_json::Value) {
    let mut payload = json!({
        "command": command,
        "description": desc_text(description),
        "parameters": []
    });
    if !aliases.is_empty()
        && let Some(obj) = payload.as_object_mut()
    {
        obj.insert("aliases".to_owned(), json!(aliases));
    }
    (key, payload)
}

fn playback_descriptions() -> Vec<(&'static str, serde_json::Value)> {
    vec![
        (
            "music.play",
            json!({
                "command": "play",
                "aliases": ["p"],
                "description": desc_text("Play a YouTube URL, playlist, or search query in voice"),
                "fi.mau.tail_parameter": "query",
                "parameters": [{
                    "key": "query",
                    "description": desc_text("YouTube URL, playlist URL, or search keywords"),
                    "schema": { "schema_type": "primitive", "type": "string" }
                }]
            }),
        ),
        simple_command("music.skip", "skip", &["s"], "Skip the current track"),
        simple_command("music.pause", "pause", &[], "Pause music playback"),
        simple_command("music.resume", "resume", &[], "Resume music playback"),
        simple_command("music.stop", "stop", &[], "Stop playback, clear the queue, and leave voice"),
        simple_command("music.queue", "queue", &["q"], "Show the current track and upcoming queue"),
    ]
}

fn queue_descriptions() -> Vec<(&'static str, serde_json::Value)> {
    vec![
        (
            "music.seek",
            json!({
                "command": "seek",
                "description": desc_text("Seek to a timestamp (e.g. 1:30 or 90s)"),
                "parameters": [{
                    "key": "timestamp",
                    "description": desc_text("Timestamp such as 1:30 or 90s"),
                    "schema": { "schema_type": "primitive", "type": "string" }
                }]
            }),
        ),
        (
            "music.loop",
            json!({
                "command": "loop",
                "description": desc_text("Set repeat mode (off, track, or queue)"),
                "parameters": [{
                    "key": "mode",
                    "optional": true,
                    "description": desc_text("Repeat mode"),
                    "schema": {
                        "schema_type": "union",
                        "variants": [
                            { "schema_type": "literal", "value": "off" },
                            { "schema_type": "literal", "value": "track" },
                            { "schema_type": "literal", "value": "queue" }
                        ]
                    }
                }]
            }),
        ),
        simple_command("music.shuffle", "shuffle", &[], "Shuffle the upcoming queue"),
        simple_command("music.clear", "clear", &[], "Clear all upcoming tracks from the queue"),
        (
            "music.autodj",
            json!({
                "command": "autodj",
                "description": desc_text("Toggle Auto-DJ (automatically queues related tracks when the queue ends)"),
                "parameters": [{
                    "key": "enabled",
                    "optional": true,
                    "description": desc_text("Whether Auto-DJ should be enabled"),
                    "schema": { "schema_type": "primitive", "type": "boolean" }
                }]
            }),
        ),
        (
            "music.lock",
            json!({
                "command": "lock",
                "description": desc_text("Toggle DJ Lock (restricts controls to host & moderators)"),
                "parameters": [{
                    "key": "locked",
                    "optional": true,
                    "description": desc_text("Whether DJ Lock should be enabled"),
                    "schema": { "schema_type": "primitive", "type": "boolean" }
                }]
            }),
        ),
        simple_command("music.leave", "leave", &[], "Disconnect the music bot from the voice channel"),
    ]
}

#[cfg(test)]
mod tests {
    use super::msc4391_descriptions;
    use sable_model::bot_commands::{BotCommandDescription, parse_descriptions};

    #[test]
    fn msc4391_descriptions_parse_cleanly_in_sable_model() {
        let raw = msc4391_descriptions();
        let descriptions: Vec<BotCommandDescription> = raw
            .iter()
            .map(|(_, content)| BotCommandDescription {
                sender: "@music:example.org".to_owned(),
                sender_name: Some("Music Bot".to_owned()),
                sender_avatar: None,
                content: content.clone(),
            })
            .collect();
        let parsed = parse_descriptions(&descriptions);
        assert_eq!(parsed.len(), raw.len());
        assert_eq!(parsed[0].command, "play");
        assert_eq!(parsed[0].tail_parameter.as_deref(), Some("query"));
    }
}

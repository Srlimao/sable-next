use std::sync::Arc;

use sable_core::Core;
use sable_core::MatrixClient;
use sable_core::api::messages::{SendParams, SendRawEventParams};
use sable_core::protocol::MessageKind;
use sable_core::ruma::{OwnedRoomId, OwnedUserId};

use crate::commands::BotCommandInput;
use crate::player::SharedPlayer;
use crate::protocol::{
    MUSIC_SEARCH_EVENT_TYPE, MusicActionKind, MusicActionPayload, SearchResultsPayload,
};
use crate::room_router::{can_control, can_toggle_lock, is_room_moderator, resolve_voice_room};

pub(crate) async fn send_notice(core: &Arc<Core>, room_id: OwnedRoomId, body: String) {
    let _ = core
        .run(SendParams {
            room_id,
            body,
            formatted: None,
            kind: MessageKind::Notice,
            thread_root: None,
            in_reply_to: None,
            mentions: Vec::new(),
            mentions_room: false,
            silent_reply: false,
            persona: None,
            link_previews: Vec::new(),
            no_link_previews: true,
            image_source_packs: Vec::new(),
            bot_command: None,
            forum_title: None,
        })
        .await;
}

pub(crate) async fn handle_chat_command(
    core: &Arc<Core>,
    client: &MatrixClient,
    player: &SharedPlayer,
    origin_room: OwnedRoomId,
    sender: OwnedUserId,
    cmd: BotCommandInput,
) {
    if matches!(cmd, BotCommandInput::Help) {
        send_notice(
            core,
            origin_room,
            "Usage: !play <YouTube URL or search query> | !skip | !pause | !resume | !queue | !stop"
                .to_owned(),
        )
        .await;
        return;
    }
    let Some(voice_room) = resolve_voice_room(core, client, &sender, &origin_room).await else {
        send_notice(
            core,
            origin_room,
            "Join a voice room with me first so I know where to play music.".to_owned(),
        )
        .await;
        return;
    };
    let is_mod = is_room_moderator(client, &voice_room, &sender).await;
    let reply = execute_command(player, voice_room, sender.as_str(), is_mod, cmd).await;
    if let Some(msg) = reply {
        send_notice(core, origin_room, msg).await;
    }
}

async fn execute_command(
    player: &SharedPlayer,
    voice_room: OwnedRoomId,
    sender: &str,
    is_mod: bool,
    cmd: BotCommandInput,
) -> Option<String> {
    let mut guard = player.lock().await;
    if guard.is_busy_elsewhere(&voice_room) {
        return Some("I'm currently playing music in another voice room.".to_owned());
    }
    if !matches!(cmd, BotCommandInput::Queue)
        && !can_control(guard.is_locked(), guard.host_user_id(), sender, is_mod)
    {
        return Some(
            "DJ Lock is enabled — only the host or moderators can control playback.".to_owned(),
        );
    }

    match cmd {
        BotCommandInput::Play { query } => {
            let resolver = guard.resolver().clone();
            drop(guard);
            match resolver.resolve_input(&query, sender).await {
                Ok(outcome) => {
                    let first_title = outcome
                        .tracks
                        .first()
                        .map(|t| t.title.clone())
                        .unwrap_or_default();
                    let mut guard = player.lock().await;
                    match guard.enqueue_tracks(voice_room, sender, outcome.tracks).await {
                        Ok(1) => Some(outcome.notice.map_or_else(
                            || format!("Queued: {first_title}"),
                            |n| format!("Queued: {first_title} ({n})"),
                        )),
                        Ok(n) => Some(format!("Queued {n} tracks (starting with {first_title})")),
                        Err(err) => Some(format!("Playback failed: {err}")),
                    }
                }
                Err(err) => Some(format!("Could not resolve track: {err}")),
            }
        }
        BotCommandInput::Skip => match guard.skip().await {
            Ok(Some(t)) => Some(format!("Skipped: {}", t.title)),
            Ok(None) => Some("Nothing to skip.".to_owned()),
            Err(err) => Some(format!("Skip failed: {err}")),
        },
        BotCommandInput::Pause => {
            Some(if guard.pause().await { "Paused." } else { "Not playing." }.to_owned())
        }
        BotCommandInput::Resume => {
            Some(if guard.resume().await { "Resumed." } else { "Not paused." }.to_owned())
        }
        BotCommandInput::Stop | BotCommandInput::Leave => {
            guard.disconnect_call().await;
            Some("Stopped and left the voice channel.".to_owned())
        }
        BotCommandInput::Queue => Some(guard.queue_summary()),
        BotCommandInput::Seek { position_ms } => match guard.seek(position_ms).await {
            Ok(true) => Some(format!("Seeked to {}s.", position_ms / 1000)),
            Ok(false) => Some("Cannot seek this track.".to_owned()),
            Err(err) => Some(format!("Seek failed: {err}")),
        },
        BotCommandInput::Loop { mode } => {
            let next = guard.set_loop(mode).await;
            Some(format!("Loop mode: {next:?}").to_lowercase())
        }
        BotCommandInput::Shuffle => {
            guard.shuffle().await;
            Some("Shuffled the queue.".to_owned())
        }
        BotCommandInput::Lock { locked } => {
            if !can_toggle_lock(guard.host_user_id(), sender, is_mod) {
                return Some("Only the session host or a moderator can toggle DJ Lock.".to_owned());
            }
            let next = guard.set_locked(locked).await;
            Some(if next { "DJ Lock enabled." } else { "DJ Lock disabled." }.to_owned())
        }
        BotCommandInput::Clear => {
            let cleared = guard.clear_queue().await;
            Some(if cleared { "Cleared the upcoming queue." } else { "The queue is already empty." }.to_owned())
        }
        BotCommandInput::AutoDj { enabled } => {
            let next = guard.set_auto_dj(enabled).await;
            Some(if next { "Auto-DJ enabled." } else { "Auto-DJ disabled." }.to_owned())
        }
        BotCommandInput::Help => None,
    }
}

pub(crate) async fn handle_ui_action(
    core: &Arc<Core>,
    client: &MatrixClient,
    player: &SharedPlayer,
    origin_room: OwnedRoomId,
    sender: OwnedUserId,
    action: MusicActionPayload,
) {
    let is_mod = is_room_moderator(client, &origin_room, &sender).await;
    if action.action == MusicActionKind::Search {
        let Some(query) = action.query.filter(|q| !q.trim().is_empty()) else {
            return;
        };
        let resolver = player.lock().await.resolver().clone();
        if let Ok(results) = resolver.search(&query, 5).await {
            let payload = SearchResultsPayload {
                v: 1,
                request_id: action.request_id.unwrap_or_default(),
                requested_by: sender.to_string(),
                query,
                results,
            };
            if let Ok(content) = serde_json::to_value(payload) {
                let _ = core
                    .run(SendRawEventParams {
                        room_id: origin_room,
                        event_type: MUSIC_SEARCH_EVENT_TYPE.to_owned(),
                        content,
                        persona: None,
                    })
                    .await;
            }
        }
        return;
    }

    let mut guard = player.lock().await;
    if guard.is_busy_elsewhere(&origin_room) {
        return;
    }
    if action.action == MusicActionKind::Sync {
        guard.broadcast_state().await;
        return;
    }
    if !can_control(guard.is_locked(), guard.host_user_id(), sender.as_str(), is_mod) {
        return;
    }
    match action.action {
        MusicActionKind::Enqueue => {
            let query = action
                .video_id
                .map(|id| format!("https://www.youtube.com/watch?v={id}"))
                .or(action.query);
            if let Some(q) = query {
                let resolver = guard.resolver().clone();
                drop(guard);
                if let Ok(outcome) = resolver.resolve_input(&q, sender.as_str()).await {
                    let _ = player
                        .lock()
                        .await
                        .enqueue_tracks(origin_room, sender.as_str(), outcome.tracks)
                        .await;
                }
            }
        }
        MusicActionKind::Play => { let _ = guard.resume().await; }
        MusicActionKind::Pause => { let _ = guard.pause().await; }
        MusicActionKind::Skip => { let _ = guard.skip().await; }
        MusicActionKind::Seek => {
            if let Some(pos) = action.position_ms {
                let _ = guard.seek(pos).await;
            }
        }
        MusicActionKind::Remove => {
            if let Some(id) = action.item_id {
                guard.remove_item(&id).await;
            }
        }
        MusicActionKind::Move => {
            if let (Some(id), Some(idx)) = (action.item_id, action.target_index) {
                guard.move_item(&id, idx).await;
            }
        }
        MusicActionKind::PlayItem => {
            if let Some(id) = action.item_id {
                let _ = guard.play_item(&id).await;
            }
        }
        MusicActionKind::Shuffle => guard.shuffle().await,
        MusicActionKind::Loop => { let _ = guard.set_loop(action.loop_mode).await; }
        MusicActionKind::Lock => {
            if can_toggle_lock(guard.host_user_id(), sender.as_str(), is_mod) {
                guard.set_locked(action.locked).await;
            }
        }
        MusicActionKind::Clear => {
            guard.clear_queue().await;
        }
        MusicActionKind::AutoDj => {
            guard.set_auto_dj(action.auto_dj).await;
        }
        MusicActionKind::Stop => guard.disconnect_call().await,
        MusicActionKind::Search | MusicActionKind::Sync => {}
    }
}

pub(crate) async fn handle_call_disconnect(
    client: &MatrixClient,
    player: &SharedPlayer,
    origin_room: OwnedRoomId,
    sender: OwnedUserId,
) {
    let is_mod = is_room_moderator(client, &origin_room, &sender).await;
    let mut guard = player.lock().await;
    if guard.is_busy_elsewhere(&origin_room) {
        return;
    }
    if !is_mod && !can_control(guard.is_locked(), guard.host_user_id(), sender.as_str(), is_mod) {
        return;
    }
    tracing::info!(
        %origin_room,
        %sender,
        "disconnecting voice call via moderator disconnect"
    );
    guard.disconnect_call().await;
}

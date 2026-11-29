use std::collections::HashSet;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use matrix_sdk::Room;
use sable_core::Core;
use sable_core::MatrixClient;
use sable_core::api::rooms::JoinParams;
use sable_core::api::timeline::{SubscribeParams, TimelineFocusView};
use sable_core::ruma::OwnedRoomId;

use crate::call_link::broadcast_music_state;
use crate::commands::publish_command_descriptions;
use crate::config::BotConfig;
use crate::protocol::{LoopMode, MusicStateSnapshot, PlaybackStatus};
use crate::room_router::is_call_room_type;

pub(crate) async fn join_invited_room(core: &Arc<Core>, room: &Room, config: &BotConfig) -> bool {
    let inviter = room
        .invite_details()
        .await
        .ok()
        .and_then(|details| details.inviter.map(|m| m.user_id().to_string()));
    let allowed = inviter
        .as_deref()
        .is_some_and(|sender| config.is_inviter_allowed(sender));
    if !allowed {
        tracing::warn!(room_id = %room.room_id(), ?inviter, "ignoring invite from unapproved sender");
        return false;
    }
    match core
        .run(JoinParams {
            address: room.room_id().to_string(),
            via: Vec::new(),
        })
        .await
    {
        Ok(_) => true,
        Err(error) => {
            tracing::warn!(room_id = %room.room_id(), ?error, "failed to join invited room");
            false
        }
    }
}

pub(crate) async fn on_room_ready(core: &Arc<Core>, room: &Room, bot_user_id: &str) {
    let room_id = room.room_id().to_owned();
    let is_call = room.is_call() || room.room_type().as_ref().is_some_and(is_call_room_type);
    if let Err(error) = core
        .run(SubscribeParams {
            room_id: room_id.clone(),
            focus: TimelineFocusView::Live,
            hidden_events: false,
        })
        .await
    {
        tracing::warn!(%room_id, ?error, "failed to subscribe room timeline");
    } else {
        tracing::info!(%room_id, is_call, "subscribed music bot to room timeline");
    }
    publish_command_descriptions(core, &room_id).await;
    if is_call {
        let sent_at_ms = u64::try_from(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis(),
        )
        .unwrap_or(u64::MAX);
        broadcast_music_state(
            core,
            room_id.clone(),
            MusicStateSnapshot {
                v: 1,
                bot_user_id: bot_user_id.to_owned(),
                session_id: "idle".to_owned(),
                voice_room_id: room_id.to_string(),
                host_user_id: None,
                locked: false,
                status: PlaybackStatus::Idle,
                loop_mode: LoopMode::Off,
                shuffled: false,
                auto_dj: false,
                position_ms: 0,
                sent_at_ms,
                current: None,
                queue: Vec::new(),
            },
        )
        .await;
    }
}

pub(crate) async fn sync_known_rooms(
    core: &Arc<Core>,
    client: &MatrixClient,
    config: &BotConfig,
    bot_user_id: &str,
    subscribed: &mut HashSet<OwnedRoomId>,
) {
    for room in client.invited_rooms() {
        let _ = join_invited_room(core, &room, config).await;
    }
    for room in client.joined_rooms() {
        let room_id = room.room_id().to_owned();
        if subscribed.insert(room_id) {
            on_room_ready(core, &room, bot_user_id).await;
        }
    }
}

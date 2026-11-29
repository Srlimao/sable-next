use std::collections::HashSet;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use matrix_sdk::{Room, RoomState};
use sable_core::Core;
use sable_core::MatrixClient;
use sable_core::api::auth::{LoginIdentifier, LoginParams};
use sable_core::api::session::RestoreParams;
use sable_core::api::timeline::SubscribeRoomListParams;
use sable_core::protocol::CoreEvent;
use sable_core::ruma::events::AnySyncTimelineEvent;
use sable_core::ruma::events::room::member::StrippedRoomMemberEvent;
use sable_core::ruma::serde::Raw;
use sable_core::ruma::{OwnedRoomId, OwnedUserId, UserId};
use serde_json::Value;
use tokio::sync::{Mutex, mpsc};

use crate::commands::{parse_msc4391_command, parse_text_command, publish_command_descriptions};
use crate::config::BotConfig;
use crate::handler::{handle_call_disconnect, handle_chat_command, handle_ui_action};
use crate::player::{MusicPlayer, PlayerEvent, SharedPlayer};
use crate::protocol::{
    CALL_DISCONNECT_EVENT_TYPE, CallDisconnectPayload, MUSIC_ACTION_EVENT_TYPE, MusicActionPayload,
};
use crate::room_sync::{join_invited_room, on_room_ready, sync_known_rooms};

pub(crate) async fn run_bot(config: BotConfig) -> Result<(), String> {
    std::fs::create_dir_all(&config.data_dir)
        .map_err(|err| format!("failed to create DATA_DIR: {err}"))?;
    sable_core::secrets::install_file_secrets(&config.data_dir);
    let store = Box::new(sable_core::store::ExclusiveFileSessionStore::new(
        &config.data_dir,
    ));
    let store_path = config.data_dir.to_string_lossy().into_owned();
    let (core, mut core_events) = Core::new(store_path, store);

    authenticate(&core, &config).await?;
    let client = core
        .matrix_client()
        .ok_or_else(|| "signed in but MatrixClient is unavailable".to_owned())?;
    let bot_user_id = core
        .user_id()
        .map_or_else(|| config.matrix_user.clone(), |u| u.to_string());

    tracing::info!(user = %bot_user_id, "sable-music-bot authenticated");
    let _ = core.run(SubscribeRoomListParams::default()).await;

    let (player_tx, mut player_rx) = mpsc::unbounded_channel();
    let player: SharedPlayer = Arc::new(Mutex::new(MusicPlayer::new(
        core.clone(),
        config.clone(),
        bot_user_id.clone(),
        player_tx,
    )));

    let mut subscribed_rooms = HashSet::<OwnedRoomId>::new();
    sync_known_rooms(&core, &client, &config, &bot_user_id, &mut subscribed_rooms).await;
    register_handlers(&core, &client, &config, &player, &bot_user_id);

    let watchdog_player = player.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(5));
        loop {
            interval.tick().await;
            watchdog_player.lock().await.tick_watchdog().await;
        }
    });

    let mut sigterm = shutdown_signal();
    loop {
        tokio::select! {
            () = &mut sigterm => {
                tracing::info!("shutdown signal received; leaving voice call");
                player.lock().await.disconnect_call().await;
                break;
            }
            Some(event) = core_events.recv() => {
                match event {
                    CoreEvent::CallEncryptionKey { session, identity, key_index, key, own, .. } => {
                        player.lock().await.apply_encryption_key(session, &identity, key_index, &key, own);
                    }
                    CoreEvent::RoomListDiff { .. } | CoreEvent::SyncStatus(_) => {
                        sync_known_rooms(&core, &client, &config, &bot_user_id, &mut subscribed_rooms).await;
                    }
                    _ => {}
                }
            }
            Some(player_event) = player_rx.recv() => {
                match player_event {
                    PlayerEvent::TrackStarted { generation } => {
                        player.lock().await.handle_track_started(generation).await;
                    }
                    PlayerEvent::TrackEnded { generation, outcome } => {
                        player.lock().await.handle_track_ended(generation, outcome).await;
                    }
                    PlayerEvent::AutoDjResolved { generation, room_id, track } => {
                        player.lock().await.handle_auto_dj_resolved(generation, room_id, track).await;
                    }
                }
            }
        }
    }
    Ok(())
}

async fn authenticate(core: &Arc<Core>, config: &BotConfig) -> Result<(), String> {
    if let Ok(Some(_)) = core.run(RestoreParams {}).await {
        tracing::info!("restored existing Matrix session");
        return Ok(());
    }
    let password = config
        .matrix_password
        .clone()
        .ok_or_else(|| "no stored session found and MATRIX_PASSWORD is not set".to_owned())?;
    core.run(LoginParams {
        reauth_account_id: None,
        homeserver: config.matrix_homeserver.to_string(),
        identifier: LoginIdentifier::User {
            user: config.matrix_user.clone(),
        },
        password,
        device_display_name: Some(config.matrix_device_name.clone()),
    })
    .await
    .map_err(|err| format!("Matrix login failed: {err:?}"))?;
    Ok(())
}

fn register_handlers(
    core: &Arc<Core>,
    client: &MatrixClient,
    config: &BotConfig,
    player: &SharedPlayer,
    bot_user_id: &str,
) {
    let invite_core = core.clone();
    let invite_cfg = config.clone();
    let invite_bot_id = bot_user_id.to_owned();
    client.add_event_handler(move |_ev: StrippedRoomMemberEvent, room: Room| {
        let core = invite_core.clone();
        let cfg = invite_cfg.clone();
        let bot_id = invite_bot_id.clone();
        async move {
            if room.state() == RoomState::Invited && join_invited_room(&core, &room, &cfg).await {
                on_room_ready(&core, &room, &bot_id).await;
            }
        }
    });

    let msg_core = core.clone();
    let msg_client = client.clone();
    let msg_cfg = config.clone();
    let msg_player = player.clone();
    client.add_event_handler(move |raw: Raw<AnySyncTimelineEvent>, room: Room| {
        let core = msg_core.clone();
        let client = msg_client.clone();
        let cfg = msg_cfg.clone();
        let player = msg_player.clone();
        async move {
            let Ok(value) = serde_json::from_str::<Value>(raw.json().get()) else {
                return;
            };
            let Some(event_type) = value.get("type").and_then(Value::as_str) else {
                return;
            };
            if event_type == "m.room.encrypted" {
                return;
            }
            let origin_room = room.room_id().to_owned();
            if event_type == "m.room.power_levels" {
                publish_command_descriptions(&core, &origin_room).await;
                return;
            }
            let Some(sender_str) = value.get("sender").and_then(Value::as_str) else {
                return;
            };
            if Some(sender_str) == client.user_id().map(UserId::as_str) {
                return;
            }
            let Ok(sender) = OwnedUserId::try_from(sender_str) else {
                return;
            };
            let Some(content) = value.get("content") else {
                return;
            };

            if event_type == MUSIC_ACTION_EVENT_TYPE
                && let Ok(action) = serde_json::from_value::<MusicActionPayload>(content.clone())
            {
                tracing::debug!(%origin_room, %sender, event_type, "handling music UI action");
                handle_ui_action(&core, &client, &player, origin_room, sender, action).await;
            } else if event_type == CALL_DISCONNECT_EVENT_TYPE
                && let Ok(payload) = serde_json::from_value::<CallDisconnectPayload>(content.clone())
                && payload.v == 1
                && Some(payload.target_user_id.as_str()) == client.user_id().map(UserId::as_str)
            {
                let stale = value
                    .get("origin_server_ts")
                    .and_then(Value::as_u64)
                    .is_some_and(|ts| {
                        let now_ms = SystemTime::now()
                            .duration_since(UNIX_EPOCH)
                            .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
                        now_ms.saturating_sub(ts) > 60_000
                    });
                if !stale {
                    handle_call_disconnect(&client, &player, origin_room, sender).await;
                }
            } else if event_type == "m.room.message" {
                let body = content.get("body").and_then(Value::as_str).unwrap_or("");
                let parsed = parse_msc4391_command(content)
                    .or_else(|| parse_text_command(&cfg.command_prefix, body));
                if let Some(cmd) = parsed {
                    tracing::debug!(%origin_room, %sender, event_type, "handling music chat command");
                    handle_chat_command(&core, &client, &player, origin_room, sender, cmd).await;
                }
            }
        }
    });
}

fn shutdown_signal() -> std::pin::Pin<Box<dyn Future<Output = ()> + Send>> {
    Box::pin(async {
        #[cfg(unix)]
        {
            use tokio::signal::unix::{SignalKind, signal};
            if let Ok(mut term) = signal(SignalKind::terminate()) {
                tokio::select! {
                    _ = tokio::signal::ctrl_c() => {}
                    _ = term.recv() => {}
                }
                return;
            }
        }
        let _ = tokio::signal::ctrl_c().await;
    })
}

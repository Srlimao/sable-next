use std::sync::Arc;

use sable_core::Core;
use sable_core::api::calls::{JoinParams, LeaveParams};
use sable_core::api::messages::SendRawEventParams;
use sable_core::protocol::CallSessionId;
use sable_core::ruma::OwnedRoomId;
use tokio::sync::mpsc;

use crate::livekit_bridge::LivekitBridge;
use crate::player::PlayerEvent;
use crate::protocol::{MUSIC_STATE_EVENT_TYPE, MusicStateSnapshot};

pub(crate) struct ActiveCall {
    pub(crate) session_id: CallSessionId,
    pub(crate) bridge: LivekitBridge,
}

pub(crate) async fn join_voice_call(
    core: &Arc<Core>,
    room_id: OwnedRoomId,
    livekit_service_url: Option<String>,
    worker_bin: &str,
    event_tx: mpsc::UnboundedSender<PlayerEvent>,
) -> Result<ActiveCall, String> {
    let join = core
        .run(JoinParams {
            room_id,
            livekit_service_url,
            mode: None,
            intent: None,
        })
        .await
        .map_err(|err| format!("failed to join MatrixRTC call: {err:?}"))?;

    let bridge =
        match LivekitBridge::connect(worker_bin, &join.url, &join.jwt, join.encrypt_media, event_tx)
            .await
        {
            Ok(bridge) => bridge,
            Err(err) => {
                let _ = core
                    .run(LeaveParams {
                        session: join.session,
                    })
                    .await;
                return Err(format!("failed to connect LiveKit: {err}"));
            }
        };

    Ok(ActiveCall {
        session_id: join.session,
        bridge,
    })
}

pub(crate) async fn leave_voice_call(core: &Arc<Core>, call: ActiveCall) {
    call.bridge.close().await;
    let _ = core
        .run(LeaveParams {
            session: call.session_id,
        })
        .await;
}

pub(crate) async fn broadcast_music_state(
    core: &Arc<Core>,
    room_id: OwnedRoomId,
    snapshot: MusicStateSnapshot,
) {
    let Ok(content) = serde_json::to_value(snapshot) else {
        return;
    };
    if let Err(error) = core
        .run(SendRawEventParams {
            room_id,
            event_type: MUSIC_STATE_EVENT_TYPE.to_owned(),
            content,
            persona: None,
        })
        .await
    {
        tracing::warn!(?error, "failed to broadcast music state");
    }
}

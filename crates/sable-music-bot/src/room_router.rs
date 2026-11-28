use std::sync::Arc;

use matrix_sdk::deserialized_responses::RawSyncOrStrippedState;
use sable_core::Core;
use sable_core::MatrixClient;
use sable_core::api::widgets::RoomStickyEventsParams;
use sable_core::ruma::events::call::member::CallMemberEventContent;
use sable_core::ruma::room::RoomType;
use sable_core::ruma::{Int, OwnedRoomId, RoomId, UserId};
use serde_json::Value;

pub(crate) fn can_control(
    locked: bool,
    host_user_id: Option<&str>,
    sender: &str,
    is_moderator: bool,
) -> bool {
    if !locked || is_moderator {
        return true;
    }
    host_user_id.is_none_or(|host| host == sender)
}

pub(crate) fn can_toggle_lock(
    host_user_id: Option<&str>,
    sender: &str,
    is_moderator: bool,
) -> bool {
    is_moderator || host_user_id.is_none_or(|host| host == sender)
}

pub(crate) async fn is_room_moderator(room: &MatrixClient, room_id: &RoomId, user_id: &UserId) -> bool {
    let Some(room) = room.get_room(room_id) else {
        return false;
    };
    room.power_levels()
        .await
        .is_ok_and(|levels| levels.for_user(user_id) >= Int::from(50))
}

pub(crate) fn is_call_room_type(room: &RoomType) -> bool {
    *room == RoomType::Call || room.as_str() == "m.call"
}

async fn room_has_call_member(
    core: &Arc<Core>,
    room: &MatrixClient,
    room_id: &OwnedRoomId,
    target_user: Option<&UserId>,
) -> bool {
    if let Some(joined) = room.get_room(room_id)
        && let Ok(events) = joined
            .get_state_events_static::<CallMemberEventContent>()
            .await
    {
        for raw in events {
            let RawSyncOrStrippedState::Sync(raw) = raw else {
                continue;
            };
            let Ok(value) = raw.deserialize_as::<Value>() else {
                continue;
            };
            let sender = value.get("sender").and_then(Value::as_str);
            let memberships = value
                .get("content")
                .and_then(|c| c.get("memberships"))
                .and_then(Value::as_array);
            let active = memberships.is_some_and(|list| !list.is_empty());
            if active && target_user.is_none_or(|u| sender == Some(u.as_str())) {
                return true;
            }
        }
    }

    if let Ok(sticky) = core
        .run(RoomStickyEventsParams {
            room_id: room_id.clone(),
        })
        .await
    {
        for item in sticky {
            let val = item.0;
            let kind = val.get("type").and_then(Value::as_str);
            if !matches!(kind, Some("org.matrix.msc4143.rtc.member" | "m.rtc.member")) {
                continue;
            }
            let has_member = val
                .get("content")
                .and_then(|c| c.get("member"))
                .and_then(|m| m.get("id"))
                .is_some();
            let sender = val.get("sender").and_then(Value::as_str);
            if has_member && target_user.is_none_or(|u| sender == Some(u.as_str())) {
                return true;
            }
        }
    }

    false
}

pub(crate) async fn resolve_voice_room(
    core: &Arc<Core>,
    client: &MatrixClient,
    sender: &UserId,
    origin_room_id: &RoomId,
) -> Option<OwnedRoomId> {
    if let Some(origin) = client.get_room(origin_room_id)
        && (origin.room_type().as_ref().is_some_and(is_call_room_type)
            || room_has_call_member(core, client, &origin_room_id.to_owned(), None).await)
    {
        return Some(origin_room_id.to_owned());
    }

    for joined in client.joined_rooms() {
        let room_id = joined.room_id().to_owned();
        if room_has_call_member(core, client, &room_id, Some(sender)).await {
            return Some(room_id);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::{can_control, can_toggle_lock};

    #[test]
    fn dj_lock_permissions() {
        assert!(can_control(false, Some("@host:x"), "@anyone:x", false));
        assert!(!can_control(true, Some("@host:x"), "@anyone:x", false));
        assert!(can_control(true, Some("@host:x"), "@host:x", false));
        assert!(can_control(true, Some("@host:x"), "@mod:x", true));

        assert!(!can_toggle_lock(Some("@host:x"), "@anyone:x", false));
        assert!(can_toggle_lock(Some("@host:x"), "@host:x", false));
        assert!(can_toggle_lock(Some("@host:x"), "@mod:x", true));
    }
}

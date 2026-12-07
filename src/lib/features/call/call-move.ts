import type { RoomListItemView, RoomPowerLevelsView } from '#src/generated/protocol';
import { isRecord } from '#lib/guards.js';
import type { CoreClient } from '#lib/core/client.svelte.js';

import type { CallSession } from './call-session.svelte.js';

export const CALL_MOVE_EVENT_TYPE = 'moe.sable.call.move';
export const MOVE_MAX_AGE_MS = 60_000;

export interface CallMoveEvent {
  eventId: string | null;
  roomId: string;
  sender: string;
  targetUserId: string;
  targetRoomId: string;
  originServerTs: number | null;
}

export function parseCallMoveEvent(raw: unknown): CallMoveEvent | null {
  if (!isRecord(raw)) return null;
  if (raw.type !== CALL_MOVE_EVENT_TYPE) return null;
  if (typeof raw.room_id !== 'string' || !raw.room_id) return null;
  if (typeof raw.sender !== 'string' || !raw.sender) return null;
  if (!isRecord(raw.content) || raw.content.v !== 1) return null;
  if (typeof raw.content.target_user_id !== 'string' || !raw.content.target_user_id) return null;
  if (typeof raw.content.target_room_id !== 'string' || !raw.content.target_room_id) return null;
  if (raw.content.target_room_id === raw.room_id) return null;

  return {
    eventId: typeof raw.event_id === 'string' && raw.event_id ? raw.event_id : null,
    roomId: raw.room_id,
    sender: raw.sender,
    targetUserId: raw.content.target_user_id,
    targetRoomId: raw.content.target_room_id,
    originServerTs:
      typeof raw.origin_server_ts === 'number' && Number.isFinite(raw.origin_server_ts)
        ? raw.origin_server_ts
        : null,
  };
}

export function isFreshMoveEvent(originServerTs: number | null, nowMs = Date.now()): boolean {
  if (originServerTs === null) return true;
  return nowMs - originServerTs <= MOVE_MAX_AGE_MS;
}

function powerLevelFor(levels: RoomPowerLevelsView, userId: string): number {
  return Object.hasOwn(levels.users, userId) ? levels.users[userId] : levels.users_default;
}

async function resolveModeratorMove(
  rpc: CoreClient['rpc'],
  fromRoomId: string,
  targetRoomId: string,
  senderUserId: string
): Promise<{ allowed: boolean; senderName: string | null }> {
  try {
    const [sourceLevels, sourceMember, targetLevels, targetMember] = await Promise.all([
      rpc.members.powerLevels({ room_id: fromRoomId }),
      rpc.members.member({ room_id: fromRoomId, user_id: senderUserId }),
      rpc.members.powerLevels({ room_id: targetRoomId }),
      rpc.members.member({ room_id: targetRoomId, user_id: senderUserId }),
    ]);
    const sourceLevel = sourceMember?.power_level ?? powerLevelFor(sourceLevels, senderUserId);
    const targetLevel = targetMember?.power_level ?? powerLevelFor(targetLevels, senderUserId);
    const allowed =
      sourceLevel >= sourceLevels.kick &&
      targetMember?.membership === 'join' &&
      targetLevel >= targetLevels.kick;
    return {
      allowed,
      senderName: sourceMember?.display_name ?? targetMember?.display_name ?? null,
    };
  } catch {
    return { allowed: false, senderName: null };
  }
}

async function canJoinTargetRoom(
  rpc: CoreClient['rpc'],
  targetRoom: RoomListItemView,
  serviceUrl: string | null
): Promise<boolean> {
  const [rulesView, support] = await Promise.all([
    rpc.room_state.rules({ room_id: targetRoom.room_id }).catch(() => null),
    rpc.calls
      .support({ room_id: targetRoom.room_id, livekit_service_url: serviceUrl })
      .catch(() => null),
  ]);
  const blockedByRules = rulesView !== null && rulesView.require_acceptance && !rulesView.accepted;
  return (
    !blockedByRules &&
    support !== null &&
    support.can_join &&
    (support.has_focus || targetRoom.call_participants.length > 0)
  );
}

export async function sendCallMove(
  rpc: CoreClient['rpc'],
  fromRoomId: string,
  targetUserId: string,
  targetRoomId: string
): Promise<void> {
  await rpc.messages.sendRawEvent({
    room_id: fromRoomId,
    event_type: CALL_MOVE_EVENT_TYPE,
    content: {
      v: 1,
      target_user_id: targetUserId,
      target_room_id: targetRoomId,
    },
    persona: null,
  });
}

export interface CallMoveNotice {
  fromRoomId: string;
  targetRoomId: string;
  targetRoomName: string | null;
  senderName: string | null;
}

export interface WatchCallMovesDeps {
  core: Pick<CoreClient, 'rpc' | 'session' | 'subscribeEvents'>;
  callSession: Pick<CallSession, 'active' | 'roomId' | 'microphoneEnabled' | 'transport' | 'switchTo'>;
  roomById: (roomId: string) => RoomListItemView | undefined;
  resolveServiceUrl: () => Promise<string | null>;
  onMoved?: (info: CallMoveNotice) => void;
  now?: () => number;
}

export function watchCallMoves(deps: WatchCallMovesDeps): () => void {
  const seenEventIds = new Set<string>();
  const now = deps.now ?? Date.now;

  return deps.core.subscribeEvents((event) => {
    if (event.type !== 'widget_room_event') return;
    const parsed = parseCallMoveEvent(event.event);
    if (!parsed) return;
    if (!deps.callSession.active || deps.callSession.roomId !== parsed.roomId) return;

    const ownUserId = deps.core.session?.user_id;
    if (!ownUserId || parsed.targetUserId !== ownUserId || parsed.sender === ownUserId) return;
    if (!isFreshMoveEvent(parsed.originServerTs, now())) return;

    if (parsed.eventId !== null) {
      if (seenEventIds.has(parsed.eventId)) return;
      if (seenEventIds.size >= 200) seenEventIds.clear();
      seenEventIds.add(parsed.eventId);
    }

    const targetRoom = deps.roomById(parsed.targetRoomId);
    if (!targetRoom || targetRoom.state !== 'joined' || targetRoom.room_kind !== 'voice') return;

    void (async () => {
      const modResult = await resolveModeratorMove(
        deps.core.rpc,
        parsed.roomId,
        parsed.targetRoomId,
        parsed.sender
      );
      if (!modResult.allowed) return;

      const serviceUrl = await deps.resolveServiceUrl().catch(() => null);
      const eligible = await canJoinTargetRoom(deps.core.rpc, targetRoom, serviceUrl);
      if (!eligible) return;

      if (!deps.callSession.active || deps.callSession.roomId !== parsed.roomId) return;

      deps.onMoved?.({
        fromRoomId: parsed.roomId,
        targetRoomId: parsed.targetRoomId,
        targetRoomName: targetRoom.display_name || targetRoom.name || null,
        senderName: modResult.senderName,
      });

      void deps.callSession.switchTo(
        parsed.targetRoomId,
        {
          microphone: deps.callSession.microphoneEnabled,
          camera: deps.callSession.transport.cameraEnabled,
        },
        serviceUrl
      );
    })();
  });
}

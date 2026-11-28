import { isRecord } from '#lib/guards.js';
import type { CoreClient } from '#lib/core/client.svelte.js';
import type { CallSession } from './call-session.svelte.js';

export const CALL_DISCONNECT_EVENT_TYPE = 'moe.sable.call.disconnect';
export const DISCONNECT_MAX_AGE_MS = 60_000;

export interface CallDisconnectEvent {
  eventId: string | null;
  roomId: string;
  sender: string;
  targetUserId: string;
  originServerTs: number | null;
}

export function parseCallDisconnectEvent(raw: unknown): CallDisconnectEvent | null {
  if (!isRecord(raw)) return null;
  if (raw.type !== CALL_DISCONNECT_EVENT_TYPE) return null;
  if (typeof raw.room_id !== 'string' || !raw.room_id) return null;
  if (typeof raw.sender !== 'string' || !raw.sender) return null;
  if (!isRecord(raw.content) || raw.content.v !== 1) return null;
  if (typeof raw.content.target_user_id !== 'string' || !raw.content.target_user_id) return null;

  return {
    eventId: typeof raw.event_id === 'string' && raw.event_id ? raw.event_id : null,
    roomId: raw.room_id,
    sender: raw.sender,
    targetUserId: raw.content.target_user_id,
    originServerTs:
      typeof raw.origin_server_ts === 'number' && Number.isFinite(raw.origin_server_ts)
        ? raw.origin_server_ts
        : null,
  };
}

export function isFreshDisconnectEvent(
  originServerTs: number | null,
  nowMs = Date.now()
): boolean {
  if (originServerTs === null) return true;
  return nowMs - originServerTs <= DISCONNECT_MAX_AGE_MS;
}

async function resolveModeratorDisconnect(
  rpc: CoreClient['rpc'],
  roomId: string,
  senderUserId: string
): Promise<{ allowed: boolean; senderName: string | null }> {
  try {
    const [levels, member] = await Promise.all([
      rpc.members.powerLevels({ room_id: roomId }),
      rpc.members.member({ room_id: roomId, user_id: senderUserId }),
    ]);
    const fallbackLevel = Object.hasOwn(levels.users, senderUserId)
      ? levels.users[senderUserId]
      : levels.users_default;
    const senderLevel = member?.power_level ?? fallbackLevel;
    return {
      allowed: senderLevel >= levels.kick,
      senderName: member?.display_name ?? null,
    };
  } catch {
    return { allowed: false, senderName: null };
  }
}

export async function canSenderDisconnect(
  rpc: CoreClient['rpc'],
  roomId: string,
  senderUserId: string
): Promise<boolean> {
  const result = await resolveModeratorDisconnect(rpc, roomId, senderUserId);
  return result.allowed;
}

export async function sendCallDisconnect(
  rpc: CoreClient['rpc'],
  roomId: string,
  targetUserId: string
): Promise<void> {
  await rpc.messages.sendRawEvent({
    room_id: roomId,
    event_type: CALL_DISCONNECT_EVENT_TYPE,
    content: {
      v: 1,
      target_user_id: targetUserId,
    },
    persona: null,
  });
}

export interface WatchCallDisconnectsDeps {
  core: Pick<CoreClient, 'rpc' | 'session' | 'subscribeEvents'>;
  callSession: Pick<CallSession, 'active' | 'roomId' | 'leave'>;
  onDisconnected?: (senderName: string | null) => void;
  now?: () => number;
}

export function watchCallDisconnects(deps: WatchCallDisconnectsDeps): () => void {
  const seenEventIds = new Set<string>();
  const now = deps.now ?? Date.now;

  return deps.core.subscribeEvents((event) => {
    if (event.type !== 'widget_room_event') return;
    const parsed = parseCallDisconnectEvent(event.event);
    if (!parsed) return;
    if (!deps.callSession.active || deps.callSession.roomId !== parsed.roomId) return;

    const ownUserId = deps.core.session?.user_id;
    if (!ownUserId || parsed.targetUserId !== ownUserId || parsed.sender === ownUserId) return;
    if (!isFreshDisconnectEvent(parsed.originServerTs, now())) return;

    if (parsed.eventId !== null) {
      if (seenEventIds.has(parsed.eventId)) return;
      if (seenEventIds.size >= 200) seenEventIds.clear();
      seenEventIds.add(parsed.eventId);
    }

    void resolveModeratorDisconnect(deps.core.rpc, parsed.roomId, parsed.sender).then(
      ({ allowed, senderName }) => {
        if (!allowed) return;
        if (!deps.callSession.active || deps.callSession.roomId !== parsed.roomId) return;
        void deps.callSession.leave();
        deps.onDisconnected?.(senderName);
      }
    );
  });
}

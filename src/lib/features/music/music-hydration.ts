import type { CoreClient } from '#lib/core/client.svelte.js';
import type { CallSession } from '#lib/features/call/call-session.svelte.js';
import { isRecord } from '#lib/guards.js';

import type { MusicErrorCode } from './music-pending.svelte.js';
import {
  MUSIC_ACTION_EVENT_TYPE,
  MUSIC_SEARCH_EVENT_TYPE,
  MUSIC_STATE_EVENT_TYPE,
  parseMusicSearchResultsEvent,
  parseMusicStateEvent,
  type MusicActionPayload,
  type MusicSearchResultsEvent,
  type MusicState,
} from './music-protocol.js';

export interface MusicSessionDeps {
  core: Pick<CoreClient, 'rpc' | 'session' | 'subscribeEvents'>;
  callSession: Pick<CallSession, 'active' | 'roomId'>;
  isModerator?: (roomId: string, userId: string) => boolean;
  onBackgroundError?: (code: MusicErrorCode) => void;
}

export interface EnsureBotOptions {
  rpc: CoreClient['rpc'];
  roomId: string;
  botUserId: string;
  waitForState: (timeoutMs: number) => Promise<boolean>;
  isCancelled: () => boolean;
  timeoutMs?: number;
  pollIntervalMs?: number;
}

export interface BotWaiter {
  wait: (timeoutMs: number) => Promise<boolean>;
  notify: () => void;
  clear: () => void;
}

const DEFAULT_BOT_JOIN_TIMEOUT_MS = 8_000;
const DEFAULT_POLL_INTERVAL_MS = 400;
const TIMELINE_SUBSCRIBE_SETTLE_MS = 350;

export function createBotWaiter(): BotWaiter {
  const waiters = new Set<() => void>();
  return {
    wait(timeoutMs: number): Promise<boolean> {
      return new Promise((resolve) => {
        const done = (ready: boolean): void => {
          clearTimeout(timer);
          waiters.delete(onReady);
          resolve(ready);
        };
        const onReady = (): void => {
          done(true);
        };
        const timer = setTimeout(() => {
          done(false);
        }, timeoutMs);
        waiters.add(onReady);
      });
    },
    notify(): void {
      for (const resolve of waiters) resolve();
      waiters.clear();
    },
    clear(): void {
      waiters.clear();
    },
  };
}

export async function ensureMusicBotInRoom(opts: EnsureBotOptions): Promise<void> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_BOT_JOIN_TIMEOUT_MS;
  const pollIntervalMs = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;

  const isJoined = async (): Promise<boolean> => {
    try {
      const member = await opts.rpc.members.member({
        room_id: opts.roomId,
        user_id: opts.botUserId,
      });
      return member?.membership === 'join';
    } catch {
      return false;
    }
  };

  if ((await isJoined()) || opts.isCancelled()) return;

  try {
    await opts.rpc.rooms.invite({
      room_id: opts.roomId,
      user_id: opts.botUserId,
    });
  } catch {
    // Bot may already be invited, banned, or require moderator invite permissions.
  }
  if (opts.isCancelled()) return;

  const abort = new AbortController();
  const pollUntilJoined = (async (): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs;
    while (!abort.signal.aborted && !opts.isCancelled() && Date.now() < deadline) {
      if (await isJoined()) {
        await new Promise((resolve) => setTimeout(resolve, TIMELINE_SUBSCRIBE_SETTLE_MS));
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
    return false;
  })();

  await Promise.race([opts.waitForState(timeoutMs), pollUntilJoined]);
  abort.abort();
}

export function blendClockOffset(
  originServerTs: number,
  currentOffset: number,
  hasOffset: boolean
): { offset: number; hasOffset: boolean } {
  if (originServerTs <= 0) return { offset: currentOffset, hasOffset };
  const sample = Date.now() - originServerTs;
  if (Math.abs(sample) >= 86_400_000) return { offset: currentOffset, hasOffset };
  return {
    offset: hasOffset ? Math.round(currentOffset * 0.7 + sample * 0.3) : sample,
    hasOffset: true,
  };
}

export async function sendMusicActionEvent(
  rpc: CoreClient['rpc'],
  roomId: string,
  payload: Omit<MusicActionPayload, 'v'>
): Promise<void> {
  await rpc.messages.sendRawEvent({
    room_id: roomId,
    event_type: MUSIC_ACTION_EVENT_TYPE,
    content: { v: 1, ...payload },
  });
}

export async function fetchLatestMusicState(
  rpc: CoreClient['rpc'],
  roomId: string
): Promise<MusicState | null> {
  const rawEvents = await rpc.timeline.events({
    room_id: roomId,
    event_type: MUSIC_STATE_EVENT_TYPE,
    msgtype: null,
    state_key: null,
    limit: 25,
    since: null,
  });
  let latest: MusicState | null = null;
  for (const raw of rawEvents) {
    const parsed = parseMusicStateEvent(raw);
    if (
      parsed &&
      (!latest ||
        parsed.originServerTs > latest.originServerTs ||
        (parsed.originServerTs === latest.originServerTs && parsed.sentAtMs > latest.sentAtMs))
    ) {
      latest = parsed;
    }
  }
  return latest;
}

export function subscribeMusicRoomEvents(
  core: MusicSessionDeps['core'],
  roomId: string,
  callbacks: {
    onState: (state: MusicState) => void;
    onSearch: (results: MusicSearchResultsEvent) => void;
  }
): () => void {
  return core.subscribeEvents((event) => {
    if (event.type !== 'widget_room_event' || !isRecord(event.event)) return;
    if (event.event.room_id !== roomId) return;
    if (event.event.type === MUSIC_STATE_EVENT_TYPE) {
      const parsed = parseMusicStateEvent(event.event);
      if (parsed) callbacks.onState(parsed);
    } else if (event.event.type === MUSIC_SEARCH_EVENT_TYPE) {
      const parsed = parseMusicSearchResultsEvent(event.event);
      if (parsed) callbacks.onSearch(parsed);
    }
  });
}

export async function hydrateMusicRoom(
  core: MusicSessionDeps['core'],
  roomId: string,
  callbacks: {
    isActiveRoom: () => boolean;
    onOwnModerator: (isMod: boolean) => void;
    onState: (state: MusicState) => void;
  }
): Promise<void> {
  if ('members' in core.rpc) {
    void core.rpc.members
      .permissions({ room_id: roomId })
      .then((perms) => {
        if (callbacks.isActiveRoom()) callbacks.onOwnModerator(perms.own_power_level >= 50);
      })
      .catch(() => {});
  }
  try {
    const latest = await fetchLatestMusicState(core.rpc, roomId);
    if (callbacks.isActiveRoom() && latest) callbacks.onState(latest);
  } catch (error) {
    console.debug('[sable music] failed to hydrate music state', error);
  }
}

export async function dispatchMusicAction(opts: {
  core: MusicSessionDeps['core'];
  roomId: string;
  payload: Omit<MusicActionPayload, 'v'>;
  botPresent: boolean;
  effectiveBotUserId: string | null;
  waitForState: (ms: number) => Promise<boolean>;
  isCancelled: () => boolean;
}): Promise<boolean> {
  try {
    const needsBot = (opts.payload.action === 'enqueue' || opts.payload.action === 'search') && !opts.botPresent;
    const targetBot = needsBot ? opts.effectiveBotUserId : null;
    if (targetBot) {
      await ensureMusicBotInRoom({
        rpc: opts.core.rpc,
        roomId: opts.roomId,
        botUserId: targetBot,
        waitForState: opts.waitForState,
        isCancelled: opts.isCancelled,
      });
      if (opts.isCancelled()) return false;
    }
    await sendMusicActionEvent(opts.core.rpc, opts.roomId, opts.payload);
    return true;
  } catch (error) {
    console.warn('[sable music] failed to send music action', error);
    return false;
  }
}

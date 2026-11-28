import { getContext, setContext } from 'svelte';

import {
  participantVolume,
  setParticipantVolume,
} from '#lib/features/call/participant-volumes.svelte.js';
import { isRecord } from '#lib/guards.js';

import {
  defaultMusicBotUserId,
  rememberMusicBotUserId,
} from './music-bot-identity.js';
import {
  blendClockOffset,
  createBotWaiter,
  ensureMusicBotInRoom,
  fetchLatestMusicState,
  sendMusicActionEvent,
  type MusicSessionDeps,
} from './music-hydration.js';
import {
  canControlMusic,
  canToggleMusicLock,
  emptyMusicState,
  expectedPositionMs,
  MUSIC_SEARCH_EVENT_TYPE,
  MUSIC_STATE_EVENT_TYPE,
  parseMusicSearchResultsEvent,
  parseMusicStateEvent,
  type MusicActionPayload,
  type MusicLoopMode,
  type MusicSearchResult,
  type MusicState,
} from './music-protocol.js';

export type { MusicSessionDeps };

const MUSIC_CONTEXT_KEY = Symbol('sable-music-session');

export function provideMusicSession(session: MusicSession): void {
  setContext(MUSIC_CONTEXT_KEY, session);
}

export function useMusicSession(): MusicSession {
  return getContext<MusicSession>(MUSIC_CONTEXT_KEY);
}

export function maybeUseMusicSession(): MusicSession | undefined {
  return getContext<MusicSession | undefined>(MUSIC_CONTEXT_KEY);
}

export class MusicSession {
  state = $state.raw<MusicState>(emptyMusicState());
  drawerOpen = $state(false);
  nowMs = $state(Date.now());
  searching = $state(false);
  searchResults = $state.raw<MusicSearchResult[]>([]);
  searchError = $state<string | null>(null);
  sending = $state(false);

  readonly #core: MusicSessionDeps['core'];
  readonly #call: MusicSessionDeps['callSession'];
  readonly #isModerator?: (roomId: string, userId: string) => boolean;
  #trackedRoomId: string | null = null;
  #ownIsModerator = $state(false);
  #unsubscribe: (() => void) | undefined;
  #tickTimer: ReturnType<typeof setInterval> | undefined;
  #activeSearchRequestId: string | null = null;
  #serverClockOffsetMs = 0;
  #hasClockOffset = false;
  #botWaiter = createBotWaiter();

  constructor(deps: MusicSessionDeps) {
    this.#core = deps.core;
    this.#call = deps.callSession;
    this.#isModerator = deps.isModerator;
  }

  get roomId(): string | null {
    return this.#call.active ? this.#call.roomId : null;
  }

  get active(): boolean {
    return (
      this.roomId !== null &&
      this.state.voiceRoomId === this.roomId &&
      this.state.status !== 'idle' &&
      this.state.status !== 'disconnected' &&
      this.state.current !== null
    );
  }

  get botPresent(): boolean {
    return (
      this.roomId !== null &&
      this.state.voiceRoomId === this.roomId &&
      this.state.status !== 'disconnected' &&
      this.state.botUserId !== null
    );
  }

  get botUserId(): string | null {
    return this.botPresent ? this.state.botUserId : null;
  }

  get effectiveBotUserId(): string | null {
    return this.state.botUserId ?? defaultMusicBotUserId(this.#core.session?.user_id);
  }

  get positionMs(): number {
    const adjustedNow = this.#hasClockOffset ? this.nowMs - this.#serverClockOffsetMs : this.nowMs;
    return expectedPositionMs(this.state, adjustedNow);
  }

  get localVolume(): number {
    const bot = this.effectiveBotUserId;
    return bot ? participantVolume(bot) : 1;
  }

  get canControl(): boolean {
    const userId = this.#core.session?.user_id ?? '';
    const roomId = this.roomId ?? '';
    const mod = this.#isModerator ? this.#isModerator(roomId, userId) : this.#ownIsModerator;
    return canControlMusic(this.state, userId, mod);
  }

  get canToggleLock(): boolean {
    const userId = this.#core.session?.user_id ?? '';
    const roomId = this.roomId ?? '';
    const mod = this.#isModerator ? this.#isModerator(roomId, userId) : this.#ownIsModerator;
    return canToggleMusicLock(this.state, userId, mod);
  }

  setLocalVolume(volume: number): void {
    const bot = this.effectiveBotUserId;
    if (bot) setParticipantVolume(bot, volume);
  }

  trackRoom(roomId: string | null): void {
    if (roomId === this.#trackedRoomId) return;
    this.dispose();
    this.#trackedRoomId = roomId;
    if (!roomId) return;

    this.#unsubscribe = this.#core.subscribeEvents((event) => {
      if (event.type !== 'widget_room_event' || !isRecord(event.event)) return;
      if (event.event.room_id !== roomId) return;

      if (event.event.type === MUSIC_STATE_EVENT_TYPE) {
        const parsed = parseMusicStateEvent(event.event);
        if (parsed) this.#applyState(parsed);
      } else if (event.event.type === MUSIC_SEARCH_EVENT_TYPE) {
        const parsed = parseMusicSearchResultsEvent(event.event);
        if (parsed && parsed.requestId === this.#activeSearchRequestId) {
          this.searchResults = parsed.results;
          this.searching = false;
        }
      }
    });

    void this.#hydrate(roomId);
  }

  dispose(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    if (this.#tickTimer !== undefined) {
      clearInterval(this.#tickTimer);
      this.#tickTimer = undefined;
    }
    this.#trackedRoomId = null;
    this.#ownIsModerator = false;
    this.#activeSearchRequestId = null;
    this.#serverClockOffsetMs = 0;
    this.#hasClockOffset = false;
    this.#botWaiter.clear();
    this.state = emptyMusicState();
    this.searchResults = [];
    this.searching = false;
    this.searchError = null;
    this.drawerOpen = false;
  }

  async #hydrate(roomId: string): Promise<void> {
    if (!this.#isModerator && 'members' in this.#core.rpc) {
      void this.#core.rpc.members
        .permissions({ room_id: roomId })
        .then((perms) => {
          if (this.#trackedRoomId === roomId) this.#ownIsModerator = perms.own_power_level >= 50;
        })
        .catch(() => {});
    }
    try {
      const latest = await fetchLatestMusicState(this.#core.rpc, roomId);
      if (this.#trackedRoomId === roomId && latest) this.#applyState(latest);
    } catch (error) {
      console.debug('[sable music] failed to hydrate music state', error);
    }
  }

  #applyState(next: MusicState): void {
    rememberMusicBotUserId(next.botUserId);
    const clock = blendClockOffset(
      next.originServerTs,
      this.#serverClockOffsetMs,
      this.#hasClockOffset
    );
    this.#serverClockOffsetMs = clock.offset;
    this.#hasClockOffset = clock.hasOffset;
    this.state = next;
    this.nowMs = Date.now();
    this.#syncTicker();
    if (next.voiceRoomId === this.#trackedRoomId && next.botUserId) {
      this.#botWaiter.notify();
    }
  }

  #syncTicker(): void {
    if (this.state.status === 'playing' && this.#tickTimer === undefined) {
      this.#tickTimer = setInterval(() => {
        this.nowMs = Date.now();
      }, 1000);
    } else if (this.state.status !== 'playing' && this.#tickTimer !== undefined) {
      clearInterval(this.#tickTimer);
      this.#tickTimer = undefined;
    }
  }

  async #sendAction(payload: Omit<MusicActionPayload, 'v'>): Promise<boolean> {
    const roomId = this.roomId;
    if (!roomId) return false;
    this.sending = true;
    try {
      const needsBot = (payload.action === 'enqueue' || payload.action === 'search') && !this.botPresent;
      const targetBot = needsBot ? this.effectiveBotUserId : null;
      if (targetBot) {
        await ensureMusicBotInRoom({
          rpc: this.#core.rpc,
          roomId,
          botUserId: targetBot,
          waitForState: (ms) => (this.botPresent ? Promise.resolve(true) : this.#botWaiter.wait(ms)),
          isCancelled: () => this.#trackedRoomId !== roomId,
        });
        if (this.#trackedRoomId !== roomId) return false;
      }
      await sendMusicActionEvent(this.#core.rpc, roomId, payload);
      return true;
    } catch (error) {
      console.warn('[sable music] failed to send music action', error);
      return false;
    } finally {
      this.sending = false;
    }
  }

  async enqueue(query: string): Promise<boolean> {
    const trimmed = query.trim();
    return trimmed ? this.#sendAction({ action: 'enqueue', query: trimmed }) : false;
  }

  enqueueVideo = (videoId: string): Promise<boolean> => this.#sendAction({ action: 'enqueue', videoId });

  async search(query: string): Promise<void> {
    const trimmed = query.trim();
    if (!trimmed) {
      this.searchResults = [];
      this.searching = false;
      return;
    }
    const requestId = crypto.randomUUID();
    this.#activeSearchRequestId = requestId;
    this.searching = true;
    this.searchError = null;
    const sent = await this.#sendAction({ action: 'search', query: trimmed, requestId });
    if (!sent && this.#activeSearchRequestId === requestId) {
      this.searching = false;
      this.searchError = 'send_failed';
    }
  }

  play = (): Promise<boolean> => this.#sendAction({ action: 'play' });
  pause = (): Promise<boolean> => this.#sendAction({ action: 'pause' });
  skip = (): Promise<boolean> => this.#sendAction({ action: 'skip' });
  seek = (positionMs: number): Promise<boolean> =>
    this.#sendAction({ action: 'seek', positionMs: Math.max(0, Math.round(positionMs)) });
  removeItem = (itemId: string): Promise<boolean> => this.#sendAction({ action: 'remove', itemId });
  moveItem = (itemId: string, targetIndex: number): Promise<boolean> =>
    this.#sendAction({ action: 'move', itemId, targetIndex });
  playItem = (itemId: string): Promise<boolean> => this.#sendAction({ action: 'play_item', itemId });
  cycleLoop = (): Promise<boolean> => {
    const next: MusicLoopMode =
      this.state.loopMode === 'off' ? 'track' : this.state.loopMode === 'track' ? 'queue' : 'off';
    return this.#sendAction({ action: 'loop', loopMode: next });
  };
  shuffle = (): Promise<boolean> => this.#sendAction({ action: 'shuffle' });
  setLocked = (locked: boolean): Promise<boolean> => this.#sendAction({ action: 'lock', locked });
  stop = (): Promise<boolean> => this.#sendAction({ action: 'stop' });
}

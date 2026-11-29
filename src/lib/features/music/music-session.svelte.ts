import { getContext, setContext } from 'svelte';

import { participantVolume, setParticipantVolume } from '#lib/features/call/participant-volumes.svelte.js';

import { defaultMusicBotUserId, rememberMusicBotUserId } from './music-bot-identity.js';
import {
  blendClockOffset,
  createBotWaiter,
  dispatchMusicAction,
  hydrateMusicRoom,
  subscribeMusicRoomEvents,
  type MusicSessionDeps,
} from './music-hydration.js';
import { MusicPendingTracker, type MusicErrorCode, type TransportAction } from './music-pending.svelte.js';
import {
  canControlMusic,
  canToggleMusicLock,
  emptyMusicState,
  expectedPositionMs,
  type MusicActionPayload,
  type MusicLoopMode,
  type MusicSearchResult,
  type MusicState,
} from './music-protocol.js';

export type { MusicErrorCode, MusicSessionDeps, TransportAction };

const MUSIC_CONTEXT_KEY = Symbol('sable-music-session');
export const provideMusicSession = (session: MusicSession): void => { setContext(MUSIC_CONTEXT_KEY, session); };
export const useMusicSession = (): MusicSession => getContext<MusicSession>(MUSIC_CONTEXT_KEY);
export const maybeUseMusicSession = (): MusicSession | undefined => getContext<MusicSession | undefined>(MUSIC_CONTEXT_KEY);

export class MusicSession {
  state = $state.raw<MusicState>(emptyMusicState());
  drawerOpen = $state(false);
  nowMs = $state(Date.now());
  searching = $state(false);
  searchResults = $state.raw<MusicSearchResult[]>([]);
  sending = $state(false);

  readonly #core: MusicSessionDeps['core'];
  readonly #call: MusicSessionDeps['callSession'];
  readonly #isModerator?: (roomId: string, userId: string) => boolean;
  readonly #onBackgroundError?: (code: MusicErrorCode) => void;
  readonly #pending = new MusicPendingTracker();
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
    this.#onBackgroundError = deps.onBackgroundError;
  }

  get roomId(): string | null { return this.#call.active ? this.#call.roomId : null; }
  get active(): boolean {
    return (
      this.roomId !== null &&
      this.state.voiceRoomId === this.roomId &&
      this.state.status !== 'idle' &&
      this.state.status !== 'disconnected' &&
      this.state.current !== null
    );
  }
  get loading(): boolean {
    return this.roomId !== null && this.state.voiceRoomId === this.roomId && this.state.status === 'loading';
  }
  get pendingEnqueue(): boolean { return this.#pending.hasPendingEnqueue; }
  get pendingEnqueueLabel(): string | null { return this.#pending.pendingEnqueueLabel; }
  get hasPendingUrlEnqueue(): boolean { return this.#pending.hasPendingUrlEnqueue; }
  get hasSearched(): boolean { return this.#pending.hasSearched; }
  get actionError(): MusicErrorCode | null { return this.#pending.error; }
  get botPresent(): boolean {
    return (
      this.roomId !== null &&
      this.state.voiceRoomId === this.roomId &&
      this.state.status !== 'disconnected' &&
      this.state.botUserId !== null
    );
  }
  get botUserId(): string | null { return this.botPresent ? this.state.botUserId : null; }
  get effectiveBotUserId(): string | null {
    return this.state.botUserId ?? defaultMusicBotUserId(this.#core.session?.user_id);
  }
  get positionMs(): number {
    const adjusted = this.#hasClockOffset ? this.nowMs - this.#serverClockOffsetMs : this.nowMs;
    return expectedPositionMs(this.state, adjusted);
  }
  get localVolume(): number {
    const bot = this.effectiveBotUserId;
    return bot ? participantVolume(bot) : 1;
  }
  get canControl(): boolean { return canControlMusic(this.state, this.#core.session?.user_id ?? '', this.#isMod()); }
  get canToggleLock(): boolean { return canToggleMusicLock(this.state, this.#core.session?.user_id ?? '', this.#isMod()); }

  #isMod(): boolean {
    const userId = this.#core.session?.user_id ?? '';
    return this.#isModerator ? this.#isModerator(this.roomId ?? '', userId) : this.#ownIsModerator;
  }

  isVideoPending = (videoId: string): boolean => this.#pending.isVideoPending(videoId);
  isVideoRecentlyQueued = (videoId: string): boolean => this.#pending.isVideoRecentlyQueued(videoId);
  isTransportPending = (action: TransportAction): boolean => this.#pending.isTransportPending(action);
  dismissError = (): void => { this.#pending.dismissError(); };

  setLocalVolume(volume: number): void {
    const bot = this.effectiveBotUserId;
    if (bot) setParticipantVolume(bot, volume);
  }

  trackRoom(roomId: string | null): void {
    if (roomId === this.#trackedRoomId) return;
    this.dispose();
    this.#trackedRoomId = roomId;
    if (!roomId) return;

    this.#unsubscribe = subscribeMusicRoomEvents(this.#core, roomId, {
      onState: (parsed) => { this.#applyState(parsed); },
      onSearch: (parsed) => {
        if (parsed.requestId === this.#activeSearchRequestId) {
          this.#pending.completeSearch();
          this.searchResults = parsed.results;
          this.searching = false;
        }
      },
    });
    void hydrateMusicRoom(this.#core, roomId, {
      isActiveRoom: () => this.#trackedRoomId === roomId,
      onOwnModerator: (isMod) => {
        if (!this.#isModerator) this.#ownIsModerator = isMod;
      },
      onState: (latest) => { this.#applyState(latest); },
    });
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
    this.#pending.reset();
    this.state = emptyMusicState();
    this.searchResults = [];
    this.searching = false;
    this.drawerOpen = false;
  }

  #applyState(next: MusicState): void {
    if (
      this.state.voiceRoomId === next.voiceRoomId &&
      this.state.lastEventId !== null &&
      (next.lastEventId === this.state.lastEventId ||
        next.originServerTs < this.state.originServerTs ||
        (next.originServerTs === this.state.originServerTs && next.sentAtMs < this.state.sentAtMs))
    ) {
      return;
    }
    rememberMusicBotUserId(next.botUserId);
    const clock = blendClockOffset(next.originServerTs, this.#serverClockOffsetMs, this.#hasClockOffset);
    this.#serverClockOffsetMs = clock.offset;
    this.#hasClockOffset = clock.hasOffset;
    this.state = next;
    this.nowMs = Date.now();
    this.#syncTicker();
    this.#pending.reconcileState(next);
    if (next.voiceRoomId === this.#trackedRoomId && next.botUserId) this.#botWaiter.notify();
  }

  #syncTicker(): void {
    if (this.state.status === 'playing' && this.#tickTimer === undefined) {
      this.#tickTimer = setInterval(() => { this.nowMs = Date.now(); }, 1000);
    } else if (this.state.status !== 'playing' && this.#tickTimer !== undefined) {
      clearInterval(this.#tickTimer);
      this.#tickTimer = undefined;
    }
  }

  #notifyError(code: MusicErrorCode): void {
    if (!this.drawerOpen) this.#onBackgroundError?.(code);
  }

  async #sendAction(payload: Omit<MusicActionPayload, 'v'>): Promise<boolean> {
    const roomId = this.roomId;
    if (!roomId) return false;
    this.sending = true;
    try {
      return await dispatchMusicAction({
        core: this.#core,
        roomId,
        payload,
        botPresent: this.botPresent,
        effectiveBotUserId: this.effectiveBotUserId,
        waitForState: (ms) => (this.botPresent ? Promise.resolve(true) : this.#botWaiter.wait(ms)),
        isCancelled: () => this.#trackedRoomId !== roomId,
      });
    } finally {
      this.sending = false;
    }
  }

  async #enqueueWithTracking(
    payload: Omit<MusicActionPayload, 'v'>,
    label: string | null,
    videoId: string | null
  ): Promise<boolean> {
    if (!this.roomId) return false;
    const pendingId = this.#pending.beginEnqueue(
      label,
      videoId,
      { eventId: this.state.lastEventId, currentId: this.state.current?.id ?? null, queueLength: this.state.queue.length },
      () => { this.#notifyError('enqueue_timeout'); }
    );
    const sent = await this.#sendAction(payload);
    if (!sent) {
      this.#pending.failEnqueue(pendingId, 'send_failed');
      this.#notifyError('send_failed');
    }
    return sent;
  }

  async enqueue(query: string): Promise<boolean> {
    const trimmed = query.trim();
    return trimmed ? this.#enqueueWithTracking({ action: 'enqueue', query: trimmed }, null, null) : false;
  }

  async enqueueVideo(videoId: string, label?: string): Promise<boolean> {
    if (!videoId || this.#pending.isVideoPending(videoId)) return false;
    return this.#enqueueWithTracking({ action: 'enqueue', videoId }, label ?? null, videoId);
  }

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
    this.#pending.beginSearch(() => {
      if (this.#activeSearchRequestId === requestId) {
        this.searching = false;
        this.#notifyError('search_timeout');
      }
    });
    const sent = await this.#sendAction({ action: 'search', query: trimmed, requestId });
    if (!sent && this.#activeSearchRequestId === requestId) {
      this.searching = false;
      this.#pending.failSearch('send_failed');
      this.#notifyError('send_failed');
    }
  }

  async #sendGuardedTransport(action: TransportAction, payload: Omit<MusicActionPayload, 'v'>): Promise<boolean> {
    if (this.#pending.isTransportPending(action)) return false;
    this.#pending.beginTransport(action);
    const sent = await this.#sendAction(payload);
    if (!sent) this.#pending.clearTransport(action);
    return sent;
  }

  play = (): Promise<boolean> => (this.loading ? Promise.resolve(false) : this.#sendGuardedTransport('play', { action: 'play' }));
  pause = (): Promise<boolean> => (this.loading ? Promise.resolve(false) : this.#sendGuardedTransport('pause', { action: 'pause' }));
  skip = (): Promise<boolean> => this.#sendGuardedTransport('skip', { action: 'skip' });
  seek = (positionMs: number): Promise<boolean> =>
    this.loading ? Promise.resolve(false) : this.#sendAction({ action: 'seek', positionMs: Math.max(0, Math.round(positionMs)) });
  removeItem = (itemId: string): Promise<boolean> => this.#sendAction({ action: 'remove', itemId });
  moveItem = (itemId: string, targetIndex: number): Promise<boolean> => this.#sendAction({ action: 'move', itemId, targetIndex });
  playItem = (itemId: string): Promise<boolean> => this.#sendGuardedTransport('play_item', { action: 'play_item', itemId });
  cycleLoop = (): Promise<boolean> => {
    const next: MusicLoopMode = this.state.loopMode === 'off' ? 'track' : this.state.loopMode === 'track' ? 'queue' : 'off';
    return this.#sendAction({ action: 'loop', loopMode: next });
  };
  shuffle = (): Promise<boolean> => this.#sendAction({ action: 'shuffle' });
  clearQueue = (): Promise<boolean> => this.#sendAction({ action: 'clear' });
  toggleAutoDj = (): Promise<boolean> => this.#sendAction({ action: 'auto_dj', autoDj: !this.state.autoDj });
  syncState = (): Promise<boolean> => this.#sendAction({ action: 'sync' });
  setLocked = (locked: boolean): Promise<boolean> => this.#sendAction({ action: 'lock', locked });
  stop = (): Promise<boolean> => { this.#pending.clearForStop(); return this.#sendAction({ action: 'stop' }); };
}

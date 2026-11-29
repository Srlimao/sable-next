import { SvelteMap } from 'svelte/reactivity';

import type { MusicState } from './music-protocol.js';

export type MusicErrorCode = 'send_failed' | 'search_timeout' | 'enqueue_timeout';
export type TransportAction = 'play' | 'pause' | 'skip' | 'stop' | 'play_item';

export interface EnqueueBaseline {
  eventId: string | null;
  currentId: string | null;
  queueLength: number;
}

interface PendingEnqueue {
  id: string;
  label: string | null;
  videoId: string | null;
  prevEventId: string | null;
  prevCurrentId: string | null;
  prevQueueLength: number;
}

export const MUSIC_REQUEST_TIMEOUT_MS = 15_000;
export const RECENTLY_QUEUED_MS = 2_000;
export const TRANSPORT_LOCK_MS = 2_500;

export class MusicPendingTracker {
  pendingEnqueues = $state.raw<PendingEnqueue[]>([]);
  recentlyQueuedVideoIds = $state.raw<string[]>([]);
  hasSearched = $state(false);
  error = $state<MusicErrorCode | null>(null);
  pendingTransport = $state.raw<TransportAction[]>([]);

  #enqueueTimers = new SvelteMap<string, ReturnType<typeof setTimeout>>();
  #queuedTimers = new SvelteMap<string, ReturnType<typeof setTimeout>>();
  #transportTimers = new SvelteMap<TransportAction, ReturnType<typeof setTimeout>>();
  #searchTimer: ReturnType<typeof setTimeout> | undefined;

  get hasPendingEnqueue(): boolean {
    return this.pendingEnqueues.length > 0;
  }

  get pendingEnqueueLabel(): string | null {
    return this.pendingEnqueues.at(0)?.label ?? null;
  }

  get hasPendingUrlEnqueue(): boolean {
    return this.pendingEnqueues.some((entry) => entry.videoId === null);
  }

  isVideoPending(videoId: string): boolean {
    return this.pendingEnqueues.some((entry) => entry.videoId === videoId);
  }

  isVideoRecentlyQueued(videoId: string): boolean {
    return this.recentlyQueuedVideoIds.includes(videoId);
  }

  isTransportPending(action: TransportAction): boolean {
    return this.pendingTransport.includes(action);
  }

  beginEnqueue(
    label: string | null,
    videoId: string | null,
    baseline: EnqueueBaseline,
    onTimeout: () => void
  ): string {
    const id = crypto.randomUUID();
    this.error = null;
    const next: PendingEnqueue = {
      id,
      label,
      videoId,
      prevEventId: baseline.eventId,
      prevCurrentId: baseline.currentId,
      prevQueueLength: baseline.queueLength,
    };
    this.pendingEnqueues = [...this.pendingEnqueues, next];
    const timer = setTimeout(() => {
      this.#enqueueTimers.delete(id);
      if (this.pendingEnqueues.some((entry) => entry.id === id)) {
        this.failEnqueue(id, 'enqueue_timeout');
        onTimeout();
      }
    }, MUSIC_REQUEST_TIMEOUT_MS);
    this.#enqueueTimers.set(id, timer);
    return id;
  }

  failEnqueue(id: string, code: MusicErrorCode): void {
    const timer = this.#enqueueTimers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.#enqueueTimers.delete(id);
    }
    if (this.pendingEnqueues.some((entry) => entry.id === id)) {
      this.pendingEnqueues = this.pendingEnqueues.filter((entry) => entry.id !== id);
    }
    this.error = code;
  }

  reconcileState(state: MusicState): void {
    this.#clearAllTransportLocks();
    if (this.pendingEnqueues.length === 0) return;

    const remaining: PendingEnqueue[] = [];
    let confirmedAny = false;

    for (const entry of this.pendingEnqueues) {
      if (isEnqueueConfirmed(entry, state)) {
        confirmedAny = true;
        const timer = this.#enqueueTimers.get(entry.id);
        if (timer !== undefined) {
          clearTimeout(timer);
          this.#enqueueTimers.delete(entry.id);
        }
        if (entry.videoId) this.#markRecentlyQueued(entry.videoId);
      } else {
        remaining.push(entry);
      }
    }

    if (remaining.length !== this.pendingEnqueues.length) {
      this.pendingEnqueues = remaining;
    }
    if (confirmedAny) this.error = null;
  }

  beginSearch(onTimeout: () => void): void {
    this.#clearSearchTimer();
    this.error = null;
    this.#searchTimer = setTimeout(() => {
      this.#searchTimer = undefined;
      this.error = 'search_timeout';
      onTimeout();
    }, MUSIC_REQUEST_TIMEOUT_MS);
  }

  completeSearch(): void {
    this.#clearSearchTimer();
    this.hasSearched = true;
    this.error = null;
  }

  failSearch(code: MusicErrorCode): void {
    this.#clearSearchTimer();
    this.error = code;
  }

  beginTransport(action: TransportAction): void {
    this.clearTransport(action);
    this.error = null;
    this.pendingTransport = [...this.pendingTransport, action];
    const timer = setTimeout(() => {
      this.clearTransport(action);
    }, TRANSPORT_LOCK_MS);
    this.#transportTimers.set(action, timer);
  }

  clearTransport(action: TransportAction): void {
    const timer = this.#transportTimers.get(action);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.#transportTimers.delete(action);
    }
    if (this.pendingTransport.includes(action)) {
      this.pendingTransport = this.pendingTransport.filter((entry) => entry !== action);
    }
  }

  clearForStop(): void {
    for (const timer of this.#enqueueTimers.values()) clearTimeout(timer);
    this.#enqueueTimers.clear();
    this.pendingEnqueues = [];
    this.error = null;
  }

  dismissError(): void {
    this.error = null;
  }

  reset(): void {
    this.clearForStop();
    this.#clearSearchTimer();
    this.#clearAllTransportLocks();
    for (const timer of this.#queuedTimers.values()) clearTimeout(timer);
    this.#queuedTimers.clear();
    this.recentlyQueuedVideoIds = [];
    this.hasSearched = false;
  }

  #markRecentlyQueued(videoId: string): void {
    const existing = this.#queuedTimers.get(videoId);
    if (existing !== undefined) clearTimeout(existing);
    if (!this.recentlyQueuedVideoIds.includes(videoId)) {
      this.recentlyQueuedVideoIds = [...this.recentlyQueuedVideoIds, videoId];
    }
    const timer = setTimeout(() => {
      this.#queuedTimers.delete(videoId);
      this.recentlyQueuedVideoIds = this.recentlyQueuedVideoIds.filter((id) => id !== videoId);
    }, RECENTLY_QUEUED_MS);
    this.#queuedTimers.set(videoId, timer);
  }

  #clearSearchTimer(): void {
    if (this.#searchTimer !== undefined) {
      clearTimeout(this.#searchTimer);
      this.#searchTimer = undefined;
    }
  }

  #clearAllTransportLocks(): void {
    for (const timer of this.#transportTimers.values()) clearTimeout(timer);
    this.#transportTimers.clear();
    if (this.pendingTransport.length > 0) {
      this.pendingTransport = [];
    }
  }
}

function isEnqueueConfirmed(entry: PendingEnqueue, state: MusicState): boolean {
  if (entry.videoId !== null) {
    return (
      state.current?.videoId === entry.videoId ||
      state.queue.some((track) => track.videoId === entry.videoId)
    );
  }
  return (
    state.lastEventId !== entry.prevEventId &&
    (state.status === 'loading' ||
      state.status === 'playing' ||
      state.queue.length > entry.prevQueueLength ||
      (state.current !== null && state.current.id !== entry.prevCurrentId))
  );
}

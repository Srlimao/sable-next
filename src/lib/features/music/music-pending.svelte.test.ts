// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { CoreEvent } from '#src/generated/protocol';
import { core, mockRpc } from '#lib/core/__mocks__/context.js';

import {
  MUSIC_REQUEST_TIMEOUT_MS,
  RECENTLY_QUEUED_MS,
  TRANSPORT_LOCK_MS,
} from './music-pending.svelte.js';
import { MUSIC_STATE_EVENT_TYPE } from './music-protocol.js';
import { MusicSession, type MusicSessionDeps } from './music-session.svelte.js';

const defaultRpc = core.rpc;
let listeners: Array<(event: CoreEvent) => void> = [];

function emitState(overrides: Record<string, unknown>, eventId = '$s-1'): void {
  for (const listener of listeners) {
    listener({
      type: 'widget_room_event',
      event: {
        room_id: '!voice:example.org',
        event_id: eventId,
        origin_server_ts: Date.now(),
        type: MUSIC_STATE_EVENT_TYPE,
        content: {
          v: 1,
          botUserId: '@music:example.org',
          sessionId: 'sess-1',
          voiceRoomId: '!voice:example.org',
          hostUserId: '@alice:example.org',
          locked: false,
          status: 'idle',
          loopMode: 'off',
          shuffled: false,
          positionMs: 0,
          sentAtMs: Date.now(),
          current: null,
          queue: [],
          ...overrides,
        },
      },
    });
  }
}

function makeTrack(videoId: string, id = 't1') {
  return {
    id,
    videoId,
    title: `Track ${videoId}`,
    author: 'Artist',
    durationMs: 120_000,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    webpageUrl: `https://www.youtube.com/watch?v=${videoId}`,
    isLive: false,
    addedBy: '@alice:example.org',
  };
}

beforeEach(() => {
  listeners = [];
  vi.useFakeTimers();
  core.session = { account_id: 'a', user_id: '@alice:example.org', device_id: 'DEV' };
  core.subscribeEvents = vi.fn((listener: (event: CoreEvent) => void) => {
    listeners.push(listener);
    return () => {
      listeners = listeners.filter((entry) => entry !== listener);
    };
  });
});

afterEach(() => {
  vi.useRealTimers();
  core.rpc = defaultRpc;
  localStorage.clear();
  vi.restoreAllMocks();
});

test('keeps pending state across idle handshake, clears on loading, and tracks recentlyQueued', async () => {
  const sendRawEvent = vi.fn().mockResolvedValue('$act-1');
  core.rpc = mockRpc({
    timeline: { events: vi.fn().mockResolvedValue([]) },
    messages: { sendRawEvent },
    members: {
      permissions: vi.fn().mockResolvedValue({ own_power_level: 50 }),
      member: vi.fn().mockResolvedValue({ user_id: '@music:example.org', membership: 'join' }),
    },
  });

  const session = new MusicSession({
    core: core as unknown as MusicSessionDeps['core'],
    callSession: { active: true, roomId: '!voice:example.org' },
  });
  session.trackRoom('!voice:example.org');

  const urlOk = await session.enqueue('https://youtu.be/abc123');
  expect(urlOk).toBe(true);
  expect(session.pendingEnqueue).toBe(true);
  expect(session.hasPendingUrlEnqueue).toBe(true);

  // Bot handshake idle snapshot must NOT clear pending URL enqueue prematurely
  emitState({ status: 'idle', current: null, queue: [] }, '$idle-1');
  expect(session.pendingEnqueue).toBe(true);

  emitState({ status: 'loading', current: makeTrack('abc123') }, '$load-1');
  expect(session.pendingEnqueue).toBe(false);
  expect(session.loading).toBe(true);

  const dupFirst = await session.enqueueVideo('vid999', 'My Song');
  const dupSecond = await session.enqueueVideo('vid999', 'My Song');
  expect(dupFirst).toBe(true);
  expect(dupSecond).toBe(false);
  expect(session.isVideoPending('vid999')).toBe(true);
  expect(session.pendingEnqueueLabel).toBe('My Song');
  expect(sendRawEvent).toHaveBeenCalledTimes(2);

  emitState({ status: 'loading', current: makeTrack('abc123'), queue: [makeTrack('vid999', 't2')] }, '$q-1');
  expect(session.isVideoPending('vid999')).toBe(false);
  expect(session.isVideoRecentlyQueued('vid999')).toBe(true);

  vi.advanceTimersByTime(RECENTLY_QUEUED_MS);
  expect(session.isVideoRecentlyQueued('vid999')).toBe(false);
  session.dispose();
});

test('handles 15s search and enqueue timeouts with background error callback only when drawer is closed', async () => {
  const onBackgroundError = vi.fn();
  core.rpc = mockRpc({
    timeline: { events: vi.fn().mockResolvedValue([]) },
    messages: { sendRawEvent: vi.fn().mockResolvedValue('$act-1') },
    members: {
      permissions: vi.fn().mockResolvedValue({ own_power_level: 50 }),
      member: vi.fn().mockResolvedValue({ user_id: '@music:example.org', membership: 'join' }),
    },
  });

  const session = new MusicSession({
    core: core as unknown as MusicSessionDeps['core'],
    callSession: { active: true, roomId: '!voice:example.org' },
    onBackgroundError,
  });
  session.trackRoom('!voice:example.org');

  session.drawerOpen = true;
  await session.search('never answers');
  expect(session.searching).toBe(true);

  vi.advanceTimersByTime(MUSIC_REQUEST_TIMEOUT_MS);
  expect(session.searching).toBe(false);
  expect(session.actionError).toBe('search_timeout');
  expect(onBackgroundError).not.toHaveBeenCalled();

  session.dismissError();
  expect(session.actionError).toBeNull();

  session.drawerOpen = false;
  await session.enqueueVideo('slow123', 'Slow Track');
  vi.advanceTimersByTime(MUSIC_REQUEST_TIMEOUT_MS);
  expect(session.pendingEnqueue).toBe(false);
  expect(session.actionError).toBe('enqueue_timeout');
  expect(onBackgroundError).toHaveBeenCalledWith('enqueue_timeout');
  session.dispose();
});

test('guards pause/seek while loading and deduplicates in-flight skip requests', async () => {
  const sendRawEvent = vi.fn().mockResolvedValue('$act-1');
  core.rpc = mockRpc({
    timeline: { events: vi.fn().mockResolvedValue([]) },
    messages: { sendRawEvent },
    members: { permissions: vi.fn().mockResolvedValue({ own_power_level: 50 }) },
  });

  const session = new MusicSession({
    core: core as unknown as MusicSessionDeps['core'],
    callSession: { active: true, roomId: '!voice:example.org' },
  });
  session.trackRoom('!voice:example.org');

  emitState({ status: 'loading', current: makeTrack('abc123') }, '$load-1');
  expect(await session.pause()).toBe(false);
  expect(await session.play()).toBe(false);
  expect(await session.seek(10_000)).toBe(false);
  expect(sendRawEvent).not.toHaveBeenCalled();

  // Skip remains enabled during loading, but double-click is locked
  expect(await session.skip()).toBe(true);
  expect(session.isTransportPending('skip')).toBe(true);
  expect(await session.skip()).toBe(false);
  expect(sendRawEvent).toHaveBeenCalledTimes(1);

  vi.advanceTimersByTime(TRANSPORT_LOCK_MS);
  expect(session.isTransportPending('skip')).toBe(false);

  // Stop always works and clears pending enqueue
  await session.enqueue('https://youtu.be/next123');
  expect(session.pendingEnqueue).toBe(true);
  expect(await session.stop()).toBe(true);
  expect(session.pendingEnqueue).toBe(false);
  session.dispose();
});

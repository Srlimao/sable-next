// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { CoreEvent } from '#src/generated/protocol';
import { core, mockRpc } from '#lib/core/__mocks__/context.js';
import { participantVolume } from '#lib/features/call/participant-volumes.svelte.js';

import {
  MUSIC_ACTION_EVENT_TYPE,
  MUSIC_SEARCH_EVENT_TYPE,
  MUSIC_STATE_EVENT_TYPE,
} from './music-protocol.js';
import { MusicSession, type MusicSessionDeps } from './music-session.svelte.js';

const defaultRpc = core.rpc;
let listeners: Array<(event: CoreEvent) => void> = [];

beforeEach(() => {
  listeners = [];
  core.session = { account_id: 'a', user_id: '@alice:example.org', device_id: 'DEV' };
  core.subscribeEvents = vi.fn((listener: (event: CoreEvent) => void) => {
    listeners.push(listener);
    return () => {
      listeners = listeners.filter((entry) => entry !== listener);
    };
  });
});

afterEach(() => {
  core.rpc = defaultRpc;
  localStorage.clear();
  vi.restoreAllMocks();
});

test('hydrates state, receives live updates, correlates search, and sends actions', async () => {
  const sendRawEvent = vi.fn().mockResolvedValue('$act-1');
  const eventsMock = vi.fn().mockResolvedValue([
    {
      event_id: '$state-1',
      origin_server_ts: Date.now(),
      content: {
        v: 1,
        botUserId: '@music:example.org',
        sessionId: 'sess-1',
        voiceRoomId: '!voice:example.org',
        hostUserId: '@alice:example.org',
        locked: false,
        status: 'playing',
        loopMode: 'off',
        shuffled: false,
        positionMs: 5000,
        sentAtMs: Date.now(),
        current: {
          id: 't1',
          videoId: 'dQw4w9WgXcQ',
          title: 'Initial Track',
          author: 'Artist',
          durationMs: 120_000,
          thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
          webpageUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          isLive: false,
          addedBy: '@alice:example.org',
        },
        queue: [],
      },
    },
  ]);

  core.rpc = mockRpc({
    timeline: { events: eventsMock },
    messages: { sendRawEvent },
    members: {
      permissions: vi.fn().mockResolvedValue({ own_power_level: 50 }),
    },
  });

  const session = new MusicSession({
    core: core as unknown as MusicSessionDeps['core'],
    callSession: { active: true, roomId: '!voice:example.org' },
  });

  session.trackRoom('!voice:example.org');
  await vi.waitFor(() => {
    expect(session.active).toBe(true);
  });
  expect(session.state.current?.title).toBe('Initial Track');
  expect(session.botUserId).toBe('@music:example.org');

  session.setLocalVolume(1.5);
  expect(participantVolume('@music:example.org')).toBe(1.5);

  await session.search('lofi');
  const firstCall = sendRawEvent.mock.calls[0]?.[0] as {
    room_id: string;
    event_type: string;
    content: { v: number; action: string; query: string; requestId?: string };
  };
  expect(firstCall.room_id).toBe('!voice:example.org');
  expect(firstCall.event_type).toBe(MUSIC_ACTION_EVENT_TYPE);
  expect(firstCall.content).toMatchObject({ v: 1, action: 'search', query: 'lofi' });
  const sentPayload = firstCall.content;

  for (const listener of listeners) {
    listener({
      type: 'widget_room_event',
      event: {
        room_id: '!voice:example.org',
        type: MUSIC_SEARCH_EVENT_TYPE,
        content: {
          v: 1,
          requestId: sentPayload.requestId,
          requestedBy: '@alice:example.org',
          query: 'lofi',
          results: [
            {
              videoId: 'jfKfPfyJRdk',
              title: 'Lofi Radio',
              author: 'Lofi Girl',
              durationMs: null,
              thumbnailUrl: 'https://i.ytimg.com/vi/jfKfPfyJRdk/mqdefault.jpg',
              webpageUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
              isLive: true,
            },
          ],
        },
      },
    });
  }
  expect(session.searching).toBe(false);
  expect(session.searchResults[0]?.title).toBe('Lofi Radio');

  for (const listener of listeners) {
    listener({
      type: 'widget_room_event',
      event: {
        room_id: '!voice:example.org',
        event_id: '$state-2',
        origin_server_ts: Date.now(),
        type: MUSIC_STATE_EVENT_TYPE,
        content: {
          v: 1,
          botUserId: '@music:example.org',
          sessionId: 'sess-1',
          voiceRoomId: '!voice:example.org',
          hostUserId: '@alice:example.org',
          locked: true,
          status: 'paused',
          loopMode: 'track',
          shuffled: false,
          positionMs: 12_000,
          sentAtMs: Date.now(),
          current: {
            id: 't1',
            videoId: 'dQw4w9WgXcQ',
            title: 'Updated Track',
            author: 'Artist',
            durationMs: 120_000,
            thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
            webpageUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            isLive: false,
            addedBy: '@alice:example.org',
          },
          queue: [],
        },
      },
    });
  }
  expect(session.state.current?.title).toBe('Updated Track');
  expect(session.state.locked).toBe(true);
  expect(session.state.loopMode).toBe('track');

  session.dispose();
  expect(session.active).toBe(false);
});

test('auto-invites music bot when absent and waits for idle state before enqueueing', async () => {
  const sendRawEvent = vi.fn().mockResolvedValue('$act-1');
  const memberMock = vi.fn().mockResolvedValue(null);
  const inviteMock = vi.fn().mockImplementation(() => {
    queueMicrotask(() => {
      for (const listener of listeners) {
        listener({
          type: 'widget_room_event',
          event: {
            room_id: '!voice:example.org',
            event_id: '$idle-1',
            origin_server_ts: Date.now(),
            type: MUSIC_STATE_EVENT_TYPE,
            content: {
              v: 1,
              botUserId: '@music:example.org',
              sessionId: 'idle',
              voiceRoomId: '!voice:example.org',
              hostUserId: null,
              locked: false,
              status: 'idle',
              loopMode: 'off',
              shuffled: false,
              positionMs: 0,
              sentAtMs: Date.now(),
              current: null,
              queue: [],
            },
          },
        });
      }
    });
    return Promise.resolve({ user_id: '@music:example.org', invited: true });
  });

  core.rpc = mockRpc({
    timeline: { events: vi.fn().mockResolvedValue([]) },
    messages: { sendRawEvent },
    members: {
      permissions: vi.fn().mockResolvedValue({ own_power_level: 0 }),
      member: memberMock,
    },
    rooms: { invite: inviteMock },
  });

  const session = new MusicSession({
    core: core as unknown as MusicSessionDeps['core'],
    callSession: { active: true, roomId: '!voice:example.org' },
  });
  session.trackRoom('!voice:example.org');

  const ok = await session.enqueue('https://youtu.be/dQw4w9WgXcQ');
  expect(ok).toBe(true);
  expect(inviteMock).toHaveBeenCalledWith({
    room_id: '!voice:example.org',
    user_id: '@music:example.org',
  });
  expect(sendRawEvent).toHaveBeenCalledWith({
    room_id: '!voice:example.org',
    event_type: MUSIC_ACTION_EVENT_TYPE,
    content: { v: 1, action: 'enqueue', query: 'https://youtu.be/dQw4w9WgXcQ' },
  });
});

test('skips invite when music bot is already joined in the room', async () => {
  const sendRawEvent = vi.fn().mockResolvedValue('$act-2');
  const inviteMock = vi.fn();

  core.rpc = mockRpc({
    timeline: { events: vi.fn().mockResolvedValue([]) },
    messages: { sendRawEvent },
    members: {
      permissions: vi.fn().mockResolvedValue({ own_power_level: 0 }),
      member: vi.fn().mockResolvedValue({
        user_id: '@music:example.org',
        membership: 'join',
      }),
    },
    rooms: { invite: inviteMock },
  });

  const session = new MusicSession({
    core: core as unknown as MusicSessionDeps['core'],
    callSession: { active: true, roomId: '!voice:example.org' },
  });
  session.trackRoom('!voice:example.org');

  const ok = await session.enqueue('https://youtu.be/dQw4w9WgXcQ');
  expect(ok).toBe(true);
  expect(inviteMock).not.toHaveBeenCalled();
  expect(sendRawEvent).toHaveBeenCalledTimes(1);
});

test('ignores stale hydration or out-of-order state events and sends clear/auto_dj actions', async () => {
  const sendRawEvent = vi.fn().mockResolvedValue('$act-3');
  let resolveTimeline!: (events: unknown[]) => void;
  const timelinePromise = new Promise<unknown[]>((resolve) => {
    resolveTimeline = resolve;
  });

  core.rpc = mockRpc({
    timeline: { events: vi.fn().mockReturnValue(timelinePromise) },
    messages: { sendRawEvent },
    members: { permissions: vi.fn().mockResolvedValue({ own_power_level: 0 }) },
  });

  const session = new MusicSession({
    core: core as unknown as MusicSessionDeps['core'],
    callSession: { active: true, roomId: '!voice:example.org' },
  });
  session.trackRoom('!voice:example.org');

  // Newer live event arrives before hydration resolves
  const now = Date.now();
  for (const listener of listeners) {
    listener({
      type: 'widget_room_event',
      event: {
        room_id: '!voice:example.org',
        event_id: '$live-newer',
        origin_server_ts: now,
        type: MUSIC_STATE_EVENT_TYPE,
        content: {
          v: 1,
          botUserId: '@music:example.org',
          sessionId: 'sess-1',
          voiceRoomId: '!voice:example.org',
          hostUserId: '@alice:example.org',
          locked: false,
          status: 'playing',
          loopMode: 'off',
          shuffled: false,
          autoDj: true,
          positionMs: 5000,
          sentAtMs: now,
          current: {
            id: 't2',
            videoId: 'vid-2',
            title: 'Newer Live Song',
            author: 'Artist',
            durationMs: 120_000,
            thumbnailUrl: 'https://i.ytimg.com/vi/vid-2/mqdefault.jpg',
            webpageUrl: 'https://www.youtube.com/watch?v=vid-2',
            isLive: false,
            addedBy: '@alice:example.org',
          },
          queue: [],
        },
      },
    } as never);
  }

  // Older hydrated state resolves afterwards and must NOT overwrite newer live state
  resolveTimeline([
    {
      room_id: '!voice:example.org',
      event_id: '$hydrated-older',
      origin_server_ts: now - 10_000,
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
        autoDj: false,
        positionMs: 0,
        sentAtMs: now - 10_000,
        current: null,
        queue: [],
      },
    },
  ]);

  await Promise.resolve();
  await Promise.resolve();

  expect(session.state.lastEventId).toBe('$live-newer');
  expect(session.state.current?.title).toBe('Newer Live Song');
  expect(session.state.autoDj).toBe(true);

  await session.clearQueue();
  expect(sendRawEvent).toHaveBeenCalledWith({
    room_id: '!voice:example.org',
    event_type: MUSIC_ACTION_EVENT_TYPE,
    content: { v: 1, action: 'clear' },
  });

  await session.toggleAutoDj();
  expect(sendRawEvent).toHaveBeenCalledWith({
    room_id: '!voice:example.org',
    event_type: MUSIC_ACTION_EVENT_TYPE,
    content: { v: 1, action: 'auto_dj', autoDj: false },
  });
});

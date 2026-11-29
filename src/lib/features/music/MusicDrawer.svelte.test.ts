// @vitest-environment happy-dom

import { screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';

import { core, mockRpc } from '#lib/core/__mocks__/context.js';
import { renderWithTooltips } from '#lib/test-support/render-with-tooltips.js';

import MusicDrawer from './MusicDrawer.svelte';
import { MUSIC_SEARCH_EVENT_TYPE, MUSIC_STATE_EVENT_TYPE } from './music-protocol.js';
import { MusicSession, type MusicSessionDeps } from './music-session.svelte.js';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

test('renders drawer with now playing, search, queue, and DJ Lock state', async () => {
  const user = userEvent.setup();
  const sendRawEvent = vi.fn().mockResolvedValue('$evt');
  core.session = { account_id: 'a', user_id: '@alice:example.org', device_id: 'DEV' };
  core.rpc = mockRpc({ messages: { sendRawEvent } });

  const music = new MusicSession({
    core: core as unknown as MusicSessionDeps['core'],
    callSession: { active: true, roomId: '!voice:example.org' },
    isModerator: () => false,
  });
  music.drawerOpen = true;
  music.state = {
    botUserId: '@music:example.org',
    sessionId: 'sess-1',
    voiceRoomId: '!voice:example.org',
    hostUserId: '@alice:example.org',
    locked: false,
    status: 'playing',
    loopMode: 'off',
    shuffled: false,
    autoDj: false,
    positionMs: 10_000,
    sentAtMs: Date.now(),
    current: {
      id: 't1',
      videoId: 'dQw4w9WgXcQ',
      title: 'Current Song',
      author: 'Artist One',
      durationMs: 200_000,
      thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
      webpageUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      isLive: false,
      addedBy: '@alice:example.org',
    },
    queue: [
      {
        id: 't2',
        videoId: 'jfKfPfyJRdk',
        title: 'Queued Song',
        author: 'Artist Two',
        durationMs: 150_000,
        thumbnailUrl: 'https://i.ytimg.com/vi/jfKfPfyJRdk/mqdefault.jpg',
        webpageUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
        isLive: false,
        addedBy: '@bob:example.org',
      },
    ],
    originServerTs: Date.now(),
    lastEventId: '$s1',
  };

  renderWithTooltips(MusicDrawer as never, { music, roomName: 'Lounge' });

  expect(screen.getByText('Music Player')).toBeInTheDocument();
  expect(screen.getByText('Lounge')).toBeInTheDocument();
  expect(screen.getByText('Current Song')).toBeInTheDocument();
  expect(screen.getByText('Queued Song')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Enable DJ Lock' }));
  const lockCall = sendRawEvent.mock.calls[0]?.[0] as { content: Record<string, unknown> };
  expect(lockCall.content).toMatchObject({ action: 'lock', locked: true });

  await user.click(screen.getByRole('button', { name: 'Remove from queue' }));
  const removeCall = sendRawEvent.mock.calls[1]?.[0] as { content: Record<string, unknown> };
  expect(removeCall.content).toMatchObject({ action: 'remove', itemId: 't2' });
});

test('shows per-row Queue spinner, empty search state, and dismissible inline error', async () => {
  const user = userEvent.setup();
  let resolveSend!: (id: string) => void;
  const sendRawEvent = vi.fn(
    (_params: { room_id: string; event_type: string; content: Record<string, unknown> }) =>
      new Promise<string>((resolve) => {
        resolveSend = resolve;
      })
  );
  core.session = { account_id: 'a', user_id: '@alice:example.org', device_id: 'DEV' };
  const listeners: Array<(event: never) => void> = [];
  core.subscribeEvents = vi.fn((fn: (event: never) => void) => {
    listeners.push(fn);
    return () => {};
  });
  core.rpc = mockRpc({
    timeline: { events: vi.fn().mockResolvedValue([]) },
    messages: { sendRawEvent },
    members: {
      permissions: vi.fn().mockResolvedValue({ own_power_level: 50 }),
      member: vi.fn().mockResolvedValue({ user_id: '@music:example.org', membership: 'join' }),
    },
  });

  const music = new MusicSession({
    core: core as unknown as MusicSessionDeps['core'],
    callSession: { active: true, roomId: '!voice:example.org' },
    isModerator: () => true,
  });
  music.trackRoom('!voice:example.org');
  music.drawerOpen = true;
  music.state = {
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
    sentAtMs: Date.now(),
    current: null,
    queue: [],
    originServerTs: Date.now(),
    lastEventId: '$idle-1',
  };
  music.searchResults = [
    {
      videoId: 'vid-abc',
      title: 'Result Song',
      author: 'Artist',
      durationMs: 120_000,
      thumbnailUrl: 'https://i.ytimg.com/vi/vid-abc/mqdefault.jpg',
      webpageUrl: 'https://www.youtube.com/watch?v=vid-abc',
      isLive: false,
    },
  ];

  renderWithTooltips(MusicDrawer as never, { music, roomName: 'Lounge' });

  const queueBtn = screen.getByRole('button', { name: 'Queue' });
  await user.click(queueBtn);
  expect(screen.getByRole('button', { name: 'Adding...' })).toBeDisabled();
  expect(screen.getByText('Starting music...')).toBeInTheDocument();

  resolveSend('$evt-1');
  await vi.waitFor(() => {
    expect(sendRawEvent).toHaveBeenCalledTimes(1);
  });

  // Trigger failure banner and dismiss it
  sendRawEvent.mockRejectedValueOnce(new Error('network error'));
  await music.enqueue('https://youtu.be/bad');
  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent('Could not send music command. Please try again.');
  await user.click(within(alert).getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();

  // Transitions to Queued when bot confirms track via widget_room_event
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
          locked: false,
          status: 'playing',
          loopMode: 'off',
          shuffled: false,
          positionMs: 0,
          sentAtMs: Date.now(),
          current: {
            id: 't1',
            videoId: 'vid-abc',
            title: 'Result Song',
            author: 'Artist',
            durationMs: 120_000,
            thumbnailUrl: 'https://i.ytimg.com/vi/vid-abc/mqdefault.jpg',
            webpageUrl: 'https://www.youtube.com/watch?v=vid-abc',
            isLive: false,
            addedBy: '@alice:example.org',
          },
          queue: [],
        },
      },
    } as never);
  }
  await vi.waitFor(() => {
    expect(screen.getByRole('button', { name: 'Queued' })).toBeInTheDocument();
  });

  sendRawEvent.mockResolvedValue('$evt-2');
  await music.search('xyznonexistent');
  const lastCall = sendRawEvent.mock.calls.at(-1)?.[0];
  const reqId = typeof lastCall?.content.requestId === 'string' ? lastCall.content.requestId : '';
  for (const listener of listeners) {
    listener({
      type: 'widget_room_event',
      event: {
        room_id: '!voice:example.org',
        type: MUSIC_SEARCH_EVENT_TYPE,
        content: {
          v: 1,
          requestId: reqId,
          requestedBy: '@alice:example.org',
          query: 'xyznonexistent',
          results: [],
        },
      },
    } as never);
  }
  await vi.waitFor(() => {
    expect(screen.getByText('No results found.')).toBeInTheDocument();
  });
});

test('renders Clear queue and Auto-DJ controls and dispatches actions', async () => {
  const user = userEvent.setup();
  const sendRawEvent = vi.fn().mockResolvedValue('$evt-clear');
  const core = {
    session: { user_id: '@alice:example.org' },
    rpc: {
      messages: { sendRawEvent },
      timeline: { events: vi.fn().mockResolvedValue([]) },
      members: { permissions: vi.fn().mockResolvedValue({ own_power_level: 50 }) },
    },
    subscribeEvents: vi.fn().mockReturnValue(() => {}),
  };

  const music = new MusicSession({
    core: core as never,
    callSession: { active: true, roomId: '!voice:example.org' },
  });
  music.drawerOpen = true;
  music.state = {
    botUserId: '@music:example.org',
    sessionId: 'sess-1',
    voiceRoomId: '!voice:example.org',
    hostUserId: '@alice:example.org',
    locked: false,
    status: 'playing',
    loopMode: 'off',
    shuffled: false,
    autoDj: false,
    positionMs: 1000,
    sentAtMs: Date.now(),
    current: {
      id: 't1',
      videoId: 'vid-1',
      title: 'Playing Song',
      author: 'Artist',
      durationMs: 120_000,
      thumbnailUrl: 'https://i.ytimg.com/vi/vid-1/mqdefault.jpg',
      webpageUrl: 'https://www.youtube.com/watch?v=vid-1',
      isLive: false,
      addedBy: '@alice:example.org',
    },
    queue: [
      {
        id: 't2',
        videoId: 'vid-2',
        title: 'Queued Song',
        author: 'Artist 2',
        durationMs: 180_000,
        thumbnailUrl: 'https://i.ytimg.com/vi/vid-2/mqdefault.jpg',
        webpageUrl: 'https://www.youtube.com/watch?v=vid-2',
        isLive: false,
        addedBy: '@alice:example.org',
      },
    ],
    originServerTs: Date.now(),
    lastEventId: '$state-1',
  };

  renderWithTooltips(MusicDrawer as never, { music, roomName: 'Lounge' });

  await user.click(screen.getByRole('button', { name: 'Clear' }));
  expect(sendRawEvent).toHaveBeenCalledWith({
    room_id: '!voice:example.org',
    event_type: 'moe.sable.music.action',
    content: { v: 1, action: 'clear' },
  });

  await user.click(screen.getByRole('button', { name: 'Enable Auto-DJ' }));
  expect(sendRawEvent).toHaveBeenCalledWith({
    room_id: '!voice:example.org',
    event_type: 'moe.sable.music.action',
    content: { v: 1, action: 'auto_dj', autoDj: true },
  });
});

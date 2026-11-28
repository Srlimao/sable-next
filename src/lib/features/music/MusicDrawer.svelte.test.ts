// @vitest-environment happy-dom

import { screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';

import { core, mockRpc } from '#lib/core/__mocks__/context.js';
import { renderWithTooltips } from '#lib/test-support/render-with-tooltips.js';

import MusicDrawer from './MusicDrawer.svelte';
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

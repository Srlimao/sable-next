// @vitest-environment happy-dom

import { screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';

import { core, mockRpc } from '#lib/core/__mocks__/context.js';
import { renderWithTooltips } from '#lib/test-support/render-with-tooltips.js';

import ActiveMusicBar from './ActiveMusicBar.svelte';
import { MusicSession, type MusicSessionDeps } from './music-session.svelte.js';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

function createSession(overrides?: { locked?: boolean; userId?: string }) {
  const sendRawEvent = vi.fn().mockResolvedValue('$evt');
  core.session = {
    account_id: 'a',
    user_id: overrides?.userId ?? '@alice:example.org',
    device_id: 'DEV',
  };
  core.rpc = mockRpc({ messages: { sendRawEvent } });
  const music = new MusicSession({
    core: core as unknown as MusicSessionDeps['core'],
    callSession: { active: true, roomId: '!voice:example.org' },
    isModerator: () => false,
  });
  music.state = {
    botUserId: '@music:example.org',
    sessionId: 'sess-1',
    voiceRoomId: '!voice:example.org',
    hostUserId: '@alice:example.org',
    locked: overrides?.locked ?? false,
    status: 'playing',
    loopMode: 'off',
    shuffled: false,
    autoDj: false,
    positionMs: 30_000,
    sentAtMs: Date.now(),
    current: {
      id: 't1',
      videoId: 'dQw4w9WgXcQ',
      title: 'Test Track Title',
      author: 'Test Artist',
      durationMs: 180_000,
      thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
      webpageUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      isLive: false,
      addedBy: '@alice:example.org',
    },
    queue: [],
    originServerTs: Date.now(),
    lastEventId: '$s1',
  };
  return { music, sendRawEvent };
}

function sentActions(mockFn: ReturnType<typeof vi.fn>): Array<Record<string, unknown>> {
  return mockFn.mock.calls.map(
    (call) => (call[0] as { content: Record<string, unknown> }).content
  );
}

test('renders active track and dispatches pause, skip, and drawer toggle', async () => {
  const user = userEvent.setup();
  const { music, sendRawEvent } = createSession();

  renderWithTooltips(ActiveMusicBar as never, { music });

  expect(screen.getByText('Test Track Title')).toBeInTheDocument();
  expect(screen.getByText('Test Artist')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Pause' }));
  expect(sentActions(sendRawEvent)[0]).toMatchObject({ action: 'pause' });

  await user.click(screen.getByRole('button', { name: 'Skip' }));
  expect(sentActions(sendRawEvent)[1]).toMatchObject({ action: 'skip' });

  await user.click(screen.getByRole('button', { name: 'Stop & leave' }));
  expect(sentActions(sendRawEvent)[2]).toMatchObject({ action: 'stop' });

  const firstOpen = screen.getAllByRole('button', { name: 'Open music queue' }).at(0);
  if (!firstOpen) throw new Error('Expected open drawer button');
  await user.click(firstOpen);
  expect(music.drawerOpen).toBe(true);
});

test('renders idle bar when nothing is playing and toggles drawer on click', async () => {
  const user = userEvent.setup();
  const { music } = createSession();
  music.state = { ...music.state, status: 'idle', current: null };

  renderWithTooltips(ActiveMusicBar as never, { music });

  const idleButton = screen.getByRole('button', { name: 'Open music queue' });
  expect(idleButton).toHaveTextContent('Music Player');
  expect(idleButton).toHaveTextContent('Add a song...');

  await user.click(idleButton);
  expect(music.drawerOpen).toBe(true);
});

test('disables transport buttons when DJ Lock is active for non-host users', () => {
  const { music } = createSession({ locked: true, userId: '@bob:example.org' });
  renderWithTooltips(ActiveMusicBar as never, { music });

  expect(screen.getByRole('button', { name: 'Pause' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Skip' })).toBeDisabled();
});

test('shows pending starting state before track arrives and disables Pause while loading', async () => {
  const user = userEvent.setup();
  const { music, sendRawEvent } = createSession();
  music.state = { ...music.state, status: 'idle', current: null };

  core.rpc = mockRpc({
    messages: { sendRawEvent },
    members: { member: vi.fn().mockResolvedValue({ user_id: '@music:example.org', membership: 'join' }) },
  });
  await music.enqueueVideo('vid1', 'Pending Track Name');

  renderWithTooltips(ActiveMusicBar as never, { music });
  expect(screen.getByText('Starting music...')).toBeInTheDocument();
  expect(screen.getByText('Pending Track Name')).toBeInTheDocument();

  music.state = {
    ...music.state,
    status: 'loading',
    current: {
      id: 't2',
      videoId: 'vid1',
      title: 'Loading Song',
      author: 'Artist',
      durationMs: 90_000,
      thumbnailUrl: 'https://i.ytimg.com/vi/vid1/mqdefault.jpg',
      webpageUrl: 'https://www.youtube.com/watch?v=vid1',
      isLive: false,
      addedBy: '@alice:example.org',
    },
  };

  await vi.waitFor(() => {
    expect(screen.getByText('Loading audio...')).toBeInTheDocument();
  });
  expect(screen.getByRole('button', { name: 'Loading audio...' })).toBeDisabled();
  const skipBtn = screen.getByRole('button', { name: 'Skip' });
  expect(skipBtn).toBeEnabled();
  await user.click(skipBtn);
  expect(sentActions(sendRawEvent).at(-1)).toMatchObject({ action: 'skip' });
});

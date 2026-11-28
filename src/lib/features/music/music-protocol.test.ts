import { expect, test } from 'vitest';

import {
  canControlMusic,
  canToggleMusicLock,
  expectedPositionMs,
  formatTrackDuration,
  parseMusicSearchResultsEvent,
  parseMusicStateEvent,
} from './music-protocol.js';

test('parseMusicStateEvent parses a valid snapshot and rejects malformed ones', () => {
  expect(parseMusicStateEvent(null)).toBeNull();
  expect(parseMusicStateEvent({ event_id: '$1', origin_server_ts: 1, content: { v: 2 } })).toBeNull();

  const parsed = parseMusicStateEvent({
    event_id: '$music-1',
    origin_server_ts: 1_700_000_000_000,
    content: {
      v: 1,
      botUserId: '@music:example.org',
      sessionId: 'sess-1',
      voiceRoomId: '!voice:example.org',
      hostUserId: '@alice:example.org',
      locked: false,
      status: 'playing',
      loopMode: 'queue',
      shuffled: true,
      positionMs: 15_000,
      sentAtMs: 1_700_000_000_000,
      current: {
        id: 't1',
        videoId: 'dQw4w9WgXcQ',
        title: 'Never Gonna Give You Up',
        author: 'Rick Astley',
        durationMs: 212_000,
        thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
        webpageUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        isLive: false,
        addedBy: '@alice:example.org',
      },
      queue: [],
    },
  });

  expect(parsed).not.toBeNull();
  expect(parsed?.current?.title).toBe('Never Gonna Give You Up');
  expect(parsed?.loopMode).toBe('queue');
  expect(parsed?.shuffled).toBe(true);
});

test('parseMusicSearchResultsEvent filters invalid entries', () => {
  const parsed = parseMusicSearchResultsEvent({
    content: {
      v: 1,
      requestId: 'req-1',
      requestedBy: '@alice:example.org',
      query: 'lofi',
      results: [
        {
          videoId: 'jfKfPfyJRdk',
          title: 'lofi hip hop radio',
          author: 'Lofi Girl',
          durationMs: null,
          thumbnailUrl: 'https://i.ytimg.com/vi/jfKfPfyJRdk/mqdefault.jpg',
          webpageUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
          isLive: true,
        },
        { bad: true },
      ],
    },
  });

  expect(parsed?.requestId).toBe('req-1');
  expect(parsed?.results).toHaveLength(1);
  expect(parsed?.results[0]?.isLive).toBe(true);
});

test('expectedPositionMs advances while playing and clamps to duration', () => {
  const playing = {
    status: 'playing' as const,
    positionMs: 10_000,
    sentAtMs: 100_000,
    current: {
      id: '1',
      videoId: 'abc',
      title: 'Track',
      author: null,
      durationMs: 25_000,
      thumbnailUrl: 'https://i.ytimg.com/vi/abc/mqdefault.jpg',
      webpageUrl: 'https://www.youtube.com/watch?v=abc',
      isLive: false,
      addedBy: '@a:x',
    },
  };
  expect(expectedPositionMs(playing, 105_000)).toBe(15_000);
  expect(expectedPositionMs(playing, 200_000)).toBe(25_000);
  expect(expectedPositionMs({ ...playing, status: 'paused' }, 200_000)).toBe(10_000);
});

test('DJ Lock permissions match host and moderator rules', () => {
  expect(canControlMusic({ locked: false, hostUserId: '@host:x' }, '@bob:x', false)).toBe(true);
  expect(canControlMusic({ locked: true, hostUserId: '@host:x' }, '@bob:x', false)).toBe(false);
  expect(canControlMusic({ locked: true, hostUserId: '@host:x' }, '@host:x', false)).toBe(true);
  expect(canControlMusic({ locked: true, hostUserId: '@host:x' }, '@mod:x', true)).toBe(true);

  expect(canToggleMusicLock({ hostUserId: '@host:x' }, '@bob:x', false)).toBe(false);
  expect(canToggleMusicLock({ hostUserId: '@host:x' }, '@host:x', false)).toBe(true);
  expect(canToggleMusicLock({ hostUserId: '@host:x' }, '@mod:x', true)).toBe(true);
});

test('formatTrackDuration formats mm:ss and hh:mm:ss', () => {
  expect(formatTrackDuration(null)).toBe('--:--');
  expect(formatTrackDuration(65_000)).toBe('1:05');
  expect(formatTrackDuration(3_723_000)).toBe('1:02:03');
});

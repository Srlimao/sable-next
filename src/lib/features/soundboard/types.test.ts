import { describe, expect, it } from 'vitest';
import {
  decodeSoundboardPacket,
  encodeSoundboardPacket,
  isValidMxcUrl,
  MAX_SOUND_DURATION_MS,
  MAX_SOUND_NAME_LENGTH,
  parseSoundStateEvent,
  serializeSoundContent,
  SOUNDBOARD_EVENT_TYPE,
  suggestedSoundName,
} from './types';

describe('soundboard types & codec', () => {
  it('validates mxc:// URLs strictly', () => {
    expect(isValidMxcUrl('mxc://example.org/abc123')).toBe(true);
    expect(isValidMxcUrl('https://example.org/sound.mp3')).toBe(false);
    expect(isValidMxcUrl('mxc://example.org/')).toBe(false);
    expect(isValidMxcUrl('mxc://example.org/with space')).toBe(false);
    expect(isValidMxcUrl(null)).toBe(false);
  });

  it('parses valid sound state events and clamps fields', () => {
    const sound = parseSoundStateEvent('!space:example.org', {
      type: SOUNDBOARD_EVENT_TYPE,
      state_key: 'sound-1',
      sender: '@alice:example.org',
      origin_server_ts: 1_700_000_000_000,
      content: {
        v: 1,
        name: '  ' + 'A'.repeat(50) + '  ',
        url: 'mxc://example.org/clip1',
        emoji: '📣',
        volume: 5,
        duration_ms: 15_000,
        trim_start_ms: 1_000,
        trim_end_ms: 15_000,
        mime: 'audio/wav',
        size: 1024,
      },
    });

    expect(sound).not.toBeNull();
    expect(sound?.id).toBe('sound-1');
    expect(sound?.spaceId).toBe('!space:example.org');
    expect(sound?.name).toHaveLength(MAX_SOUND_NAME_LENGTH);
    expect(sound?.volume).toBe(2);
    expect(sound?.trimStartMs).toBe(1_000);
    expect(sound?.trimEndMs).toBe(1_000 + MAX_SOUND_DURATION_MS);
    expect(sound?.emoji).toBe('📣');
  });

  it('returns null for deleted/empty/invalid state events', () => {
    expect(
      parseSoundStateEvent('!s:e', { type: SOUNDBOARD_EVENT_TYPE, state_key: 'a', content: {} })
    ).toBeNull();
    expect(
      parseSoundStateEvent('!s:e', {
        type: SOUNDBOARD_EVENT_TYPE,
        state_key: 'a',
        content: { name: 'Bad', url: 'https://evil.test/x.mp3' },
      })
    ).toBeNull();
    expect(
      parseSoundStateEvent('!s:e', {
        type: 'm.room.name',
        state_key: '',
        content: { name: 'X', url: 'mxc://e/1' },
      })
    ).toBeNull();
  });

  it('serializes sound content and rejects invalid URLs or empty names', () => {
    const content = serializeSoundContent({
      name: 'Airhorn',
      url: 'mxc://example.org/horn',
      emoji: '📯',
      volume: 1.5,
      durationMs: 2500,
      trimStartMs: 0,
      trimEndMs: 2500,
      mime: 'audio/mpeg',
      size: 4096,
    });
    expect(content).toMatchObject({
      v: 1,
      name: 'Airhorn',
      url: 'mxc://example.org/horn',
      volume: 1.5,
      duration_ms: 2500,
      trim_start_ms: 0,
      trim_end_ms: 2500,
    });

    expect(() =>
      serializeSoundContent({
        name: 'Bad',
        url: 'http://example.org/a.wav',
        emoji: null,
        volume: 1,
        durationMs: 1000,
        trimStartMs: 0,
        trimEndMs: 1000,
        mime: 'audio/wav',
        size: 10,
      })
    ).toThrow();
  });

  it('round-trips LiveKit play & catalog_updated packets and rejects invalid URLs', () => {
    const playBytes = encodeSoundboardPacket({
      v: 1,
      type: 'play',
      playId: 'p1',
      soundId: 's1',
      spaceId: '!space:example.org',
      name: 'Boom',
      emoji: '💥',
      url: 'mxc://example.org/boom',
      volume: 9,
      trimStartMs: 500,
      trimEndMs: 25_000,
    });
    const decodedPlay = decodeSoundboardPacket(playBytes);
    expect(decodedPlay).toEqual({
      v: 1,
      type: 'play',
      playId: 'p1',
      soundId: 's1',
      spaceId: '!space:example.org',
      name: 'Boom',
      emoji: '💥',
      url: 'mxc://example.org/boom',
      volume: 2,
      trimStartMs: 500,
      trimEndMs: 500 + MAX_SOUND_DURATION_MS,
    });

    const catalogBytes = encodeSoundboardPacket({
      v: 1,
      type: 'catalog_updated',
      spaceId: '!space:example.org',
    });
    expect(decodeSoundboardPacket(catalogBytes)).toEqual({
      v: 1,
      type: 'catalog_updated',
      spaceId: '!space:example.org',
    });

    const badUrlBytes = new TextEncoder().encode(
      JSON.stringify({
        v: 1,
        type: 'play',
        playId: 'p1',
        soundId: 's1',
        spaceId: '!s:e',
        name: 'Bad',
        url: 'https://example.org/bad.mp3',
      })
    );
    expect(decodeSoundboardPacket(badUrlBytes)).toBeNull();
    expect(decodeSoundboardPacket(new TextEncoder().encode('not-json'))).toBeNull();
  });

  it('derives clean sound names from filenames', () => {
    expect(suggestedSoundName('vine_boom-effect.mp3')).toBe('vine boom effect');
  });
});

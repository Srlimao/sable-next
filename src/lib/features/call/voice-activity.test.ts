import { afterEach, expect, test, vi } from 'vitest';

import {
  SPEAKING_ATTACK_MS,
  SPEAKING_CLOSE_LEVEL,
  SPEAKING_LEVEL,
  SPEAKING_RELEASE_MS,
  createVoiceActivity,
  voiceGate,
} from './voice-activity';

const loud = SPEAKING_LEVEL * 2;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('lights up once speech lasts past the attack time', () => {
  const gate = voiceGate();
  expect(gate(loud, 0)).toBe(false);
  expect(gate(loud, SPEAKING_ATTACK_MS - 1)).toBe(false);
  expect(gate(loud, SPEAKING_ATTACK_MS)).toBe(true);
});

test('ignores a click shorter than the attack time', () => {
  const gate = voiceGate();
  gate(loud, 0);
  expect(gate(0, 20)).toBe(false);
  expect(gate(loud, SPEAKING_ATTACK_MS + 20)).toBe(false);
});

test('holds through short pauses and clears after the release time', () => {
  const gate = voiceGate();
  gate(loud, 0);
  gate(loud, SPEAKING_ATTACK_MS);
  expect(gate(0, 100)).toBe(true);
  expect(gate(loud, 200)).toBe(true);
  expect(gate(0, 300)).toBe(true);
  expect(gate(0, 300 + SPEAKING_RELEASE_MS - 1)).toBe(true);
  expect(gate(0, 300 + SPEAKING_RELEASE_MS)).toBe(false);
});

test('lights up on quiet echo and holds within the hysteresis band', () => {
  const gate = voiceGate();
  // -42 dBFS RMS ≈ 0.008 -> levelOf = 0.032 (> SPEAKING_LEVEL = 0.016)
  const quietEcho = 0.032;
  expect(gate(quietEcho, 0)).toBe(false);
  expect(gate(quietEcho, SPEAKING_ATTACK_MS)).toBe(true);

  // Between SPEAKING_CLOSE_LEVEL and SPEAKING_LEVEL stays lit indefinitely.
  const mid = (SPEAKING_CLOSE_LEVEL + SPEAKING_LEVEL) / 2;
  expect(gate(mid, 500)).toBe(true);
  expect(gate(mid, 500 + SPEAKING_RELEASE_MS + 100)).toBe(true);

  // Dropping below SPEAKING_CLOSE_LEVEL clears after release time.
  expect(gate(SPEAKING_CLOSE_LEVEL / 2, 1000)).toBe(true);
  expect(gate(SPEAKING_CLOSE_LEVEL / 2, 1000 + SPEAKING_RELEASE_MS)).toBe(false);
});

test('falls back to SFU speaking state when the tab or window is hidden', () => {
  let hidden = false;
  vi.stubGlobal('document', {
    get hidden() {
      return hidden;
    },
  });
  let level = 0;
  const analyser = {
    fftSize: 2048,
    getFloatTimeDomainData: (samples: Float32Array) => {
      samples.fill(level);
    },
    disconnect: vi.fn(),
  };
  const sourceNode = { connect: vi.fn(), disconnect: vi.fn() };
  vi.stubGlobal(
    'AudioContext',
    vi.fn(function () {
      return {
        state: 'running',
        createAnalyser: () => analyser,
        createMediaStreamSource: () => sourceNode,
        suspend: () => Promise.resolve(),
        close: () => Promise.resolve(),
      };
    })
  );
  vi.stubGlobal('MediaStream', vi.fn());
  vi.useFakeTimers();

  const activity = createVoiceActivity(vi.fn());
  try {
    activity.watch('@alice:example.test', { mediaStreamTrack: {} as MediaStreamTrack });
    level = 0.05;
    vi.advanceTimersByTime(200);
    expect(activity.speaking('@alice:example.test')).toBe(true);

    hidden = true;
    expect(activity.speaking('@alice:example.test')).toBeUndefined();
  } finally {
    activity.dispose();
    vi.useRealTimers();
  }
});

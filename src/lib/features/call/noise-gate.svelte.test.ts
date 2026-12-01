// @vitest-environment happy-dom

import { flushSync } from 'svelte';
import { LocalAudioTrack, RoomEvent, Track, type Room } from 'livekit-client';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('./livekit-logging', () => ({ routeLivekitLogs: vi.fn() }));
vi.mock('./call-telemetry', () => ({ isExpectedDeviceError: vi.fn(() => false) }));
vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));

import { preferences } from '#lib/settings/preferences.svelte.js';
import { createLivekitTransport } from './livekit-transport';
import { followNoiseGateSettings } from './noise-gate.svelte';
import { createMicrophoneProcessor } from './voice-filter';
import * as voiceFilter from './voice-filter';

const originalPrefs = {
  microphoneNoiseGate: preferences.microphoneNoiseGate,
  microphoneGateOpenDb: preferences.microphoneGateOpenDb,
  microphoneGateCloseDb: preferences.microphoneGateCloseDb,
  microphoneGateDetectLowHz: preferences.microphoneGateDetectLowHz,
  microphoneGateDetectHighHz: preferences.microphoneGateDetectHighHz,
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.assign(preferences, originalPrefs);
});

test('followNoiseGateSettings applies immediately and re-runs on preference changes until stopped', () => {
  preferences.microphoneNoiseGate = true;
  preferences.microphoneGateOpenDb = -30;
  preferences.microphoneGateDetectLowHz = 120;

  const seen: { enabled: boolean; openDb: number; detectLowHz: number }[] = [];
  const stop = followNoiseGateSettings((settings) => {
    seen.push({
      enabled: settings.enabled,
      openDb: settings.openDb,
      detectLowHz: settings.detectLowHz,
    });
  });

  expect(seen.at(-1)).toEqual({ enabled: true, openDb: -30, detectLowHz: 120 });

  preferences.microphoneGateOpenDb = -24;
  flushSync();
  expect(seen.at(-1)).toEqual({ enabled: true, openDb: -24, detectLowHz: 120 });

  preferences.microphoneGateDetectLowHz = 250;
  flushSync();
  expect(seen.at(-1)).toEqual({ enabled: true, openDb: -24, detectLowHz: 250 });

  stop();
  preferences.microphoneGateOpenDb = -18;
  flushSync();
  expect(seen.at(-1)).toEqual({ enabled: true, openDb: -24, detectLowHz: 250 });
});

test('updates a live noise gate processor AudioWorkletNode when preferences change', async () => {
  preferences.microphoneNoiseGate = true;
  preferences.microphoneGateOpenDb = -30;

  const output = { stop: vi.fn() };
  const source = { connect: vi.fn((target: AudioNode) => target), disconnect: vi.fn() };
  const destination = {
    disconnect: vi.fn(),
    stream: { getAudioTracks: () => [output], getTracks: () => [output] },
  };
  const gain = {
    gain: { value: 1 },
    connect: vi.fn((target: AudioNode) => target),
    disconnect: vi.fn(),
  };
  const context = {
    state: 'running' as AudioContextState,
    createGain: vi.fn(() => gain),
    audioWorklet: { addModule: vi.fn(() => Promise.resolve()) },
    createMediaStreamSource: vi.fn(() => source),
    createMediaStreamDestination: vi.fn(() => destination),
    resume: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => Promise.resolve()),
  };
  vi.stubGlobal(
    'AudioContext',
    vi.fn(function () {
      return context;
    })
  );
  const gatePort = { postMessage: vi.fn(), onmessage: null as unknown };
  const gateNode = {
    port: gatePort,
    connect: vi.fn((target: AudioNode) => target),
    disconnect: vi.fn(),
  };
  vi.stubGlobal(
    'AudioWorkletNode',
    vi.fn(function () {
      return gateNode;
    })
  );
  vi.stubGlobal('MediaStream', vi.fn());

  const processor = createMicrophoneProcessor(false, { noiseGate: true });
  try {
    await processor.init({
      kind: Track.Kind.Audio,
      track: {} as MediaStreamTrack,
      audioContext: {} as AudioContext,
    });
    expect(gatePort.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'config', openDb: -30 })
    );

    preferences.microphoneGateOpenDb = -24;
    flushSync();
    expect(gatePort.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'config', openDb: -24 })
    );
  } finally {
    await processor.destroy();
    expect(gateNode.disconnect).toHaveBeenCalledOnce();
    expect(gatePort.postMessage).toHaveBeenCalledWith({ type: 'meter', enabled: false });
  }
});

test('attaches the noise gate processor mid-call when enabled while live', async () => {
  preferences.microphoneNoiseGate = false;
  vi.spyOn(voiceFilter, 'microphoneProcessing').mockReturnValue({
    filter: false,
    constraints: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const processor = {
    name: 'noise-gate',
    init: vi.fn(() => Promise.resolve()),
    restart: vi.fn(() => Promise.resolve()),
    destroy: vi.fn(() => Promise.resolve()),
  };
  const create = vi.spyOn(voiceFilter, 'createMicrophoneProcessor').mockReturnValue(processor);

  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const room = {
    remoteParticipants: new Map(),
    localParticipant: {
      getTrackPublication: vi.fn(() => undefined),
      isMicrophoneEnabled: true,
      isCameraEnabled: false,
      isScreenShareEnabled: false,
    },
    on(event: RoomEvent, listener: (...args: unknown[]) => void) {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
      return room;
    },
    off: vi.fn(),
    disconnect: vi.fn(() => Promise.resolve()),
    emit(event: RoomEvent, ...args: unknown[]) {
      listeners.get(event)?.forEach((listener) => listener(...args));
    },
  } as unknown as Room & { emit: (event: RoomEvent, ...args: unknown[]) => void };

  const transport = createLivekitTransport({ encryptMedia: false, createRoom: () => room });
  try {
    const track = Object.assign(Object.create(LocalAudioTrack.prototype) as LocalAudioTrack, {
      getProcessor: vi.fn(() => undefined),
      setProcessor: vi.fn(() => Promise.resolve()),
    });
    room.emit(RoomEvent.LocalTrackPublished, { track, source: Track.Source.Microphone });
    expect(create).not.toHaveBeenCalled();

    preferences.microphoneNoiseGate = true;
    flushSync();
    await vi.waitFor(() => {
      expect(track.setProcessor).toHaveBeenCalledWith(processor);
    });
    expect(create).toHaveBeenCalledWith(false, { noiseGate: true });
  } finally {
    await transport.disconnect();
  }
});

import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
import type { RangePreference } from '#lib/settings/definitions.js';
import {
  DEFAULT_NOISE_GATE_SETTINGS,
  NOISE_GATE_MAX_DB,
  NOISE_GATE_MAX_HIGH_HZ,
  NOISE_GATE_MAX_LOW_HZ,
  NOISE_GATE_MIN_DB,
  NOISE_GATE_MIN_HIGH_HZ,
  NOISE_GATE_MIN_LOW_HZ,
  NOISE_GATE_MUTE_FLOOR_DB,
  formatGateDb,
  formatGateHz,
  normalizeNoiseGateSettings,
  type NoiseGateMeter,
  type NoiseGateSettings,
} from './noise-gate-dsp';
import workletUrl from './noise-gate-worklet.js?url&no-inline';

export type NoiseGateNodeHandle = {
  readonly node: AudioWorkletNode;
  update: (settings: NoiseGateSettings) => void;
  destroy: () => void;
};

const loadedModules = new WeakMap<AudioContext, Promise<void>>();

function ensureWorkletModule(context: AudioContext): Promise<void> {
  const existing = loadedModules.get(context);
  if (existing) return existing;
  const loading = context.audioWorklet.addModule(workletUrl).catch((error: unknown) => {
    loadedModules.delete(context);
    throw error;
  });
  loadedModules.set(context, loading);
  return loading;
}

export function readNoiseGateSettings(): NoiseGateSettings {
  return normalizeNoiseGateSettings({
    enabled: preferences.microphoneNoiseGate,
    openDb: preferences.microphoneGateOpenDb,
    closeDb: preferences.microphoneGateCloseDb,
    attackMs: preferences.microphoneGateAttackMs,
    holdMs: preferences.microphoneGateHoldMs,
    releaseMs: preferences.microphoneGateReleaseMs,
    floorDb: preferences.microphoneGateFloorDb,
    detectLowHz: preferences.microphoneGateDetectLowHz,
    detectHighHz: preferences.microphoneGateDetectHighHz,
  });
}

export function followNoiseGateSettings(apply: (settings: NoiseGateSettings) => void): () => void {
  apply(readNoiseGateSettings());
  return $effect.root(() => {
    $effect(() => {
      apply(readNoiseGateSettings());
    });
  });
}

function isGateMeterMessage(data: unknown): data is NoiseGateMeter & { type: 'meter' } {
  if (typeof data !== 'object' || data === null) return false;
  const record = data as Record<string, unknown>;
  return (
    record.type === 'meter' &&
    typeof record.inputDb === 'number' &&
    typeof record.detectorDb === 'number' &&
    typeof record.gain === 'number' &&
    (record.state === 'open' || record.state === 'hold' || record.state === 'closed')
  );
}

export async function createNoiseGateNode(
  context: AudioContext,
  initial: NoiseGateSettings,
  onMeter?: (meter: NoiseGateMeter) => void
): Promise<NoiseGateNodeHandle> {
  await ensureWorkletModule(context);
  if (context.state === 'closed') throw new Error('Audio context is closed');
  const normalized = normalizeNoiseGateSettings(initial);
  const node = new AudioWorkletNode(context, 'sable-noise-gate', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    channelCount: 1,
    channelCountMode: 'explicit',
    processorOptions: {
      ...normalized,
      meterEnabled: Boolean(onMeter),
    },
  });

  if (onMeter) {
    node.port.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (isGateMeterMessage(data)) {
        onMeter({
          inputDb: data.inputDb,
          detectorDb: data.detectorDb,
          gain: data.gain,
          state: data.state,
        });
      }
    };
  }

  return {
    node,
    update: (settings) => {
      node.port.postMessage({ type: 'config', ...normalizeNoiseGateSettings(settings) });
    },
    destroy: () => {
      node.port.onmessage = null;
      node.port.postMessage({ type: 'meter', enabled: false });
      node.disconnect();
    },
  };
}

export type NoiseGateSliderSpec = {
  id?: string;
  key: RangePreference;
  title: string;
  description?: string;
  icon: 'mic' | 'wave' | 'timer' | 'fader';
  min: number;
  max: number;
  step: number;
  value: number;
  reading: string;
  oninput: (value: number) => void;
};

export function resetNoiseGatePreferences(): void {
  setPreference('microphoneGateOpenDb', DEFAULT_NOISE_GATE_SETTINGS.openDb);
  setPreference('microphoneGateCloseDb', DEFAULT_NOISE_GATE_SETTINGS.closeDb);
  setPreference('microphoneGateAttackMs', DEFAULT_NOISE_GATE_SETTINGS.attackMs);
  setPreference('microphoneGateHoldMs', DEFAULT_NOISE_GATE_SETTINGS.holdMs);
  setPreference('microphoneGateReleaseMs', DEFAULT_NOISE_GATE_SETTINGS.releaseMs);
  setPreference('microphoneGateFloorDb', DEFAULT_NOISE_GATE_SETTINGS.floorDb);
  setPreference('microphoneGateDetectLowHz', DEFAULT_NOISE_GATE_SETTINGS.detectLowHz);
  setPreference('microphoneGateDetectHighHz', DEFAULT_NOISE_GATE_SETTINGS.detectHighHz);
}

export function noiseGateSliderSpecs(offLabel: string): NoiseGateSliderSpec[] {
  return [
    {
      id: 'call-noise-gate-thresholds',
      key: 'microphoneGateCloseDb',
      title: 'settings.noiseGateCloseDb',
      description: 'settings.noiseGateCloseDbHint',
      icon: 'mic',
      min: NOISE_GATE_MIN_DB,
      max: NOISE_GATE_MAX_DB,
      step: 1,
      value: preferences.microphoneGateCloseDb,
      reading: formatGateDb(preferences.microphoneGateCloseDb),
      oninput: (value) => {
        setPreference('microphoneGateCloseDb', value);
        if (value > preferences.microphoneGateOpenDb) setPreference('microphoneGateOpenDb', value);
      },
    },
    {
      key: 'microphoneGateOpenDb',
      title: 'settings.noiseGateOpenDb',
      description: 'settings.noiseGateOpenDbHint',
      icon: 'mic',
      min: NOISE_GATE_MIN_DB,
      max: NOISE_GATE_MAX_DB,
      step: 1,
      value: preferences.microphoneGateOpenDb,
      reading: formatGateDb(preferences.microphoneGateOpenDb),
      oninput: (value) => {
        setPreference('microphoneGateOpenDb', value);
        if (value < preferences.microphoneGateCloseDb) setPreference('microphoneGateCloseDb', value);
      },
    },
    {
      id: 'call-noise-gate-detect-range',
      key: 'microphoneGateDetectLowHz',
      title: 'settings.noiseGateDetectLowHz',
      description: 'settings.noiseGateDetectRangeHint',
      icon: 'wave',
      min: NOISE_GATE_MIN_LOW_HZ,
      max: NOISE_GATE_MAX_LOW_HZ,
      step: 10,
      value: preferences.microphoneGateDetectLowHz,
      reading:
        preferences.microphoneGateDetectLowHz <= NOISE_GATE_MIN_LOW_HZ
          ? offLabel
          : formatGateHz(preferences.microphoneGateDetectLowHz),
      oninput: (value) => {
        setPreference(
          'microphoneGateDetectLowHz',
          Math.min(value, preferences.microphoneGateDetectHighHz - 100)
        );
      },
    },
    {
      key: 'microphoneGateDetectHighHz',
      title: 'settings.noiseGateDetectHighHz',
      icon: 'wave',
      min: NOISE_GATE_MIN_HIGH_HZ,
      max: NOISE_GATE_MAX_HIGH_HZ,
      step: 100,
      value: preferences.microphoneGateDetectHighHz,
      reading:
        preferences.microphoneGateDetectHighHz >= NOISE_GATE_MAX_HIGH_HZ
          ? offLabel
          : formatGateHz(preferences.microphoneGateDetectHighHz),
      oninput: (value) => {
        setPreference(
          'microphoneGateDetectHighHz',
          Math.max(value, preferences.microphoneGateDetectLowHz + 100)
        );
      },
    },
    {
      id: 'call-noise-gate-envelope',
      key: 'microphoneGateAttackMs',
      title: 'settings.noiseGateAttackMs',
      icon: 'timer',
      min: 0,
      max: 100,
      step: 1,
      value: preferences.microphoneGateAttackMs,
      reading: `${Math.round(preferences.microphoneGateAttackMs)} ms`,
      oninput: (value) => {
        setPreference('microphoneGateAttackMs', value);
      },
    },
    {
      key: 'microphoneGateHoldMs',
      title: 'settings.noiseGateHoldMs',
      icon: 'timer',
      min: 0,
      max: 500,
      step: 5,
      value: preferences.microphoneGateHoldMs,
      reading: `${Math.round(preferences.microphoneGateHoldMs)} ms`,
      oninput: (value) => {
        setPreference('microphoneGateHoldMs', value);
      },
    },
    {
      key: 'microphoneGateReleaseMs',
      title: 'settings.noiseGateReleaseMs',
      icon: 'timer',
      min: 10,
      max: 1000,
      step: 10,
      value: preferences.microphoneGateReleaseMs,
      reading: `${Math.round(preferences.microphoneGateReleaseMs)} ms`,
      oninput: (value) => {
        setPreference('microphoneGateReleaseMs', value);
      },
    },
    {
      key: 'microphoneGateFloorDb',
      title: 'settings.noiseGateFloorDb',
      description: 'settings.noiseGateFloorDbHint',
      icon: 'fader',
      min: NOISE_GATE_MUTE_FLOOR_DB,
      max: NOISE_GATE_MAX_DB,
      step: 1,
      value: preferences.microphoneGateFloorDb,
      reading: formatGateDb(preferences.microphoneGateFloorDb),
      oninput: (value) => {
        setPreference('microphoneGateFloorDb', value);
      },
    },
  ];
}

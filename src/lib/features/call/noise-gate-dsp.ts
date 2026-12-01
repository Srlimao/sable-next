import { clamp } from '#lib/clamp.js';

export const NOISE_GATE_MIN_DB = -80;
export const NOISE_GATE_MAX_DB = 0;
export const NOISE_GATE_MUTE_FLOOR_DB = -96;
export const NOISE_GATE_MIN_LOW_HZ = 20;
export const NOISE_GATE_MAX_LOW_HZ = 4000;
export const NOISE_GATE_MIN_HIGH_HZ = 1000;
export const NOISE_GATE_MAX_HIGH_HZ = 20000;

const MIN_DETECTOR_GAP_HZ = 100;
const RMS_TAU_SECONDS = 0.005;

export interface NoiseGateSettings {
  enabled: boolean;
  openDb: number;
  closeDb: number;
  attackMs: number;
  holdMs: number;
  releaseMs: number;
  floorDb: number;
  detectLowHz: number;
  detectHighHz: number;
}

export type NoiseGatePhase = 'closed' | 'attack' | 'open' | 'hold' | 'release';

export interface NoiseGateMeter {
  inputDb: number;
  detectorDb: number;
  gain: number;
  state: 'open' | 'hold' | 'closed';
}

export interface BiquadCoefficients {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export const DEFAULT_NOISE_GATE_SETTINGS: NoiseGateSettings = {
  enabled: false,
  openDb: -34,
  closeDb: -40,
  attackMs: 10,
  holdMs: 150,
  releaseMs: 150,
  floorDb: -96,
  detectLowHz: 80,
  detectHighHz: 12000,
};

export function linearToDb(amplitude: number): number {
  return amplitude <= 1e-6 ? -120 : 20 * Math.log10(amplitude);
}

export function dbToLinear(db: number): number {
  return db <= NOISE_GATE_MUTE_FLOOR_DB ? 0 : 10 ** (db / 20);
}

export function dbToMeterPercent(db: number): number {
  return clamp(
    ((db - NOISE_GATE_MIN_DB) / (NOISE_GATE_MAX_DB - NOISE_GATE_MIN_DB)) * 100,
    0,
    100
  );
}

export function formatGateDb(db: number): string {
  return db <= NOISE_GATE_MUTE_FLOOR_DB || db <= -119 ? '−∞ dB' : `${Math.round(db)} dB`;
}

export function formatGateGainReduction(gain: number): string {
  return gain <= 0.000016 ? '−∞ dB' : `${Math.round(linearToDb(gain))} dB`;
}

export function formatGateHz(hz: number): string {
  if (hz >= 1000) {
    const khz = hz / 1000;
    return `${Number.isInteger(khz) ? String(khz) : khz.toFixed(1)} kHz`;
  }
  return `${Math.round(hz)} Hz`;
}

export function normalizeNoiseGateSettings(raw: NoiseGateSettings): NoiseGateSettings {
  const openDb = clamp(raw.openDb, NOISE_GATE_MIN_DB, NOISE_GATE_MAX_DB);
  const closeDb = clamp(raw.closeDb, NOISE_GATE_MIN_DB, openDb);
  const detectHighHz = clamp(raw.detectHighHz, NOISE_GATE_MIN_HIGH_HZ, NOISE_GATE_MAX_HIGH_HZ);
  const maxLowHz = Math.min(NOISE_GATE_MAX_LOW_HZ, detectHighHz - MIN_DETECTOR_GAP_HZ);
  const detectLowHz = clamp(raw.detectLowHz, NOISE_GATE_MIN_LOW_HZ, maxLowHz);
  return {
    enabled: raw.enabled,
    openDb,
    closeDb,
    attackMs: clamp(raw.attackMs, 0, 100),
    holdMs: clamp(raw.holdMs, 0, 500),
    releaseMs: clamp(raw.releaseMs, 10, 1000),
    floorDb: clamp(raw.floorDb, NOISE_GATE_MUTE_FLOOR_DB, NOISE_GATE_MAX_DB),
    detectLowHz,
    detectHighHz,
  };
}

export function biquadCoefficients(
  kind: 'highpass' | 'lowpass',
  cutoffHz: number,
  sampleRate: number
): BiquadCoefficients {
  const clampedCutoff = clamp(cutoffHz, 10, sampleRate * 0.45);
  const omega = (2 * Math.PI * clampedCutoff) / sampleRate;
  const sinOmega = Math.sin(omega);
  const cosOmega = Math.cos(omega);
  const alpha = sinOmega / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  if (kind === 'highpass') {
    const half = (1 + cosOmega) / 2;
    return {
      b0: half / a0,
      b1: -(1 + cosOmega) / a0,
      b2: half / a0,
      a1: (-2 * cosOmega) / a0,
      a2: (1 - alpha) / a0,
    };
  }
  const half = (1 - cosOmega) / 2;
  return {
    b0: half / a0,
    b1: (1 - cosOmega) / a0,
    b2: half / a0,
    a1: (-2 * cosOmega) / a0,
    a2: (1 - alpha) / a0,
  };
}

type BiquadState = { s1: number; s2: number };

function stepBiquad(x: number, c: BiquadCoefficients, state: BiquadState): number {
  const y = c.b0 * x + state.s1;
  state.s1 = c.b1 * x - c.a1 * y + state.s2;
  state.s2 = c.b2 * x - c.a2 * y;
  return y;
}

export function createNoiseGateEngine(sampleRate: number, initial: NoiseGateSettings) {
  let settings = normalizeNoiseGateSettings(initial);
  let hpfActive = settings.detectLowHz > NOISE_GATE_MIN_LOW_HZ;
  let lpfActive = settings.detectHighHz < NOISE_GATE_MAX_HIGH_HZ;
  let hpf = biquadCoefficients('highpass', settings.detectLowHz, sampleRate);
  let lpf = biquadCoefficients('lowpass', settings.detectHighHz, sampleRate);
  const hpfState: BiquadState = { s1: 0, s2: 0 };
  const lpfState: BiquadState = { s1: 0, s2: 0 };

  const rmsAlpha = 1 - Math.exp(-1 / (sampleRate * RMS_TAU_SECONDS));
  let detectorPower = 0;
  let phase: NoiseGatePhase = settings.enabled ? 'closed' : 'open';
  let gain = settings.enabled ? dbToLinear(settings.floorDb) : 1;
  let holdRemaining = 0;

  const configure = (next: NoiseGateSettings): void => {
    const normalized = normalizeNoiseGateSettings(next);
    const nextHpfActive = normalized.detectLowHz > NOISE_GATE_MIN_LOW_HZ;
    const nextLpfActive = normalized.detectHighHz < NOISE_GATE_MAX_HIGH_HZ;
    if (!hpfActive && nextHpfActive) {
      hpfState.s1 = 0;
      hpfState.s2 = 0;
    }
    if (!lpfActive && nextLpfActive) {
      lpfState.s1 = 0;
      lpfState.s2 = 0;
    }
    hpfActive = nextHpfActive;
    lpfActive = nextLpfActive;
    hpf = biquadCoefficients('highpass', normalized.detectLowHz, sampleRate);
    lpf = biquadCoefficients('lowpass', normalized.detectHighHz, sampleRate);
    if (settings.enabled && !normalized.enabled) {
      gain = 1;
      phase = 'open';
      holdRemaining = 0;
    } else if (!settings.enabled && normalized.enabled) {
      gain = dbToLinear(normalized.floorDb);
      phase = 'closed';
      holdRemaining = 0;
    }
    settings = normalized;
  };

  const process = (
    inputs: readonly Float32Array[],
    outputs: readonly Float32Array[]
  ): NoiseGateMeter => {
    const frames = inputs.length > 0 ? inputs[0].length : outputs.length > 0 ? outputs[0].length : 0;
    const channels = Math.min(inputs.length, outputs.length);
    if (frames === 0) {
      return {
        inputDb: -120,
        detectorDb: linearToDb(Math.sqrt(detectorPower)),
        gain,
        state: phase === 'hold' ? 'hold' : phase === 'closed' || phase === 'release' ? 'closed' : 'open',
      };
    }

    const floorGain = dbToLinear(settings.floorDb);
    const attackStep =
      settings.attackMs <= 0 ? 1 : 1 / ((settings.attackMs * sampleRate) / 1000);
    const releaseStep =
      settings.releaseMs <= 0
        ? 1 - floorGain
        : (1 - floorGain) / ((settings.releaseMs * sampleRate) / 1000);
    const holdSamples = Math.round((settings.holdMs * sampleRate) / 1000);

    let inputSumSq = 0;
    let detectorDb = linearToDb(Math.sqrt(detectorPower));

    for (let i = 0; i < frames; i += 1) {
      let mono = 0;
      for (let ch = 0; ch < inputs.length; ch += 1) mono += inputs[ch][i];
      if (inputs.length > 1) mono /= inputs.length;
      inputSumSq += mono * mono;

      let sidechain = mono;
      if (hpfActive) sidechain = stepBiquad(sidechain, hpf, hpfState);
      if (lpfActive) sidechain = stepBiquad(sidechain, lpf, lpfState);
      detectorPower += rmsAlpha * (sidechain * sidechain - detectorPower);
      detectorDb = linearToDb(Math.sqrt(detectorPower));

      if (!settings.enabled) {
        gain = 1;
        phase = 'open';
        for (let ch = 0; ch < channels; ch += 1) outputs[ch][i] = inputs[ch][i];
        continue;
      }

      if (phase === 'closed' || phase === 'release') {
        if (detectorDb >= settings.openDb) {
          if (settings.attackMs <= 0) {
            gain = 1;
            phase = 'open';
          } else {
            phase = 'attack';
          }
        }
      }

      if (phase === 'attack') {
        gain += attackStep;
        if (gain >= 1) {
          gain = 1;
          phase = 'open';
        }
      } else if (phase === 'open') {
        if (detectorDb < settings.closeDb) {
          if (holdSamples <= 0) phase = 'release';
          else {
            holdRemaining = holdSamples;
            phase = 'hold';
          }
        }
      } else if (phase === 'hold') {
        if (detectorDb >= settings.closeDb) {
          phase = 'open';
          holdRemaining = 0;
        } else {
          holdRemaining -= 1;
          if (holdRemaining <= 0) phase = 'release';
        }
      }

      if (phase === 'release') {
        gain -= releaseStep;
        if (gain <= floorGain) {
          gain = floorGain;
          phase = 'closed';
        }
      } else if (phase === 'closed') {
        gain = floorGain;
      }

      for (let ch = 0; ch < channels; ch += 1) outputs[ch][i] = inputs[ch][i] * gain;
    }

    const inputDb = linearToDb(Math.sqrt(inputSumSq / frames));
    const state: NoiseGateMeter['state'] = !settings.enabled
      ? 'open'
      : phase === 'hold'
        ? 'hold'
        : phase === 'closed' || phase === 'release'
          ? 'closed'
          : 'open';

    return { inputDb, detectorDb, gain, state };
  };

  return { configure, process };
}

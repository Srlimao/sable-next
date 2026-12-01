import { expect, test } from 'vitest';

import {
  DEFAULT_NOISE_GATE_SETTINGS,
  createNoiseGateEngine,
  dbToLinear,
  dbToMeterPercent,
  linearToDb,
  normalizeNoiseGateSettings,
  type NoiseGateSettings,
} from './noise-gate-dsp';

const SAMPLE_RATE = 48_000;

function sineBlock(frames: number, frequencyHz: number, amplitude: number, offset = 0): Float32Array {
  const block = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    block[i] = amplitude * Math.sin((2 * Math.PI * frequencyHz * (offset + i)) / SAMPLE_RATE);
  }
  return block;
}

function sumBlocks(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i += 1) out[i] = a[i] + b[i];
  return out;
}

function runMs(
  engine: ReturnType<typeof createNoiseGateEngine>,
  ms: number,
  buildInput: (offset: number, frames: number) => Float32Array
) {
  const blockSize = 128;
  const totalSamples = Math.round((ms * SAMPLE_RATE) / 1000);
  const outputs: number[] = [];
  let lastMeter = engine.process([new Float32Array(blockSize)], [new Float32Array(blockSize)]);
  for (let offset = 0; offset < totalSamples; offset += blockSize) {
    const frames = Math.min(blockSize, totalSamples - offset);
    const input = buildInput(offset, frames);
    const output = new Float32Array(frames);
    lastMeter = engine.process([input], [output]);
    for (const sample of output) outputs.push(sample);
  }
  return { outputs, lastMeter };
}

test('converts between linear amplitude, dBFS, and meter percentages', () => {
  expect(linearToDb(1)).toBeCloseTo(0, 5);
  expect(linearToDb(0.5)).toBeCloseTo(-6.02, 1);
  expect(linearToDb(0)).toBe(-120);
  expect(dbToLinear(0)).toBeCloseTo(1, 5);
  expect(dbToLinear(-20)).toBeCloseTo(0.1, 5);
  expect(dbToLinear(-96)).toBe(0);
  expect(dbToMeterPercent(-80)).toBe(0);
  expect(dbToMeterPercent(-40)).toBe(50);
  expect(dbToMeterPercent(0)).toBe(100);
});

test('normalizes out-of-range values and keeps close <= open and lowHz < highHz', () => {
  const normalized = normalizeNoiseGateSettings({
    enabled: true,
    openDb: -45,
    closeDb: -20,
    attackMs: 250,
    holdMs: -10,
    releaseMs: 1,
    floorDb: -120,
    detectLowHz: 3500,
    detectHighHz: 2000,
  });

  expect(normalized).toEqual({
    enabled: true,
    openDb: -45,
    closeDb: -45,
    attackMs: 100,
    holdMs: 0,
    releaseMs: 10,
    floorDb: -96,
    detectLowHz: 1900,
    detectHighHz: 2000,
  });
});

test('passes audio unmodified when bypassed', () => {
  const engine = createNoiseGateEngine(SAMPLE_RATE, {
    ...DEFAULT_NOISE_GATE_SETTINGS,
    enabled: false,
  });
  const input = sineBlock(128, 1000, 0.002);
  const output = new Float32Array(128);
  const meter = engine.process([input], [output]);

  expect(meter.gain).toBe(1);
  expect(meter.state).toBe('open');
  expect(output).toEqual(input);
});

test('enforces open/close hysteresis, hold, attack, release, and floor attenuation', () => {
  const settings: NoiseGateSettings = {
    enabled: true,
    openDb: -24,
    closeDb: -34,
    attackMs: 20,
    holdMs: 50,
    releaseMs: 40,
    floorDb: -96,
    detectLowHz: 20,
    detectHighHz: 20000,
  };
  const engine = createNoiseGateEngine(SAMPLE_RATE, settings);

  // Between close (-34 dB) and open (-24 dB): RMS -29 dB (amp ≈ 0.05) stays closed.
  const midAmp = dbToLinear(-29) * Math.SQRT2;
  const initialMid = runMs(engine, 30, (offset, frames) => sineBlock(frames, 1000, midAmp, offset));
  expect(initialMid.lastMeter.state).toBe('closed');
  expect(initialMid.lastMeter.gain).toBe(0);

  // Above open (-24 dB): RMS -18 dB opens after 20 ms attack.
  const loudAmp = dbToLinear(-18) * Math.SQRT2;
  const opening = runMs(engine, 40, (offset, frames) => sineBlock(frames, 1000, loudAmp, offset));
  expect(opening.lastMeter.state).toBe('open');
  expect(opening.lastMeter.gain).toBe(1);

  // Dropping back into the hysteresis band (-29 dB) stays open.
  const hysteresisHold = runMs(engine, 40, (offset, frames) => sineBlock(frames, 1000, midAmp, offset));
  expect(hysteresisHold.lastMeter.state).toBe('open');
  expect(hysteresisHold.lastMeter.gain).toBe(1);

  // Dropping below close (-34 dB) enters hold for 50 ms before releasing.
  const quietAmp = dbToLinear(-50) * Math.SQRT2;
  const duringHold = runMs(engine, 30, (offset, frames) => sineBlock(frames, 1000, quietAmp, offset));
  expect(duringHold.lastMeter.state).toBe('hold');
  expect(duringHold.lastMeter.gain).toBe(1);

  const afterRelease = runMs(engine, 80, (offset, frames) => sineBlock(frames, 1000, quietAmp, offset));
  expect(afterRelease.lastMeter.state).toBe('closed');
  expect(afterRelease.lastMeter.gain).toBe(0);

  // Finite floor (-20 dB) attenuates instead of muting completely.
  engine.configure({ ...settings, floorDb: -20 });
  const floored = runMs(engine, 10, (offset, frames) => sineBlock(frames, 1000, quietAmp, offset));
  expect(floored.lastMeter.gain).toBeCloseTo(dbToLinear(-20), 5);
});

test('uses sidechain detection range without filtering transmitted voice audio', () => {
  const settings: NoiseGateSettings = {
    enabled: true,
    openDb: -28,
    closeDb: -34,
    attackMs: 0,
    holdMs: 20,
    releaseMs: 20,
    floorDb: -96,
    detectLowHz: 250,
    detectHighHz: 3000,
  };
  const engine = createNoiseGateEngine(SAMPLE_RATE, settings);

  // Loud 40 Hz rumble (-16 dB, 12 dB above -28 dB open threshold) should be rejected by 250 Hz HPF.
  const rumbleAmp = dbToLinear(-16) * Math.SQRT2;
  const rumbleResult = runMs(engine, 60, (offset, frames) => sineBlock(frames, 40, rumbleAmp, offset));
  expect(rumbleResult.lastMeter.state).toBe('closed');
  expect(rumbleResult.lastMeter.gain).toBe(0);

  // Let filter states settle with 10 ms silence before switching frequencies.
  runMs(engine, 10, (_offset, frames) => new Float32Array(frames));

  // Loud 10 kHz hiss (-16 dB, 12 dB above -28 dB open threshold) should be rejected by 3 kHz LPF.
  const hissResult = runMs(engine, 60, (offset, frames) => sineBlock(frames, 10_000, rumbleAmp, offset));
  expect(hissResult.lastMeter.state).toBe('closed');
  expect(hissResult.lastMeter.gain).toBe(0);

  // In-band 1 kHz voice (-14 dB) + 40 Hz signal opens the gate and transmits full-range audio!
  const voiceAmp = dbToLinear(-14) * Math.SQRT2;
  const combinedResult = runMs(engine, 40, (offset, frames) =>
    sumBlocks(sineBlock(frames, 40, 0.25, offset), sineBlock(frames, 1000, voiceAmp, offset))
  );
  expect(combinedResult.lastMeter.state).toBe('open');
  expect(combinedResult.lastMeter.gain).toBe(1);
  // Check the final block was passed through unmodified (includes 40 Hz + 1 kHz).
  const checkIn = sumBlocks(sineBlock(128, 40, 0.25, 0), sineBlock(128, 1000, voiceAmp, 0));
  const checkOut = new Float32Array(128);
  engine.process([checkIn], [checkOut]);
  expect(checkOut).toEqual(checkIn);
});

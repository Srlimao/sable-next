const MIN_DB = -80;
const MAX_DB = 0;
const MUTE_FLOOR_DB = -96;
const MIN_LOW_HZ = 20;
const MAX_LOW_HZ = 4000;
const MIN_HIGH_HZ = 1000;
const MAX_HIGH_HZ = 20000;
const MIN_DETECTOR_GAP_HZ = 100;
const RMS_TAU_SECONDS = 0.005;

function clampValue(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function linearToDb(amplitude) {
  return amplitude <= 1e-6 ? -120 : 20 * Math.log10(amplitude);
}

function dbToLinear(db) {
  return db <= MUTE_FLOOR_DB ? 0 : 10 ** (db / 20);
}

function normalizeConfig(raw) {
  const openDb = clampValue(raw.openDb ?? -34, MIN_DB, MAX_DB);
  const closeDb = clampValue(raw.closeDb ?? -40, MIN_DB, openDb);
  const detectHighHz = clampValue(raw.detectHighHz ?? 12000, MIN_HIGH_HZ, MAX_HIGH_HZ);
  const maxLowHz = Math.min(MAX_LOW_HZ, detectHighHz - MIN_DETECTOR_GAP_HZ);
  const detectLowHz = clampValue(raw.detectLowHz ?? 80, MIN_LOW_HZ, maxLowHz);
  return {
    enabled: Boolean(raw.enabled),
    openDb,
    closeDb,
    attackMs: clampValue(raw.attackMs ?? 10, 0, 100),
    holdMs: clampValue(raw.holdMs ?? 150, 0, 500),
    releaseMs: clampValue(raw.releaseMs ?? 150, 10, 1000),
    floorDb: clampValue(raw.floorDb ?? -96, MUTE_FLOOR_DB, MAX_DB),
    detectLowHz,
    detectHighHz,
  };
}

function biquadCoefficients(kind, cutoffHz, rate) {
  const clampedCutoff = clampValue(cutoffHz, 10, rate * 0.45);
  const omega = (2 * Math.PI * clampedCutoff) / rate;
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

function stepBiquad(x, c, state) {
  const y = c.b0 * x + state.s1;
  state.s1 = c.b1 * x - c.a1 * y + state.s2;
  state.s2 = c.b2 * x - c.a2 * y;
  return y;
}

class NoiseGateProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const initial = options?.processorOptions ?? {};
    this.settings = normalizeConfig(initial);
    this.meterEnabled = Boolean(initial.meterEnabled);
    this.hpfActive = this.settings.detectLowHz > MIN_LOW_HZ;
    this.lpfActive = this.settings.detectHighHz < MAX_HIGH_HZ;
    this.hpf = biquadCoefficients('highpass', this.settings.detectLowHz, sampleRate);
    this.lpf = biquadCoefficients('lowpass', this.settings.detectHighHz, sampleRate);
    this.hpfState = { s1: 0, s2: 0 };
    this.lpfState = { s1: 0, s2: 0 };
    this.rmsAlpha = 1 - Math.exp(-1 / (sampleRate * RMS_TAU_SECONDS));
    this.detectorPower = 0;
    this.phase = this.settings.enabled ? 'closed' : 'open';
    this.gain = this.settings.enabled ? dbToLinear(this.settings.floorDb) : 1;
    this.holdRemaining = 0;
    this.meterInterval = Math.max(1, Math.round((sampleRate * 0.033) / 128));
    this.meterQuanta = 0;

    this.port.onmessage = ({ data }) => {
      if (!data || typeof data !== 'object') return;
      if (data.type === 'meter') {
        this.meterEnabled = Boolean(data.enabled);
        return;
      }
      if (data.type === 'config') {
        this.configure(data);
      }
    };
  }

  configure(raw) {
    const next = normalizeConfig(raw);
    const nextHpfActive = next.detectLowHz > MIN_LOW_HZ;
    const nextLpfActive = next.detectHighHz < MAX_HIGH_HZ;
    if (!this.hpfActive && nextHpfActive) {
      this.hpfState.s1 = 0;
      this.hpfState.s2 = 0;
    }
    if (!this.lpfActive && nextLpfActive) {
      this.lpfState.s1 = 0;
      this.lpfState.s2 = 0;
    }
    this.hpfActive = nextHpfActive;
    this.lpfActive = nextLpfActive;
    this.hpf = biquadCoefficients('highpass', next.detectLowHz, sampleRate);
    this.lpf = biquadCoefficients('lowpass', next.detectHighHz, sampleRate);
    if (this.settings.enabled && !next.enabled) {
      this.gain = 1;
      this.phase = 'open';
      this.holdRemaining = 0;
    } else if (!this.settings.enabled && next.enabled) {
      this.gain = dbToLinear(next.floorDb);
      this.phase = 'closed';
      this.holdRemaining = 0;
    }
    this.settings = next;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const frames = output[0]?.length ?? 0;
    if (!input || input.length === 0 || frames === 0) return true;

    const settings = this.settings;
    const channels = Math.min(input.length, output.length);
    const floorGain = dbToLinear(settings.floorDb);
    const attackStep =
      settings.attackMs <= 0 ? 1 : 1 / ((settings.attackMs * sampleRate) / 1000);
    const releaseStep =
      settings.releaseMs <= 0
        ? 1 - floorGain
        : (1 - floorGain) / ((settings.releaseMs * sampleRate) / 1000);
    const holdSamples = Math.round((settings.holdMs * sampleRate) / 1000);

    let inputSumSq = 0;
    let detectorDb = linearToDb(Math.sqrt(this.detectorPower));

    for (let i = 0; i < frames; i += 1) {
      let mono = 0;
      for (let ch = 0; ch < input.length; ch += 1) mono += input[ch][i];
      if (input.length > 1) mono /= input.length;
      inputSumSq += mono * mono;

      let sidechain = mono;
      if (this.hpfActive) sidechain = stepBiquad(sidechain, this.hpf, this.hpfState);
      if (this.lpfActive) sidechain = stepBiquad(sidechain, this.lpf, this.lpfState);
      this.detectorPower += this.rmsAlpha * (sidechain * sidechain - this.detectorPower);
      detectorDb = linearToDb(Math.sqrt(this.detectorPower));

      if (!settings.enabled) {
        this.gain = 1;
        this.phase = 'open';
        for (let ch = 0; ch < channels; ch += 1) output[ch][i] = input[ch][i];
        continue;
      }

      if (this.phase === 'closed' || this.phase === 'release') {
        if (detectorDb >= settings.openDb) {
          if (settings.attackMs <= 0) {
            this.gain = 1;
            this.phase = 'open';
          } else {
            this.phase = 'attack';
          }
        }
      }

      if (this.phase === 'attack') {
        this.gain += attackStep;
        if (this.gain >= 1) {
          this.gain = 1;
          this.phase = 'open';
        }
      } else if (this.phase === 'open') {
        if (detectorDb < settings.closeDb) {
          if (holdSamples <= 0) this.phase = 'release';
          else {
            this.holdRemaining = holdSamples;
            this.phase = 'hold';
          }
        }
      } else if (this.phase === 'hold') {
        if (detectorDb >= settings.closeDb) {
          this.phase = 'open';
          this.holdRemaining = 0;
        } else {
          this.holdRemaining -= 1;
          if (this.holdRemaining <= 0) this.phase = 'release';
        }
      }

      if (this.phase === 'release') {
        this.gain -= releaseStep;
        if (this.gain <= floorGain) {
          this.gain = floorGain;
          this.phase = 'closed';
        }
      } else if (this.phase === 'closed') {
        this.gain = floorGain;
      }

      for (let ch = 0; ch < channels; ch += 1) output[ch][i] = input[ch][i] * this.gain;
    }

    if (this.meterEnabled) {
      this.meterQuanta += 1;
      if (this.meterQuanta >= this.meterInterval) {
        this.meterQuanta = 0;
        const inputDb = linearToDb(Math.sqrt(inputSumSq / frames));
        const state = !settings.enabled
          ? 'open'
          : this.phase === 'hold'
            ? 'hold'
            : this.phase === 'closed' || this.phase === 'release'
              ? 'closed'
              : 'open';
        this.port.postMessage({
          type: 'meter',
          inputDb,
          detectorDb,
          gain: this.gain,
          state,
        });
      }
    }

    return true;
  }
}

registerProcessor('sable-noise-gate', NoiseGateProcessor);

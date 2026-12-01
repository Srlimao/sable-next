import type { RnnoiseWorkletNode } from '@sapphi-red/web-noise-suppressor';
import { ignoreError } from './call-transport';
import { followMicrophoneVolume } from './microphone-volume.svelte';
import type { NoiseGateMeter } from './noise-gate-dsp';
import {
  createNoiseGateNode,
  followNoiseGateSettings,
  readNoiseGateSettings,
  type NoiseGateNodeHandle,
} from './noise-gate.svelte';
import { createVoiceFilterBank, supportsVoiceFilter, type MicrophoneProcessing } from './voice-filter';
import { levelOf } from './voice-activity';

type Output = AudioContext & { setSinkId?: (deviceId: string) => Promise<void> };

export type InputMeterOptions = MicrophoneProcessing & {
  outputDevice?: string;
  /** When false, opens the mic and runs the processing graph for metering without speaker loopback. Defaults to true when playback options are passed. */
  hearAudio?: boolean;
  noiseGate?: boolean;
  onGateMeter?: (meter: NoiseGateMeter) => void;
};

export async function startInputMeter(
  deviceId: string,
  onLevel: (level: number) => void,
  playback?: InputMeterOptions
): Promise<(() => void) | null> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...playback?.constraints,
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      },
    });
  } catch (error) {
    console.debug('[sable call] input meter could not open microphone', error);
    return null;
  }

  const bank = playback?.filter ? createVoiceFilterBank() : undefined;
  const context: Output = bank?.context ?? new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  let input: AudioNode = context.createMediaStreamSource(stream);
  let filter: RnnoiseWorkletNode | undefined;
  if (bank) {
    try {
      filter = await bank.create();
      input = input.connect(filter);
    } catch (error) {
      console.debug('[sable call] input meter could not load the voice filter', error);
      for (const track of stream.getTracks()) {
        void track.applyConstraints({ noiseSuppression: true }).catch(ignoreError);
      }
    }
  }
  let gate: NoiseGateNodeHandle | undefined;
  let stopGate: (() => void) | undefined;
  if (playback && (playback.noiseGate || playback.onGateMeter) && supportsVoiceFilter()) {
    try {
      gate = await createNoiseGateNode(context, readNoiseGateSettings(), playback.onGateMeter);
      stopGate = followNoiseGateSettings((settings) => {
        gate?.update(settings);
      });
      input = input.connect(gate.node);
    } catch (error) {
      console.debug('[sable call] input meter could not load the noise gate', error);
    }
  }
  const gain = context.createGain();
  const stopVolume = followMicrophoneVolume((value) => {
    gain.gain.value = value;
  });
  input.connect(gain).connect(analyser);
  if (playback) {
    if (playback.hearAudio !== false) {
      analyser.connect(context.destination);
      if (playback.outputDevice) context.setSinkId?.(playback.outputDevice).catch(ignoreError);
    }
    void context.resume().catch(ignoreError);
  }

  const samples = new Float32Array(analyser.fftSize);
  let frame = 0;

  const tick = (): void => {
    analyser.getFloatTimeDomainData(samples);
    onLevel(levelOf(samples));
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(frame);
    stopGate?.();
    stopVolume();
    for (const track of stream.getTracks()) track.stop();
    gate?.destroy();
    filter?.destroy();
    void context.close();
  };
}

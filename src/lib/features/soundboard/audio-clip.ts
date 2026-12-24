import { clamp } from '#lib/clamp.js';
import {
  MAX_DECODE_INPUT_BYTES,
  MAX_RAW_UPLOAD_BYTES,
  MAX_SOUND_DURATION_MS,
} from './types';

const TARGET_SAMPLE_RATE = 24_000;
const WAVEFORM_BARS = 48;
const TRIM_EPSILON_MS = 50;

export interface DecodedAudioClip {
  buffer: AudioBuffer;
  durationMs: number;
  peaks: number[];
}

export interface PreparedSoundUpload {
  bytes: Uint8Array<ArrayBuffer>;
  mime: string;
  durationMs: number;
  trimStartMs: number;
  trimEndMs: number;
}

export type SoundClipErrorCode = 'too_large' | 'decode_failed';

export class SoundClipError extends Error {
  readonly code: SoundClipErrorCode;

  constructor(code: SoundClipErrorCode, message?: string) {
    super(message ?? code);
    this.code = code;
  }
}

export function extractWaveformPeaks(buffer: AudioBuffer, bars = WAVEFORM_BARS): number[] {
  const channelCount = buffer.numberOfChannels;
  const totalSamples = buffer.length;
  if (channelCount === 0 || totalSamples === 0 || bars <= 0) {
    return Array.from({ length: Math.max(0, bars) }, () => 0);
  }
  const channels = Array.from({ length: channelCount }, (_, index) => buffer.getChannelData(index));
  const bucketSize = Math.max(1, Math.floor(totalSamples / bars));
  const rawPeaks: number[] = [];
  let maxPeak = 0;

  for (let bar = 0; bar < bars; bar += 1) {
    const start = bar * bucketSize;
    const end = bar === bars - 1 ? totalSamples : Math.min(totalSamples, start + bucketSize);
    let peak = 0;
    for (let sample = start; sample < end; sample += 1) {
      let sum = 0;
      for (const channel of channels) sum += Math.abs(channel[sample] ?? 0);
      const avg = sum / channelCount;
      if (avg > peak) peak = avg;
    }
    rawPeaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }

  if (maxPeak <= 0) return rawPeaks.map(() => 0.12);
  return rawPeaks.map((peak) => Math.max(0.08, Number((peak / maxPeak).toFixed(3))));
}

export async function decodeAudioFile(file: File): Promise<DecodedAudioClip> {
  if (file.size > MAX_DECODE_INPUT_BYTES) {
    throw new SoundClipError('too_large', 'Audio file exceeds 10 MB limit');
  }
  const arrayBuffer = await file.arrayBuffer();
  const audioContext = new AudioContext();
  try {
    const buffer = await audioContext.decodeAudioData(arrayBuffer.slice(0));
    const durationMs = Math.max(1, Math.round(buffer.duration * 1000));
    return {
      buffer,
      durationMs,
      peaks: extractWaveformPeaks(buffer),
    };
  } catch (error) {
    throw new SoundClipError(
      'decode_failed',
      error instanceof Error ? error.message : 'Unable to decode audio file'
    );
  } finally {
    await audioContext.close().catch(() => {});
  }
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index));
  }
}

export function encodeTrimmedWav(
  buffer: AudioBuffer,
  startMs: number,
  endMs: number,
  targetSampleRate = TARGET_SAMPLE_RATE
): Uint8Array<ArrayBuffer> {
  const sourceRate = buffer.sampleRate;
  const durationMs = buffer.duration * 1000;
  const safeStartMs = clamp(Number.isFinite(startMs) ? startMs : 0, 0, Math.max(0, durationMs - 1));
  const rawEndMs = Number.isFinite(endMs) ? endMs : durationMs;
  const safeEndMs = clamp(
    rawEndMs,
    safeStartMs + 1,
    Math.min(durationMs, safeStartMs + MAX_SOUND_DURATION_MS)
  );

  const startSample = Math.floor((safeStartMs / 1000) * sourceRate);
  const endSample = Math.min(buffer.length, Math.ceil((safeEndMs / 1000) * sourceRate));
  const inputLength = Math.max(1, endSample - startSample);
  const outputRate = Math.max(8_000, Math.min(sourceRate, Math.round(targetSampleRate)));
  const outputLength = Math.max(1, Math.round((inputLength / sourceRate) * outputRate));

  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) =>
    buffer.getChannelData(index)
  );
  const channelCount = Math.max(1, channels.length);

  const dataByteLength = outputLength * 2;
  const arrayBuffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(arrayBuffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, outputRate, true);
  view.setUint32(28, outputRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  const ratio = inputLength / outputLength;
  for (let i = 0; i < outputLength; i += 1) {
    const pos = startSample + i * ratio;
    const idx0 = Math.min(buffer.length - 1, Math.floor(pos));
    const idx1 = Math.min(buffer.length - 1, idx0 + 1);
    const frac = pos - idx0;
    let mixed = 0;
    for (const channel of channels) {
      const s0 = channel[idx0] ?? 0;
      const s1 = channel[idx1] ?? s0;
      mixed += s0 + (s1 - s0) * frac;
    }
    const sample = clamp(mixed / channelCount, -1, 1);
    view.setInt16(44 + i * 2, sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff), true);
  }

  return new Uint8Array(arrayBuffer);
}

export async function prepareSoundUpload(
  file: File,
  buffer: AudioBuffer,
  trimStartMs: number,
  trimEndMs: number
): Promise<PreparedSoundUpload> {
  const durationMs = Math.max(1, Math.round(buffer.duration * 1000));
  const safeStart = Math.round(clamp(trimStartMs, 0, Math.max(0, durationMs - 1)));
  const safeEnd = Math.round(
    clamp(trimEndMs, safeStart + 1, Math.min(durationMs, safeStart + MAX_SOUND_DURATION_MS))
  );
  const isFullClip = safeStart <= TRIM_EPSILON_MS && safeEnd >= durationMs - TRIM_EPSILON_MS;
  const keepOriginal =
    isFullClip && durationMs <= MAX_SOUND_DURATION_MS && file.size <= MAX_RAW_UPLOAD_BYTES;

  if (keepOriginal) {
    const raw = new Uint8Array(await file.arrayBuffer());
    return {
      bytes: raw,
      mime: file.type || 'audio/mpeg',
      durationMs,
      trimStartMs: 0,
      trimEndMs: durationMs,
    };
  }

  const bytes = encodeTrimmedWav(buffer, safeStart, safeEnd);
  const clippedMs = Math.max(1, safeEnd - safeStart);
  return {
    bytes,
    mime: 'audio/wav',
    durationMs: clippedMs,
    trimStartMs: 0,
    trimEndMs: clippedMs,
  };
}

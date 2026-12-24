import { describe, expect, it } from 'vitest';
import { encodeTrimmedWav, prepareSoundUpload } from './audio-clip';
import { MAX_RAW_UPLOAD_BYTES, MAX_SOUND_DURATION_MS } from './types';

function makeAudioBuffer(
  sampleRate: number,
  durationSec: number,
  channels: Float32Array[]
): AudioBuffer {
  const length = Math.round(sampleRate * durationSec);
  return {
    sampleRate,
    length,
    duration: durationSec,
    numberOfChannels: channels.length,
    getChannelData: (index: number) => channels[index] ?? new Float32Array(length),
  } as unknown as AudioBuffer;
}

describe('soundboard audio-clip', () => {
  it('encodes mono 16-bit PCM WAV with RIFF/WAVE headers and clamps samples', () => {
    const sampleRate = 24_000;
    const ch0 = new Float32Array(sampleRate).fill(1.5); // above +1
    const ch1 = new Float32Array(sampleRate).fill(0.5);
    const buffer = makeAudioBuffer(sampleRate, 1, [ch0, ch1]);

    const wav = encodeTrimmedWav(buffer, 0, 500, 24_000);
    const view = new DataView(wav.buffer);

    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE');
    expect(String.fromCharCode(...wav.slice(12, 16))).toBe('fmt ');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(24_000);
    expect(view.getUint16(34, true)).toBe(16); // 16-bit
    // 0.5s at 24kHz = 12,000 samples * 2 bytes = 24,000 bytes
    expect(view.getUint32(40, true)).toBe(24_000);
    expect(wav.byteLength).toBe(44 + 24_000);
    // (1.5 + 0.5) / 2 = 1.0 -> clamped int16 max (0x7fff)
    expect(view.getInt16(44, true)).toBe(0x7fff);
  });

  it('caps encoded duration at MAX_SOUND_DURATION_MS', () => {
    const sampleRate = 24_000;
    const length = sampleRate * 15;
    const buffer = makeAudioBuffer(sampleRate, 15, [new Float32Array(length)]);

    const wav = encodeTrimmedWav(buffer, 1000, 14_000, 24_000);
    const view = new DataView(wav.buffer);
    const expectedSamples = (MAX_SOUND_DURATION_MS / 1000) * 24_000;
    expect(view.getUint32(40, true)).toBe(expectedSamples * 2);
  });

  it('keeps original compressed bytes when full clip fits within limits', async () => {
    const payload = new Uint8Array([1, 2, 3, 4]);
    const file = new File([payload], 'clip.mp3', { type: 'audio/mpeg' });
    const buffer = makeAudioBuffer(24_000, 2, [new Float32Array(48_000)]);

    const prepared = await prepareSoundUpload(file, buffer, 0, 2000);
    expect(prepared.mime).toBe('audio/mpeg');
    expect(Array.from(prepared.bytes)).toEqual([1, 2, 3, 4]);
    expect(prepared.durationMs).toBe(2000);
  });

  it('re-encodes to WAV when trimmed or oversized', async () => {
    const smallFile = new File([new Uint8Array([1, 2, 3])], 'clip.mp3', { type: 'audio/mpeg' });
    const buffer = makeAudioBuffer(24_000, 3, [new Float32Array(72_000)]);
    const trimmed = await prepareSoundUpload(smallFile, buffer, 500, 1500);
    expect(trimmed.mime).toBe('audio/wav');
    expect(trimmed.durationMs).toBe(1000);
    expect(String.fromCharCode(...trimmed.bytes.slice(0, 4))).toBe('RIFF');

    const bigFile = new File([new Uint8Array(MAX_RAW_UPLOAD_BYTES + 1)], 'big.mp3', {
      type: 'audio/mpeg',
    });
    const reencoded = await prepareSoundUpload(bigFile, buffer, 0, 3000);
    expect(reencoded.mime).toBe('audio/wav');
  });
});

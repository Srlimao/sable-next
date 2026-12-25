import { clamp } from '#lib/clamp.js';
import {
  isValidMxcUrl,
  MAX_FETCH_BYTES,
  MAX_SOUND_DURATION_MS,
  MAX_VOLUME,
} from './types';

type SinkAudioContext = AudioContext & { setSinkId?: (deviceId: string) => Promise<void> };

export const MAX_CONCURRENT_PLAYBACKS = 6;
const MAX_CACHED_BUFFERS = 48;

export interface SoundPlaybackOptions {
  playId: string;
  trimStartMs?: number;
  trimEndMs?: number;
  gain?: number;
  onEnded?: () => void;
}

export interface SoundPlaybackHandle {
  stop: () => void;
}

interface ActiveSource {
  playId: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
  stop: () => void;
}

export class SoundboardPlayer {
  #context: SinkAudioContext | undefined;
  #outputDevice = '';
  #sinkReady: Promise<void> = Promise.resolve();
  #stopGeneration = 0;
  #bufferCache = new Map<string, AudioBuffer>();
  #active = new Map<string, ActiveSource>();

  setOutputDevice(deviceId: string): void {
    this.#outputDevice = deviceId;
    if (this.#context) {
      this.#sinkReady = this.#applyOutputDevice(this.#context, deviceId);
    }
  }

  async #applyOutputDevice(context: SinkAudioContext, deviceId: string): Promise<void> {
    if (!context.setSinkId) return;
    try {
      await context.setSinkId(deviceId);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError' && deviceId !== '') {
        await context.setSinkId('').catch(() => {});
      }
    }
  }

  #ensureContext(): SinkAudioContext {
    if (this.#context && this.#context.state !== 'closed') return this.#context;
    const context: SinkAudioContext = new AudioContext();
    this.#context = context;
    if (this.#outputDevice) {
      this.#sinkReady = this.#applyOutputDevice(context, this.#outputDevice);
    }
    return context;
  }

  #rememberBuffer(url: string, buffer: AudioBuffer): void {
    if (this.#bufferCache.has(url)) {
      this.#bufferCache.delete(url);
    }
    this.#bufferCache.set(url, buffer);
    if (this.#bufferCache.size > MAX_CACHED_BUFFERS) {
      const oldest = this.#bufferCache.keys().next().value;
      if (oldest !== undefined) this.#bufferCache.delete(oldest);
    }
  }

  #getCachedBuffer(url: string): AudioBuffer | undefined {
    const existing = this.#bufferCache.get(url);
    if (!existing) return undefined;
    this.#bufferCache.delete(url);
    this.#bufferCache.set(url, existing);
    return existing;
  }

  evict(url: string): void {
    this.#bufferCache.delete(url);
  }

  get activeCount(): number {
    return this.#active.size;
  }

  async playFromUrl(
    url: string,
    fetchBytes: (url: string) => Promise<Uint8Array<ArrayBuffer>>,
    options: SoundPlaybackOptions
  ): Promise<SoundPlaybackHandle> {
    if (!isValidMxcUrl(url)) {
      options.onEnded?.();
      return { stop: () => {} };
    }
    if (this.#active.size >= MAX_CONCURRENT_PLAYBACKS) {
      const oldestKey = this.#active.keys().next().value;
      if (oldestKey !== undefined) this.#active.get(oldestKey)?.stop();
    }

    const generation = this.#stopGeneration;
    const context = this.#ensureContext();
    if (context.state !== 'running') {
      void context.resume().catch(() => {});
    }
    let buffer = this.#getCachedBuffer(url);
    if (!buffer) {
      const bytes = await fetchBytes(url);
      if (generation !== this.#stopGeneration) {
        options.onEnded?.();
        return { stop: () => {} };
      }
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_FETCH_BYTES) {
        options.onEnded?.();
        return { stop: () => {} };
      }
      buffer = await context.decodeAudioData(bytes.slice().buffer);
      if (generation !== this.#stopGeneration) {
        options.onEnded?.();
        return { stop: () => {} };
      }
      this.#rememberBuffer(url, buffer);
    }

    return this.playBuffer(buffer, options);
  }

  playBuffer(buffer: AudioBuffer, options: SoundPlaybackOptions): SoundPlaybackHandle {
    const generation = this.#stopGeneration;
    const context = this.#ensureContext();
    if (this.#active.size >= MAX_CONCURRENT_PLAYBACKS) {
      const oldestKey = this.#active.keys().next().value;
      if (oldestKey !== undefined) this.#active.get(oldestKey)?.stop();
    }

    const source = context.createBufferSource();
    source.buffer = buffer;
    const gainNode = context.createGain();
    gainNode.gain.value = clamp(options.gain ?? 1, 0, MAX_VOLUME * MAX_VOLUME);
    source.connect(gainNode).connect(context.destination);

    const startSec = clamp((options.trimStartMs ?? 0) / 1000, 0, Math.max(0, buffer.duration - 0.01));
    const requestedEndSec =
      options.trimEndMs !== undefined ? options.trimEndMs / 1000 : buffer.duration;
    const endSec = clamp(
      requestedEndSec,
      startSec + 0.01,
      Math.min(buffer.duration, startSec + MAX_SOUND_DURATION_MS / 1000)
    );
    const playDurationSec = Math.max(0.01, endSec - startSec);

    let finished = false;
    const cleanup = (): void => {
      if (finished) return;
      finished = true;
      this.#active.delete(options.playId);
      source.disconnect();
      gainNode.disconnect();
      options.onEnded?.();
    };

    const stop = (): void => {
      if (finished) return;
      try {
        source.stop();
      } catch {
        // Already stopped
      }
      cleanup();
    };

    source.addEventListener('ended', cleanup, { once: true });
    this.#active.set(options.playId, { playId: options.playId, source, gain: gainNode, stop });

    const startPlayback = (): void => {
      if (finished || generation !== this.#stopGeneration) {
        cleanup();
        return;
      }
      try {
        source.start(0, startSec, playDurationSec);
      } catch {
        cleanup();
      }
    };

    const ready = Promise.all([
      this.#sinkReady,
      context.state === 'running' ? Promise.resolve() : context.resume(),
    ]);
    void ready.then(startPlayback, cleanup);

    return { stop };
  }

  stop(playId: string): void {
    this.#active.get(playId)?.stop();
  }

  stopAll(): void {
    this.#stopGeneration += 1;
    for (const active of [...this.#active.values()]) {
      active.stop();
    }
  }

  dispose(): void {
    this.stopAll();
    this.#bufferCache.clear();
    const current = this.#context;
    this.#context = undefined;
    this.#sinkReady = Promise.resolve();
    if (current && current.state !== 'closed') {
      void current.close().catch(() => {});
    }
  }
}

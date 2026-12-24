import { clamp } from '#lib/clamp.js';
import { isRecord } from '#lib/guards.js';

export const SOUNDBOARD_EVENT_TYPE = 'moe.sable.soundboard.sound';
export const SOUNDBOARD_TOPIC = 'sable.soundboard.v1';

export const MAX_SOUND_NAME_LENGTH = 32;
export const MAX_SOUND_DURATION_MS = 10_000;
export const MAX_RAW_UPLOAD_BYTES = 2 * 1024 * 1024;
export const MAX_DECODE_INPUT_BYTES = 10 * 1024 * 1024;
export const MAX_FETCH_BYTES = 5 * 1024 * 1024;

export const MIN_VOLUME = 0;
export const MAX_VOLUME = 2;
export const DEFAULT_VOLUME = 1;

const MXC_URL_PATTERN = /^mxc:\/\/[^/\s]+\/[^/\s]+$/;

export interface SoundboardSound {
  id: string;
  spaceId: string;
  name: string;
  url: string;
  emoji: string | null;
  volume: number;
  durationMs: number;
  trimStartMs: number;
  trimEndMs: number;
  mime: string;
  size: number;
  addedBy: string | null;
  addedAt: number | null;
}

export interface SoundboardDraft {
  name: string;
  url: string;
  emoji: string | null;
  volume: number;
  durationMs: number;
  trimStartMs: number;
  trimEndMs: number;
  mime: string;
  size: number;
}

export interface ActiveSoundPlayback {
  playId: string;
  soundId: string;
  name: string;
  emoji: string | null;
  senderIdentity: string;
  senderUserId: string | null;
  startedAt: number;
  durationMs: number;
}

export type SoundboardPacket =
  | {
      v: 1;
      type: 'play';
      playId: string;
      soundId: string;
      spaceId: string;
      name: string;
      emoji: string | null;
      url: string;
      volume: number;
      trimStartMs: number;
      trimEndMs: number;
    }
  | {
      v: 1;
      type: 'catalog_updated';
      spaceId: string;
    };

export function isValidMxcUrl(url: unknown): url is string {
  return typeof url === 'string' && MXC_URL_PATTERN.test(url);
}

export function normalizeSoundName(raw: string): string {
  const collapsed = raw.trim().replaceAll(/\s+/g, ' ');
  return collapsed.slice(0, MAX_SOUND_NAME_LENGTH);
}

function normalizeVolume(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_VOLUME;
  return clamp(raw, MIN_VOLUME, MAX_VOLUME);
}

function normalizeEmoji(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 && trimmed.length <= 16 ? trimmed : null;
}

function finiteNonNegative(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return null;
  return raw;
}

export function normalizeTrimWindow(
  durationMs: number,
  rawStart: unknown,
  rawEnd: unknown
): { trimStartMs: number; trimEndMs: number } {
  const safeDuration =
    Number.isFinite(durationMs) && durationMs > 0
      ? Math.min(durationMs, Math.max(durationMs, MAX_SOUND_DURATION_MS))
      : MAX_SOUND_DURATION_MS;
  const start = clamp(finiteNonNegative(rawStart) ?? 0, 0, Math.max(0, safeDuration - 1));
  const rawEndValue = finiteNonNegative(rawEnd) ?? safeDuration;
  const maxEnd = Math.min(safeDuration, start + MAX_SOUND_DURATION_MS);
  const end = clamp(rawEndValue, start + 1, maxEnd);
  return {
    trimStartMs: Math.round(start),
    trimEndMs: Math.round(end),
  };
}

export function parseSoundStateEvent(spaceId: string, rawEvent: unknown): SoundboardSound | null {
  if (!isRecord(rawEvent)) return null;
  if (rawEvent.type !== SOUNDBOARD_EVENT_TYPE) return null;
  const stateKey = rawEvent.state_key;
  if (typeof stateKey !== 'string' || stateKey.trim() === '') return null;
  const content = rawEvent.content;
  if (!isRecord(content) || Object.keys(content).length === 0) return null;
  if (!isValidMxcUrl(content.url)) return null;

  const rawName = typeof content.name === 'string' ? normalizeSoundName(content.name) : '';
  if (rawName === '') return null;

  const rawDuration = finiteNonNegative(content.duration_ms);
  const durationMs =
    rawDuration !== null && rawDuration > 0 ? Math.round(rawDuration) : MAX_SOUND_DURATION_MS;
  const { trimStartMs, trimEndMs } = normalizeTrimWindow(
    durationMs,
    content.trim_start_ms,
    content.trim_end_ms
  );

  return {
    id: stateKey,
    spaceId,
    name: rawName,
    url: content.url,
    emoji: normalizeEmoji(content.emoji),
    volume: normalizeVolume(content.volume),
    durationMs,
    trimStartMs,
    trimEndMs,
    mime: typeof content.mime === 'string' && content.mime ? content.mime : 'audio/wav',
    size: Math.round(finiteNonNegative(content.size) ?? 0),
    addedBy: typeof rawEvent.sender === 'string' ? rawEvent.sender : null,
    addedAt:
      typeof rawEvent.origin_server_ts === 'number' && Number.isFinite(rawEvent.origin_server_ts)
        ? rawEvent.origin_server_ts
        : null,
  };
}

export function serializeSoundContent(draft: SoundboardDraft): Record<string, unknown> {
  if (!isValidMxcUrl(draft.url)) {
    throw new Error('Sound URL must be a valid mxc:// URI');
  }
  const name = normalizeSoundName(draft.name);
  if (name === '') {
    throw new Error('Sound name is required');
  }
  const durationMs = Math.max(1, Math.round(draft.durationMs));
  const { trimStartMs, trimEndMs } = normalizeTrimWindow(
    durationMs,
    draft.trimStartMs,
    draft.trimEndMs
  );
  return {
    v: 1,
    name,
    url: draft.url,
    emoji: normalizeEmoji(draft.emoji),
    volume: normalizeVolume(draft.volume),
    duration_ms: durationMs,
    trim_start_ms: trimStartMs,
    trim_end_ms: trimEndMs,
    mime: draft.mime || 'audio/wav',
    size: Math.max(0, Math.round(draft.size)),
  };
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function encodeSoundboardPacket(packet: SoundboardPacket): Uint8Array {
  return textEncoder.encode(JSON.stringify(packet));
}

export function decodeSoundboardPacket(payload: Uint8Array): SoundboardPacket | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(payload));
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.v !== 1) return null;

  if (parsed.type === 'catalog_updated') {
    if (typeof parsed.spaceId !== 'string' || parsed.spaceId === '') return null;
    return {
      v: 1,
      type: 'catalog_updated',
      spaceId: parsed.spaceId,
    };
  }

  if (parsed.type === 'play') {
    if (
      typeof parsed.playId !== 'string' ||
      parsed.playId === '' ||
      typeof parsed.soundId !== 'string' ||
      parsed.soundId === '' ||
      typeof parsed.spaceId !== 'string' ||
      typeof parsed.name !== 'string' ||
      !isValidMxcUrl(parsed.url)
    ) {
      return null;
    }
    const name = normalizeSoundName(parsed.name);
    if (name === '') return null;

    const start = Math.round(finiteNonNegative(parsed.trimStartMs) ?? 0);
    const rawEnd = finiteNonNegative(parsed.trimEndMs);
    const end =
      rawEnd !== null && rawEnd > start
        ? Math.round(Math.min(rawEnd, start + MAX_SOUND_DURATION_MS))
        : start + MAX_SOUND_DURATION_MS;

    return {
      v: 1,
      type: 'play',
      playId: parsed.playId.slice(0, 80),
      soundId: parsed.soundId.slice(0, 128),
      spaceId: parsed.spaceId,
      name,
      emoji: normalizeEmoji(parsed.emoji),
      url: parsed.url,
      volume: normalizeVolume(parsed.volume),
      trimStartMs: start,
      trimEndMs: end,
    };
  }

  return null;
}

export function formatSoundDuration(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;
  return `${seconds.toFixed(1)}s`;
}

export function suggestedSoundName(filename: string): string {
  const withoutExt = filename.replace(/\.[^./\\]+$/, '');
  const spaced = withoutExt.replaceAll(/[_-]+/g, ' ');
  return normalizeSoundName(spaced);
}

import { isRecord } from '#lib/guards.js';

export const MUSIC_STATE_EVENT_TYPE = 'moe.sable.music.state';
export const MUSIC_ACTION_EVENT_TYPE = 'moe.sable.music.action';
export const MUSIC_SEARCH_EVENT_TYPE = 'moe.sable.music.search_results';

export type MusicPlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'disconnected';
export type MusicLoopMode = 'off' | 'track' | 'queue';

export interface MusicTrack {
  id: string;
  videoId: string;
  title: string;
  author: string | null;
  durationMs: number | null;
  thumbnailUrl: string;
  webpageUrl: string;
  isLive: boolean;
  addedBy: string;
}

export interface MusicState {
  botUserId: string | null;
  sessionId: string;
  voiceRoomId: string;
  hostUserId: string | null;
  locked: boolean;
  status: MusicPlaybackStatus;
  loopMode: MusicLoopMode;
  shuffled: boolean;
  autoDj: boolean;
  positionMs: number;
  sentAtMs: number;
  current: MusicTrack | null;
  queue: MusicTrack[];
  originServerTs: number;
  lastEventId: string | null;
}

export interface MusicSearchResult {
  videoId: string;
  title: string;
  author: string | null;
  durationMs: number | null;
  thumbnailUrl: string;
  webpageUrl: string;
  isLive: boolean;
}

export interface MusicSearchResultsEvent {
  requestId: string;
  requestedBy: string;
  query: string;
  results: MusicSearchResult[];
}

export type MusicActionKind =
  | 'enqueue'
  | 'play'
  | 'pause'
  | 'skip'
  | 'seek'
  | 'remove'
  | 'move'
  | 'play_item'
  | 'shuffle'
  | 'loop'
  | 'lock'
  | 'clear'
  | 'auto_dj'
  | 'sync'
  | 'stop'
  | 'search';

export interface MusicActionPayload {
  v: 1;
  action: MusicActionKind;
  query?: string;
  videoId?: string;
  itemId?: string;
  targetIndex?: number;
  positionMs?: number;
  loopMode?: MusicLoopMode;
  locked?: boolean;
  autoDj?: boolean;
  requestId?: string;
}

const VALID_STATUS = new Set<string>(['idle', 'loading', 'playing', 'paused', 'disconnected']);
const VALID_LOOP = new Set<string>(['off', 'track', 'queue']);

export function emptyMusicState(): MusicState {
  return {
    botUserId: null,
    sessionId: '',
    voiceRoomId: '',
    hostUserId: null,
    locked: false,
    status: 'idle',
    loopMode: 'off',
    shuffled: false,
    autoDj: false,
    positionMs: 0,
    sentAtMs: 0,
    current: null,
    queue: [],
    originServerTs: 0,
    lastEventId: null,
  };
}

function parseTrack(value: unknown): MusicTrack | null {
  if (!isRecord(value)) return null;
  const { id, videoId, title, author, durationMs, thumbnailUrl, webpageUrl, isLive, addedBy } =
    value;
  if (
    typeof id !== 'string' ||
    id === '' ||
    typeof videoId !== 'string' ||
    videoId === '' ||
    typeof title !== 'string' ||
    typeof thumbnailUrl !== 'string' ||
    typeof webpageUrl !== 'string' ||
    typeof addedBy !== 'string'
  ) {
    return null;
  }
  return {
    id,
    videoId,
    title,
    author: typeof author === 'string' && author !== '' ? author : null,
    durationMs:
      typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0
        ? Math.round(durationMs)
        : null,
    thumbnailUrl,
    webpageUrl,
    isLive: isLive === true,
    addedBy,
  };
}

export function parseMusicStateEvent(raw: unknown): MusicState | null {
  if (!isRecord(raw)) return null;
  const { event_id: eventId, origin_server_ts: originServerTs, content } = raw;
  if (
    typeof eventId !== 'string' ||
    eventId === '' ||
    typeof originServerTs !== 'number' ||
    !Number.isFinite(originServerTs) ||
    !isRecord(content)
  ) {
    return null;
  }
  const {
    v,
    botUserId,
    sessionId,
    voiceRoomId,
    hostUserId,
    locked,
    status,
    loopMode,
    shuffled,
    autoDj,
    positionMs,
    sentAtMs,
    current,
    queue,
  } = content;

  if (
    v !== 1 ||
    typeof botUserId !== 'string' ||
    botUserId === '' ||
    typeof sessionId !== 'string' ||
    typeof voiceRoomId !== 'string' ||
    typeof locked !== 'boolean' ||
    typeof status !== 'string' ||
    !VALID_STATUS.has(status) ||
    typeof loopMode !== 'string' ||
    !VALID_LOOP.has(loopMode) ||
    typeof positionMs !== 'number' ||
    !Number.isFinite(positionMs) ||
    typeof sentAtMs !== 'number' ||
    !Number.isFinite(sentAtMs) ||
    !Array.isArray(queue)
  ) {
    return null;
  }

  const parsedCurrent = current === null || current === undefined ? null : parseTrack(current);
  if (current !== null && current !== undefined && parsedCurrent === null) return null;

  const parsedQueue: MusicTrack[] = [];
  for (const entry of queue) {
    const parsed = parseTrack(entry);
    if (parsed !== null) parsedQueue.push(parsed);
  }

  return {
    botUserId,
    sessionId,
    voiceRoomId,
    hostUserId: typeof hostUserId === 'string' && hostUserId !== '' ? hostUserId : null,
    locked,
    status: status as MusicPlaybackStatus,
    loopMode: loopMode as MusicLoopMode,
    shuffled: shuffled === true,
    autoDj: autoDj === true,
    positionMs: Math.max(0, Math.round(positionMs)),
    sentAtMs: Math.max(0, Math.round(sentAtMs)),
    current: parsedCurrent,
    queue: parsedQueue,
    originServerTs,
    lastEventId: eventId,
  };
}

export function parseMusicSearchResultsEvent(raw: unknown): MusicSearchResultsEvent | null {
  if (!isRecord(raw) || !isRecord(raw.content)) return null;
  const { v, requestId, requestedBy, query, results } = raw.content;
  if (
    v !== 1 ||
    typeof requestId !== 'string' ||
    typeof requestedBy !== 'string' ||
    typeof query !== 'string' ||
    !Array.isArray(results)
  ) {
    return null;
  }
  const parsed: MusicSearchResult[] = [];
  for (const entry of results) {
    if (!isRecord(entry)) continue;
    const { videoId, title, author, durationMs, thumbnailUrl, webpageUrl, isLive } = entry;
    if (
      typeof videoId !== 'string' ||
      videoId === '' ||
      typeof title !== 'string' ||
      typeof thumbnailUrl !== 'string' ||
      typeof webpageUrl !== 'string'
    ) {
      continue;
    }
    parsed.push({
      videoId,
      title,
      author: typeof author === 'string' && author !== '' ? author : null,
      durationMs:
        typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0
          ? Math.round(durationMs)
          : null,
      thumbnailUrl,
      webpageUrl,
      isLive: isLive === true,
    });
  }
  return { requestId, requestedBy, query, results: parsed };
}

export function expectedPositionMs(
  state: Pick<MusicState, 'status' | 'positionMs' | 'sentAtMs' | 'current'>,
  nowMs = Date.now()
): number {
  const base = Math.max(0, state.positionMs);
  if (state.status !== 'playing' || state.sentAtMs <= 0) return base;
  const elapsed = Math.max(0, nowMs - state.sentAtMs);
  const pos = base + elapsed;
  const duration = state.current?.durationMs;
  return duration !== null && duration !== undefined ? Math.min(pos, duration) : pos;
}

export function canControlMusic(
  state: Pick<MusicState, 'locked' | 'hostUserId'>,
  userId: string,
  isModerator: boolean
): boolean {
  if (!state.locked || isModerator) return true;
  return state.hostUserId === null || state.hostUserId === userId;
}

export function canToggleMusicLock(
  state: Pick<MusicState, 'hostUserId'>,
  userId: string,
  isModerator: boolean
): boolean {
  return isModerator || state.hostUserId === null || state.hostUserId === userId;
}

export function formatTrackDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '--:--';
  const totalSecs = Math.floor(ms / 1000);
  const hours = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

import type { ProfileFieldView, ProfileView } from '#src/generated/protocol';
import {
  ACTIVITY_PROFILE_FIELD,
  MAX_STATUS_TEXT_BYTES,
  truncateUtf8,
} from '#lib/profile/fields.js';
import {
  ACTIVITY_KINDS,
  type ActivityKind,
  type ActivitySource,
  type RichActivity,
} from '#lib/platform/rich-status-types.js';
import type { PresenceEntry } from './presence.svelte.js';

import { lookupKnownGameByName } from '#lib/platform/known-games.js';

const KIND_PREFIXES: ReadonlyArray<readonly [kind: ActivityKind, prefix: string]> = [
  ['playing', 'Playing '],
  ['listening', 'Listening to '],
  ['watching', 'Watching '],
  ['streaming', 'Streaming '],
  ['competing', 'Competing in '],
];

const DETAILS_SEPARATOR = ' — ';
const VALID_SOURCES = new Set<ActivitySource>(['steam', 'detected', 'custom', 'manual']);

function prefixForKind(kind: ActivityKind): string {
  return KIND_PREFIXES.find(([entry]) => entry === kind)?.[1] ?? 'Playing ';
}

export function formatActivityStatusMessage(activity: RichActivity): string {
  const name = activity.name.trim();
  if (!name) return '';
  const prefix = prefixForKind(activity.kind);
  const details = activity.details?.trim();
  const full = details ? `${prefix}${name}${DETAILS_SEPARATOR}${details}` : `${prefix}${name}`;
  return truncateUtf8(full, MAX_STATUS_TEXT_BYTES);
}

export function parseActivityFromStatusMessage(
  statusMessage: string | null | undefined
): RichActivity | null {
  const trimmed = statusMessage?.trim();
  if (!trimmed) return null;
  for (const [kind, prefix] of KIND_PREFIXES) {
    if (!trimmed.startsWith(prefix)) continue;
    const rest = trimmed.slice(prefix.length).trim();
    if (!rest) return null;
    const sepIdx = rest.indexOf(DETAILS_SEPARATOR);
    const name = (sepIdx === -1 ? rest : rest.slice(0, sepIdx)).trim();
    if (!name) return null;
    const details = sepIdx === -1 ? null : rest.slice(sepIdx + DETAILS_SEPARATOR.length).trim() || null;
    const known = lookupKnownGameByName(name);
    return {
      kind,
      name,
      details,
      source: 'detected',
      steamAppId: known?.steamAppId ?? null,
      startedAt: null,
    };
  }
  return null;
}

export function parseActivityProfileField(
  extra: readonly ProfileFieldView[] | null | undefined
): RichActivity | null {
  const field = extra?.find((entry) => entry.key === ACTIVITY_PROFILE_FIELD);
  if (!field) return null;
  try {
    const parsed: unknown = JSON.parse(field.value);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const obj = parsed as Record<string, unknown>;
    const rawKind = obj.type ?? obj.kind;
    if (typeof rawKind !== 'string' || !ACTIVITY_KINDS.includes(rawKind as ActivityKind)) {
      return null;
    }
    if (typeof obj.name !== 'string' || !obj.name.trim()) return null;
    const name = obj.name.trim();
    const details =
      typeof obj.details === 'string' && obj.details.trim() ? obj.details.trim() : null;
    const source =
      typeof obj.source === 'string' && VALID_SOURCES.has(obj.source as ActivitySource)
        ? (obj.source as ActivitySource)
        : undefined;
    const rawAppId = obj.steam_app_id;
    const steamAppId =
      typeof rawAppId === 'number' && Number.isInteger(rawAppId) && rawAppId > 0
        ? rawAppId
        : (lookupKnownGameByName(name)?.steamAppId ?? null);
    const rawStartedAt = obj.started_at;
    const startedAt =
      typeof rawStartedAt === 'number' && Number.isFinite(rawStartedAt) && rawStartedAt > 0
        ? rawStartedAt
        : null;
    return {
      kind: rawKind as ActivityKind,
      name,
      details,
      source,
      steamAppId,
      startedAt,
    };
  } catch {
    return null;
  }
}

export function serializeActivityProfileField(
  activity: RichActivity | null
): Record<string, unknown> | null {
  if (!activity || !activity.name.trim()) return null;
  const payload: Record<string, unknown> = {
    type: activity.kind,
    name: activity.name.trim(),
  };
  if (activity.details?.trim()) payload.details = activity.details.trim();
  if (activity.source) payload.source = activity.source;
  if (typeof activity.steamAppId === 'number' && activity.steamAppId > 0) {
    payload.steam_app_id = activity.steamAppId;
  }
  if (typeof activity.startedAt === 'number' && Number.isFinite(activity.startedAt) && activity.startedAt > 0) {
    payload.started_at = Math.floor(activity.startedAt);
  }
  return payload;
}

export function resolveUserActivity(params: {
  userId: string;
  profile: Pick<ProfileView, 'extra'> | null | undefined;
  presence: Pick<PresenceEntry, 'presence' | 'statusMessage' | 'activityStartedAt'> | null | undefined;
  selfUserId?: string | null;
  localActivity?: RichActivity | null;
}): RichActivity | null {
  const { userId, profile, presence, selfUserId, localActivity } = params;
  if (userId && selfUserId && userId === selfUserId && localActivity) {
    return localActivity;
  }
  if (presence?.presence === 'offline') return null;

  const fromPresence = parseActivityFromStatusMessage(presence?.statusMessage);
  if (!fromPresence) return null;

  const fromProfile = parseActivityProfileField(profile?.extra);
  if (fromProfile && fromProfile.name.toLowerCase() === fromPresence.name.toLowerCase()) {
    return {
      kind: fromProfile.kind,
      name: fromProfile.name,
      details: fromProfile.details ?? fromPresence.details ?? null,
      source: fromProfile.source ?? fromPresence.source,
      steamAppId: fromProfile.steamAppId ?? fromPresence.steamAppId ?? null,
      startedAt: fromProfile.startedAt ?? presence?.activityStartedAt ?? null,
    };
  }

  return {
    ...fromPresence,
    startedAt: presence?.activityStartedAt ?? null,
  };
}

export function formatElapsedActivity(startedAt: number | null | undefined, now: number): string | null {
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt) || startedAt <= 0) return null;
  const diffSec = Math.floor((now - startedAt) / 1000);
  if (diffSec < 0) return null;
  const hours = Math.floor(diffSec / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

export function activityVerbKey(kind: ActivityKind): string {
  return `richStatus.verb.${kind}`;
}

export function activityEyebrowKey(activity: RichActivity): string {
  if (activity.kind === 'playing' && (activity.source === 'steam' || activity.steamAppId)) {
    return 'richStatus.eyebrow.playingSteam';
  }
  return `richStatus.eyebrow.${activity.kind}`;
}

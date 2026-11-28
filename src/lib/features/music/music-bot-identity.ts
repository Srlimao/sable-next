const STORAGE_KEY = 'sable-known-music-bots';

let hydrated = false;
const knownBotIds = new Set<string>();

function loadRemembered(): void {
  if (hydrated) return;
  hydrated = true;
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (typeof entry === 'string' && entry) knownBotIds.add(entry);
      }
    }
  } catch {
    // Ignore storage read errors in restricted environments.
  }
}

export function defaultMusicBotUserId(ownUserId: string | null | undefined): string | null {
  if (!ownUserId || !ownUserId.startsWith('@')) return null;
  const colon = ownUserId.indexOf(':');
  if (colon <= 0) return null;
  const server = ownUserId.slice(colon + 1).trim();
  return server ? `@music:${server}` : null;
}

export function rememberMusicBotUserId(userId: string | null | undefined): void {
  loadRemembered();
  if (!userId || knownBotIds.has(userId)) return;
  knownBotIds.add(userId);
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...knownBotIds]));
  } catch {
    // Ignore storage quota errors.
  }
}

export function clearRememberedMusicBots(): void {
  knownBotIds.clear();
  hydrated = false;
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function isMusicBotUserId(
  userId: string,
  knownBotUserId?: string | null,
  ownUserId?: string | null
): boolean {
  loadRemembered();
  if (knownBotUserId && userId === knownBotUserId) return true;
  if (knownBotIds.has(userId)) return true;
  const fallback = defaultMusicBotUserId(ownUserId);
  return fallback !== null && userId === fallback;
}

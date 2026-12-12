export const ACTIVITY_KINDS = [
  'playing',
  'listening',
  'watching',
  'streaming',
  'competing',
] as const;

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export type ActivitySource = 'steam' | 'detected' | 'custom' | 'manual';

export interface RichActivity {
  kind: ActivityKind;
  name: string;
  details?: string | null;
  source?: ActivitySource;
  steamAppId?: number | null;
  startedAt?: number | null;
}

export interface RichStatusCustomApp {
  exe: string;
  label: string;
  enabled: boolean;
}

export interface RichStatusConfig {
  enabled: boolean;
  customApps: RichStatusCustomApp[];
  hiddenGames: string[];
}

export interface RichStatusRunningApp {
  exe: string;
  exePath: string;
  title: string;
  pid: number;
  foreground: boolean;
}

const INVALID_EXE_CHARS = /[<>:"|?*]/;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) < 0x20) return true;
  }
  return false;
}

export function normalizeActivityExe(raw: string): string {
  const trimmed = raw.trim().replace(/^["']|["']$/g, '');
  if (!trimmed) return '';
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    const parts = trimmed.split(/[/\\]/);
    const base = (parts.at(-1) ?? '').trim();
    if (!base || base === '.' || base === '..' || INVALID_EXE_CHARS.test(base) || hasControlChar(base)) {
      return '';
    }
    return base.toLowerCase();
  }
  if (trimmed === '.' || trimmed === '..' || INVALID_EXE_CHARS.test(trimmed) || hasControlChar(trimmed)) {
    return '';
  }
  return trimmed.toLowerCase();
}

export function parseRichStatusCustomApps(raw: string): RichStatusCustomApp[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const apps: RichStatusCustomApp[] = [];
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null) continue;
      const entry = item as Record<string, unknown>;
      if (typeof entry.exe !== 'string') continue;
      const exe = normalizeActivityExe(entry.exe);
      if (!exe || seen.has(exe)) continue;
      seen.add(exe);
      const label =
        typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim().slice(0, 120) : exe;
      apps.push({ exe, label, enabled: entry.enabled !== false });
    }
    return apps;
  } catch {
    return [];
  }
}

export function parseRichStatusHiddenGames(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const names: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      const key = trimmed.toLowerCase();
      if (!trimmed || seen.has(key)) continue;
      seen.add(key);
      names.push(trimmed);
    }
    return names;
  } catch {
    return [];
  }
}

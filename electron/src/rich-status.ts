import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  STEAM_IGNORED_APP_IDS,
  matchKnownGame,
} from '../../src/lib/platform/known-games';
import {
  normalizeActivityExe,
  type RichActivity,
  type RichStatusConfig,
  type RichStatusCustomApp,
  type RichStatusRunningApp,
} from '../../src/lib/platform/rich-status-types';
import { resolveSteamAppNameFromDisk } from './steam-vdf';

export interface SteamSnapshot {
  runningAppId: number;
  runningAppName: string | null;
  steamPath: string | null;
}

export interface RichStatusSnapshot {
  steam: SteamSnapshot | null;
  windows: RichStatusRunningApp[];
}

export interface RichStatusNativeModule {
  get_rich_status_snapshot?: () => string;
  getRichStatusSnapshot?: () => string;
}

export interface RichStatusDeps {
  platform?: string;
  pollMs?: number;
  loadNative?: () => RichStatusNativeModule;
  readSteamAppName?: (steamPath: string, appId: number) => string | null;
  readLinuxSnapshot?: () => RichStatusSnapshot;
  now?: () => number;
  onChange: (activity: RichActivity | null) => void;
}

const DEFAULT_CONFIG: RichStatusConfig = { enabled: false, customApps: [], hiddenGames: [] };

export function sanitizeRichStatusConfig(raw: unknown): RichStatusConfig | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const customApps: RichStatusCustomApp[] = [];
  const seenExes = new Set<string>();
  for (const item of Array.isArray(obj.customApps) ? obj.customApps : []) {
    if (typeof item !== 'object' || item === null) continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.exe !== 'string') continue;
    const exe = normalizeActivityExe(entry.exe);
    if (!exe || seenExes.has(exe)) continue;
    seenExes.add(exe);
    const label =
      typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim().slice(0, 120) : exe;
    customApps.push({ exe, label, enabled: entry.enabled !== false });
  }
  const hiddenGames: string[] = [];
  const seenHidden = new Set<string>();
  for (const item of Array.isArray(obj.hiddenGames) ? obj.hiddenGames : []) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seenHidden.has(key)) continue;
    seenHidden.add(key);
    hiddenGames.push(trimmed);
  }
  return { enabled: obj.enabled === true, customApps, hiddenGames };
}

function defaultLinuxSnapshot(): RichStatusSnapshot {
  const windows: RichStatusRunningApp[] = [];
  let steamAppId = 0;
  try {
    for (const entry of readdirSync('/proc')) {
      if (!/^\d+$/.test(entry)) continue;
      const pid = Number(entry);
      try {
        const comm = readFileSync(`/proc/${entry}/comm`, 'utf8').trim();
        if (!comm) continue;
        const exe = comm.toLowerCase();
        windows.push({ exe, exePath: comm, title: comm, pid, foreground: false });
        if (steamAppId === 0) {
          const environ = readFileSync(`/proc/${entry}/environ`, 'utf8');
          for (const pair of environ.split('\0')) {
            if (pair.startsWith('SteamAppId=') || pair.startsWith('STEAM_APP_ID=')) {
              const id = Number(pair.slice(pair.indexOf('=') + 1));
              if (Number.isInteger(id) && id > 0) {
                steamAppId = id;
                break;
              }
            }
          }
        }
      } catch {
        // Process exited or unreadable /proc/<pid>
      }
    }
  } catch {
    return { steam: null, windows: [] };
  }
  const steamCandidates = [join(homedir(), '.local', 'share', 'Steam'), join(homedir(), '.steam', 'steam')];
  const steamPath = steamCandidates.find((p) => existsSync(p)) ?? null;
  return {
    steam: steamAppId > 0 || steamPath ? { runningAppId: steamAppId, runningAppName: null, steamPath } : null,
    windows,
  };
}

function identityKey(activity: RichActivity | null): string {
  if (!activity) return '';
  return `${activity.kind}:${activity.name.toLowerCase()}:${activity.steamAppId ?? ''}`;
}

export class RichStatusManager {
  readonly #platform: string;
  readonly #pollMs: number;
  readonly #loadNative: () => RichStatusNativeModule;
  readonly #readSteamAppName: (steamPath: string, appId: number) => string | null;
  readonly #readLinuxSnapshot: () => RichStatusSnapshot;
  readonly #now: () => number;
  readonly #onChange: (activity: RichActivity | null) => void;

  #native: RichStatusNativeModule | null | undefined;
  #timer: ReturnType<typeof setInterval> | undefined;
  #config: RichStatusConfig = DEFAULT_CONFIG;
  #current: RichActivity | null = null;
  #steamNameCache = new Map<number, string>();

  constructor(deps: RichStatusDeps) {
    this.#platform = deps.platform ?? process.platform;
    this.#pollMs = deps.pollMs ?? 5000;
    this.#loadNative =
      deps.loadNative ??
      (() => createRequire(join(__dirname, 'main.cjs'))(join(__dirname, 'sable_node.node')) as RichStatusNativeModule);
    this.#readSteamAppName = deps.readSteamAppName ?? resolveSteamAppNameFromDisk;
    this.#readLinuxSnapshot = deps.readLinuxSnapshot ?? defaultLinuxSnapshot;
    this.#now = deps.now ?? (() => Date.now());
    this.#onChange = deps.onChange;
  }

  get available(): boolean {
    return this.#platform === 'win32' || this.#platform === 'linux';
  }

  updateConfig(config: RichStatusConfig): void {
    this.#config = config;
    if (!this.available || !config.enabled) {
      this.#clearTimer();
      this.#setCurrent(null);
      return;
    }
    this.tick();
    if (!this.#timer) {
      this.#timer = setInterval(() => this.tick(), this.#pollMs);
    }
  }

  getCurrent(): RichActivity | null {
    return this.#current;
  }

  listRunningApps(): RichStatusRunningApp[] {
    if (!this.available) return [];
    const seen = new Set<string>();
    const out: RichStatusRunningApp[] = [];
    for (const win of this.#readSnapshot().windows) {
      if (seen.has(win.exe)) continue;
      seen.add(win.exe);
      out.push(win);
    }
    return out;
  }

  tick(): void {
    if (!this.available || !this.#config.enabled) {
      this.#setCurrent(null);
      return;
    }
    const detected = this.#detect(this.#readSnapshot());
    if (!detected) {
      this.#setCurrent(null);
      return;
    }
    const same = identityKey(detected) === identityKey(this.#current);
    const next: RichActivity = {
      ...detected,
      startedAt: same && this.#current?.startedAt ? this.#current.startedAt : this.#now(),
    };
    this.#setCurrent(next);
  }

  stop(): void {
    this.#clearTimer();
    this.#setCurrent(null);
  }

  #clearTimer(): void {
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
  }

  #setCurrent(next: RichActivity | null): void {
    const prev = this.#current;
    const changed =
      identityKey(prev) !== identityKey(next) || (prev?.details ?? null) !== (next?.details ?? null);
    this.#current = next;
    if (changed) this.#onChange(next);
  }

  #readSnapshot(): RichStatusSnapshot {
    if (this.#platform === 'linux') return this.#readLinuxSnapshot();
    if (this.#platform !== 'win32') return { steam: null, windows: [] };
    try {
      this.#native ??= this.#loadNative();
      const fn = this.#native.getRichStatusSnapshot ?? this.#native.get_rich_status_snapshot;
      if (!fn) return { steam: null, windows: [] };
      const parsed = JSON.parse(fn()) as Partial<RichStatusSnapshot>;
      return {
        steam: parsed.steam ?? null,
        windows: Array.isArray(parsed.windows) ? parsed.windows : [],
      };
    } catch {
      return { steam: null, windows: [] };
    }
  }

  #resolveSteamName(steam: SteamSnapshot, windows: readonly RichStatusRunningApp[]): string | null {
    const appId = steam.runningAppId;
    const direct = steam.runningAppName?.trim();
    if (direct) {
      this.#steamNameCache.set(appId, direct);
      return direct;
    }
    const cached = this.#steamNameCache.get(appId);
    if (cached) return cached;
    if (steam.steamPath) {
      const disk = this.#readSteamAppName(steam.steamPath, appId)?.trim();
      if (disk) {
        this.#steamNameCache.set(appId, disk);
        return disk;
      }
    }
    const steamWin = windows.find((w) => w.exePath.toLowerCase().includes('steamapps'));
    return steamWin?.title.trim() || null;
  }

  #detect(snapshot: RichStatusSnapshot): RichActivity | null {
    const hidden = new Set(this.#config.hiddenGames.map((g) => g.toLowerCase()));
    const prevName = this.#current?.name.toLowerCase();

    const customMatch = this.#pickBest(
      snapshot.windows.flatMap((win) => {
        const custom = this.#config.customApps.find(
          (app) => app.enabled && app.exe.toLowerCase() === win.exe.toLowerCase()
        );
        return custom ? [{ win, name: custom.label }] : [];
      }),
      prevName
    );
    if (customMatch) {
      return { kind: 'playing', name: customMatch.name, source: 'custom', steamAppId: null };
    }

    const steam = snapshot.steam;
    if (steam && steam.runningAppId > 0 && !STEAM_IGNORED_APP_IDS.has(steam.runningAppId)) {
      const resolved = this.#resolveSteamName(steam, snapshot.windows) ?? `Steam App ${steam.runningAppId}`;
      if (!hidden.has(resolved.toLowerCase())) {
        return { kind: 'playing', name: resolved, source: 'steam', steamAppId: steam.runningAppId };
      }
    }

    const knownMatch = this.#pickBest(
      snapshot.windows.flatMap((win) => {
        const game = matchKnownGame(win);
        if (!game || hidden.has(game.name.toLowerCase())) return [];
        return [{ win, name: game.name, steamAppId: game.steamAppId ?? null }];
      }),
      prevName
    );
    if (knownMatch) {
      return {
        kind: 'playing',
        name: knownMatch.name,
        source: 'detected',
        steamAppId: knownMatch.steamAppId,
      };
    }

    return null;
  }

  #pickBest<T extends { win: RichStatusRunningApp; name: string }>(
    matches: T[],
    prevName: string | undefined
  ): T | null {
    if (matches.length === 0) return null;
    return (
      matches.find((m) => m.win.foreground) ??
      (prevName ? matches.find((m) => m.name.toLowerCase() === prevName) : undefined) ??
      matches[0] ??
      null
    );
  }
}

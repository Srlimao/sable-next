import { afterEach, describe, expect, it, vi } from 'vitest';

import { RichStatusManager, sanitizeRichStatusConfig, type RichStatusSnapshot } from './rich-status';

describe('RichStatusManager', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('detects Steam games, resolves disk names, and ignores Steam utilities', () => {
    let snapshot: RichStatusSnapshot = {
      steam: { runningAppId: 431960, runningAppName: 'Wallpaper Engine', steamPath: 'C:\\Steam' },
      windows: [{ exe: 'wallpaper32.exe', exePath: '', title: 'Wallpaper Engine', pid: 1, foreground: false }],
    };
    const changes: Array<ReturnType<RichStatusManager['getCurrent']>> = [];
    let clock = 10_000;
    const manager = new RichStatusManager({
      platform: 'win32',
      pollMs: 5000,
      now: () => clock,
      loadNative: () => ({ getRichStatusSnapshot: () => JSON.stringify(snapshot) }),
      readSteamAppName: (_path, appId) => (appId === 2694490 ? 'Path of Exile 2' : null),
      onChange: (activity) => changes.push(activity),
    });

    manager.updateConfig({ enabled: true, customApps: [], hiddenGames: [] });
    expect(manager.getCurrent()).toBeNull();
    expect(changes).toEqual([]);

    snapshot = {
      steam: { runningAppId: 2694490, runningAppName: null, steamPath: 'C:\\Steam' },
      windows: [],
    };
    clock = 15_000;
    manager.tick();
    expect(manager.getCurrent()).toEqual({
      kind: 'playing',
      name: 'Path of Exile 2',
      source: 'steam',
      steamAppId: 2694490,
      startedAt: 15_000,
    });

    clock = 25_000;
    manager.tick();
    expect(manager.getCurrent()?.startedAt).toBe(15_000);
    expect(changes).toHaveLength(1);
    manager.stop();
  });

  it('prefers custom apps over Steam, supports hidden games, and picks foreground known games', () => {
    let snapshot: RichStatusSnapshot = {
      steam: { runningAppId: 730, runningAppName: 'Counter-Strike 2', steamPath: null },
      windows: [
        { exe: 'cs2.exe', exePath: '', title: 'Counter-Strike 2', pid: 1, foreground: false },
        { exe: 'valorant-win64-shipping.exe', exePath: '', title: 'VALORANT', pid: 2, foreground: true },
      ],
    };
    const changes: Array<ReturnType<RichStatusManager['getCurrent']>> = [];
    const manager = new RichStatusManager({
      platform: 'win32',
      now: () => 5000,
      loadNative: () => ({ getRichStatusSnapshot: () => JSON.stringify(snapshot) }),
      onChange: (activity) => changes.push(activity),
    });

    manager.updateConfig({
      enabled: true,
      customApps: [{ exe: 'mygame.exe', label: 'My Indie Game', enabled: true }],
      hiddenGames: ['Counter-Strike 2'],
    });
    expect(manager.getCurrent()?.name).toBe('VALORANT');

    snapshot = {
      steam: null,
      windows: [{ exe: 'mygame.exe', exePath: '', title: 'MyGame', pid: 3, foreground: false }],
    };
    manager.tick();
    expect(manager.getCurrent()).toEqual(
      expect.objectContaining({ name: 'My Indie Game', source: 'custom', steamAppId: null })
    );

    manager.updateConfig({ enabled: false, customApps: [], hiddenGames: [] });
    expect(manager.getCurrent()).toBeNull();
    expect(changes.at(-1)).toBeNull();
  });

  it('sanitizes IPC rich status config safely', () => {
    expect(sanitizeRichStatusConfig(null)).toBeNull();
    expect(
      sanitizeRichStatusConfig({
        enabled: true,
        customApps: [{ exe: 'C:\\Games\\Test.EXE', label: ' Test ', enabled: true }, { exe: '..', label: 'bad' }],
        hiddenGames: [' Elden Ring ', 'elden ring', 42],
      })
    ).toEqual({
      enabled: true,
      customApps: [{ exe: 'test.exe', label: 'Test', enabled: true }],
      hiddenGames: ['Elden Ring'],
    });
  });
});

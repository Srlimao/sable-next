import { describe, expect, it } from 'vitest';

import {
  normalizeActivityExe,
  parseRichStatusCustomApps,
  parseRichStatusHiddenGames,
} from './rich-status-types.js';
import {
  STEAM_IGNORED_APP_IDS,
  lookupKnownGameByName,
  matchKnownGame,
  steamArtworkUrl,
} from './known-games.js';

describe('known-games', () => {
  it('matches standard known game executables', () => {
    expect(matchKnownGame({ exe: 'cs2.exe', title: 'Counter-Strike 2' })).toEqual({
      name: 'Counter-Strike 2',
      exes: ['cs2.exe'],
      steamAppId: 730,
    });
    expect(matchKnownGame({ exe: 'VALORANT-Win64-Shipping.exe', title: 'VALORANT' })?.name).toBe(
      'VALORANT'
    );
  });

  it('requires matching window title for javaw.exe Minecraft and hl2.exe', () => {
    expect(matchKnownGame({ exe: 'javaw.exe', title: 'IntelliJ IDEA' })).toBeNull();
    expect(matchKnownGame({ exe: 'javaw.exe', title: 'Minecraft 1.21.4' })?.name).toBe(
      'Minecraft'
    );
    expect(matchKnownGame({ exe: 'hl2.exe', title: 'Team Fortress 2 - Direct3D 9' })?.name).toBe(
      'Team Fortress 2'
    );
    expect(matchKnownGame({ exe: 'hl2.exe', title: 'Half-Life 2' })?.name).toBe('Half-Life 2');
  });

  it('disambiguates Path of Exile 1 and Path of Exile 2 by exe and title', () => {
    expect(matchKnownGame({ exe: 'pathofexile2steam.exe', title: 'Path of Exile 2' })).toEqual(
      expect.objectContaining({ name: 'Path of Exile 2', steamAppId: 2694490 })
    );
    expect(matchKnownGame({ exe: 'pathofexilesteam.exe', title: 'Path of Exile 2' })).toEqual(
      expect.objectContaining({ name: 'Path of Exile 2', steamAppId: 2694490 })
    );
    expect(matchKnownGame({ exe: 'pathofexilesteam.exe', title: 'Path of Exile' })).toEqual(
      expect.objectContaining({ name: 'Path of Exile', steamAppId: 238960 })
    );
  });

  it('matches FiveM dynamic build process names', () => {
    expect(matchKnownGame({ exe: 'fivem_b3095_gtaprocess.exe', title: 'FiveM' })?.name).toBe(
      'FiveM'
    );
  });

  it('ignores Steam utility tools but keeps real games like Garry\'s Mod', () => {
    expect(STEAM_IGNORED_APP_IDS.has(431960)).toBe(true); // Wallpaper Engine
    expect(STEAM_IGNORED_APP_IDS.has(993090)).toBe(true); // Lossless Scaling
    expect(STEAM_IGNORED_APP_IDS.has(250820)).toBe(true); // SteamVR
    expect(STEAM_IGNORED_APP_IDS.has(4000)).toBe(false); // Garry's Mod
  });

  it('looks up games by name case-insensitively and builds Steam artwork URLs', () => {
    const game = lookupKnownGameByName('elden ring');
    expect(game?.steamAppId).toBe(1245620);
    expect(steamArtworkUrl(1245620)).toBe(
      'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1245620/capsule_231x87.jpg'
    );
  });

  it('normalizes and parses custom apps and hidden games', () => {
    expect(normalizeActivityExe(' "C:\\Games\\MyGame.EXE" ')).toBe('mygame.exe');
    expect(normalizeActivityExe('mygame')).toBe('mygame');
    expect(normalizeActivityExe('..')).toBe('');
    expect(normalizeActivityExe('C:\\Games\\')).toBe('');

    expect(
      parseRichStatusCustomApps(
        JSON.stringify([
          { exe: 'Foo.exe', label: 'Foo Game', enabled: true },
          { exe: 'foo.exe', label: 'Duplicate' },
          { exe: '', label: 'Bad' },
        ])
      )
    ).toEqual([{ exe: 'foo.exe', label: 'Foo Game', enabled: true }]);

    expect(parseRichStatusHiddenGames(JSON.stringify(['Terraria', 'terraria', '  ', 123]))).toEqual([
      'Terraria',
    ]);
  });
});

import type { RichStatusRunningApp } from './rich-status-types';

export interface KnownGame {
  name: string;
  exes: readonly string[];
  steamAppId?: number;
  titlePattern?: RegExp;
}

type RawGame = readonly [
  name: string,
  exes: readonly string[],
  steamAppId?: number,
  titlePattern?: RegExp,
];

/** Non-game Steam tools, overlays, and redistributables that should never hijack status. */
export const STEAM_IGNORED_APP_IDS: ReadonlySet<number> = new Set([
  1007, // Steamworks Common Redistributables
  228980, // Steamworks Shared
  250820, // SteamVR
  367670, // Controller Companion
  388080, // Borderless Gaming
  431960, // Wallpaper Engine
  629520, // Soundpad
  993090, // Lossless Scaling
  1070560, // Steam Linux Runtime
  1391110, // Steam Linux Runtime - Soldier
  1493710, // Proton Experimental
  1628350, // Steam Linux Runtime - Sniper
  1826330, // Proton EasyAntiCheat Runtime
  2348590, // Proton BattlEye Runtime
]);

const RAW_GAMES: readonly RawGame[] = [
  // Shooters & Competitive
  ['Counter-Strike 2', ['cs2.exe'], 730],
  ['VALORANT', ['valorant-win64-shipping.exe']],
  ['Apex Legends', ['r5apex.exe', 'r5apex_dx12.exe'], 1172470],
  ['Overwatch 2', ['overwatch.exe'], 2357570],
  ['Call of Duty', ['cod.exe'], 1938090],
  ['Tom Clancy\'s Rainbow Six Siege', ['rainbowsix.exe', 'rainbowsix_vulkan.exe', 'rainbowsix_be.exe'], 359550],
  ['Fortnite', ['fortniteclient-win64-shipping.exe']],
  ['PUBG: BATTLEGROUNDS', ['tslgame.exe'], 578080],
  ['Halo Infinite', ['haloinfinite.exe'], 1240440],
  ['Escape from Tarkov', ['escapefromtarkov.exe']],
  ['HELLDIVERS 2', ['helldivers2.exe'], 553850],
  ['Deadlock', ['deadlock.exe'], 1422450],
  ['Marvel Rivals', ['marvel-win64-shipping.exe'], 2767030],
  ['Team Fortress 2', ['tf_win64.exe', 'tf.exe'], 440],
  ['Team Fortress 2', ['hl2.exe'], 440, /team fortress/i],
  ['Rust', ['rustclient.exe'], 252490],
  ['DayZ', ['dayz_x64.exe'], 221100],
  ['Destiny 2', ['destiny2.exe'], 1085660],
  ['Hunt: Showdown 1896', ['huntgame.exe'], 594650],
  ['Ready or Not', ['readyornot-win64-shipping.exe'], 1144200],
  ['THE FINALS', ['discovery.exe'], 2073850],
  ['Battlefield 2042', ['bf2042.exe'], 1517290],
  ['Deep Rock Galactic', ['fsd-win64-shipping.exe'], 548430],
  ['Left 4 Dead 2', ['left4dead2.exe'], 550],
  ['War Thunder', ['aces.exe'], 236390],
  ['Arma 3', ['arma3_x64.exe', 'arma3.exe'], 107410],
  ['Squad', ['squadgame.exe'], 393380],
  ['Hell Let Loose', ['hll-win64-shipping.exe'], 686810],
  ['Titanfall 2', ['titanfall2.exe'], 1237970],
  ['PAYDAY 2', ['payday2_win32_release.exe'], 218620],
  ['PAYDAY 3', ['payday3client-win64-shipping.exe'], 1272080],
  ['Delta Force', ['deltaforceclient-win64-shipping.exe'], 2507950],
  ['Arena Breakout: Infinite', ['uatgame-win64-shipping.exe'], 2073620, /arena breakout/i],
  ['FragPunk', ['fragpunk.exe'], 2943650],
  // MOBA, Strategy & Card Games
  ['League of Legends', ['league of legends.exe', 'leagueclientux.exe']],
  ['Dota 2', ['dota2.exe'], 570],
  ['SMITE 2', ['hephaestus-win64-shipping.exe'], 2437170],
  ['StarCraft II', ['sc2_x64.exe', 'sc2.exe']],
  ['Age of Empires II: Definitive Edition', ['aoe2de_s.exe'], 813780],
  ['Age of Empires IV', ['reliccardinal.exe'], 1466860],
  ['Sid Meier\'s Civilization VI', ['civilizationvi.exe', 'civilizationvi_dx12.exe'], 289070],
  ['Sid Meier\'s Civilization VII', ['civ7_win64_dx12_finalrelease.exe'], 1295660],
  ['Hearts of Iron IV', ['hoi4.exe'], 394360],
  ['Europa Universalis IV', ['eu4.exe'], 236850],
  ['Stellaris', ['stellaris.exe'], 281990],
  ['Crusader Kings III', ['ck3.exe'], 1158310],
  ['Total War: WARHAMMER III', ['warhammer3.exe'], 1142710],
  ['RimWorld', ['rimworldwin64.exe'], 294100],
  ['Factorio', ['factorio.exe'], 427520],
  ['Satisfactory', ['factorygamesteam-win64-shipping.exe', 'factorygame-win64-shipping.exe'], 526870],
  ['Dyson Sphere Program', ['dspgame.exe'], 1366540],
  ['Cities: Skylines', ['cities.exe'], 255710],
  ['Cities: Skylines II', ['cities2.exe'], 949230],
  ['Frostpunk 2', ['frostpunk2-win64-shipping.exe'], 1601580],
  ['Balatro', ['balatro.exe'], 2379780],
  ['Slay the Spire', ['slaythespire.exe'], 646570],
  ['Hearthstone', ['hearthstone.exe']],
  ['Magic: The Gathering Arena', ['mtga.exe'], 2141910],
  ['Yu-Gi-Oh! Master Duel', ['masterduel.exe'], 1449850],
  ['Bloons TD 6', ['bloonstd6.exe'], 960090],
  ['Teamfight Tactics', ['leagueclientux.exe'], undefined, /teamfight tactics/i],
  // ARPG, MMO & RPG
  ['Path of Exile 2', ['pathofexile2.exe', 'pathofexile2steam.exe'], 2694490],
  ['Path of Exile 2', ['pathofexilesteam.exe', 'pathofexile_x64steam.exe'], 2694490, /path of exile 2/i],
  ['Path of Exile', ['pathofexile.exe', 'pathofexile_x64.exe'], 238960],
  ['Path of Exile', ['pathofexilesteam.exe', 'pathofexile_x64steam.exe'], 238960, /path of exile(?! 2)/i],
  ['World of Warcraft', ['wow.exe', 'wowclassic.exe']],
  ['FINAL FANTASY XIV', ['ffxiv_dx11.exe'], 39210],
  ['Guild Wars 2', ['gw2-64.exe'], 1284210],
  ['Old School RuneScape', ['osclient.exe', 'runelite.exe', 'hdos.exe'], 1343370],
  ['RuneScape', ['rs2client.exe'], 1343400],
  ['Diablo IV', ['diablo iv.exe'], 2344520],
  ['Diablo III', ['diablo iii64.exe']],
  ['Diablo II: Resurrected', ['d2r.exe']],
  ['Last Epoch', ['last epoch.exe'], 899770],
  ['Grim Dawn', ['grim dawn.exe'], 219990],
  ['Lost Ark', ['lostark.exe'], 1599340],
  ['Black Desert', ['blackdesert64.exe'], 582660],
  ['The Elder Scrolls Online', ['eso64.exe'], 306130],
  ['Warframe', ['warframe.x64.exe'], 230410],
  ['Genshin Impact', ['genshinimpact.exe', 'yuanshen.exe']],
  ['Honkai: Star Rail', ['starrail.exe']],
  ['Zenless Zone Zero', ['zenlesszonezero.exe']],
  ['Wuthering Waves', ['client-win64-shipping.exe'], undefined, /wuthering waves/i],
  ['ELDEN RING', ['eldenring.exe'], 1245620],
  ['ELDEN RING NIGHTREIGN', ['nightreign.exe'], 2622380],
  ['DARK SOULS III', ['darksoulsiii.exe'], 374320],
  ['Sekiro: Shadows Die Twice', ['sekiro.exe'], 814380],
  ['ARMORED CORE VI FIRES OF RUBICON', ['armoredcore6.exe'], 1888160],
  ['Baldur\'s Gate 3', ['bg3.exe', 'bg3_dx11.exe'], 1086940],
  ['Cyberpunk 2077', ['cyberpunk2077.exe'], 1091500],
  ['The Witcher 3: Wild Hunt', ['witcher3.exe'], 292030],
  ['The Elder Scrolls V: Skyrim', ['skyrimse.exe', 'tesv.exe'], 489830],
  ['The Elder Scrolls IV: Oblivion Remastered', ['oblivionremastered-win64-shipping.exe'], 2623190],
  ['Fallout 4', ['fallout4.exe'], 377160],
  ['Fallout: New Vegas', ['falloutnv.exe'], 22380],
  ['Starfield', ['starfield.exe'], 1716740],
  ['Monster Hunter: World', ['monsterhunterworld.exe'], 582010],
  ['MONSTER HUNTER RISE', ['monsterhunterrise.exe'], 1446780],
  ['Monster Hunter Wilds', ['monsterhunterwilds.exe'], 2246340],
  ['Kingdom Come: Deliverance II', ['kingdomcome.exe'], 1771300],
  ['Dragon\'s Dogma 2', ['dd2.exe'], 2054970],
  ['Persona 3 Reload', ['p3r.exe'], 2161700],
  ['Persona 5 Royal', ['p5r.exe'], 1687950],
  ['Metaphor: ReFantazio', ['metaphor.exe'], 2679460],
  ['Clair Obscur: Expedition 33', ['sandfall-win64-shipping.exe'], 1903340],
  ['Hades', ['hades.exe'], 1145360],
  ['Hades II', ['hades2.exe'], 1145350],
  // Survival, Sandbox, Co-op & Social
  ['Minecraft', ['minecraft.windows.exe']],
  ['Minecraft', ['javaw.exe', 'java.exe'], undefined, /minecraft/i],
  ['Roblox', ['robloxplayerbeta.exe']],
  ['Terraria', ['terraria.exe'], 105600],
  ['Stardew Valley', ['stardew valley.exe'], 413150],
  ['Palworld', ['palworld-win64-shipping.exe', 'palworld-win64-shipping-cmd.exe'], 1623730],
  ['Valheim', ['valheim.exe'], 892970],
  ['Enshrouded', ['enshrouded.exe'], 1203620],
  ['V Rising', ['vrising.exe'], 1604030],
  ['Subnautica', ['subnautica.exe'], 264710],
  ['No Man\'s Sky', ['nms.exe'], 275850],
  ['Sea of Thieves', ['sotgame.exe'], 1172620],
  ['Lethal Company', ['lethal company.exe'], 1966720],
  ['R.E.P.O.', ['repo.exe'], 3241660],
  ['Content Warning', ['content warning.exe'], 2881650],
  ['Phasmophobia', ['phasmophobia.exe'], 739630],
  ['Dead by Daylight', ['deadbydaylight-win64-shipping.exe'], 381210],
  ['Among Us', ['among us.exe'], 945360],
  ['Fall Guys', ['fallguys_client_game.exe'], 1097150],
  ['VRChat', ['vrchat.exe'], 438100],
  ['Garry\'s Mod', ['gmod.exe'], 4000],
  ['Raft', ['raft.exe'], 648800],
  ['Sons Of The Forest', ['sonsoftheforest.exe'], 1326470],
  ['7 Days to Die', ['7daystodie.exe'], 251570],
  ['Project Zomboid', ['projectzomboid64.exe'], 108600],
  ['Don\'t Starve Together', ['dontstarve_steam_x64.exe'], 322330],
  ['Core Keeper', ['corekeeper.exe'], 1621690],
  ['Grounded', ['maine-win64-shipping.exe'], 962130],
  ['ASTRONEER', ['astro-win64-shipping.exe'], 361420],
  ['Schedule I', ['schedule i.exe'], 3164500],
  ['Split Fiction', ['splitfiction.exe'], 2001120],
  ['It Takes Two', ['ittakestwo.exe'], 1426210],
  ['Overcooked! 2', ['overcooked2.exe'], 728880],
  // Action, Adventure & Roguelike
  ['Grand Theft Auto V', ['gta5.exe', 'gta5_enhanced.exe'], 271590],
  ['FiveM', ['fivem_gtaprocess.exe', 'fivem_b2699_gtaprocess.exe']],
  ['Red Dead Redemption 2', ['rdr2.exe'], 1174180],
  ['God of War', ['gow.exe'], 1593500],
  ['God of War Ragnarök', ['gowr.exe'], 2322010],
  ['Marvel\'s Spider-Man Remastered', ['spider-man.exe'], 1817070],
  ['Ghost of Tsushima DIRECTOR\'S CUT', ['ghostoftsushima.exe'], 2215430],
  ['Hollow Knight', ['hollow_knight.exe'], 367520],
  ['Celeste', ['celeste.exe'], 504230],
  ['Dead Cells', ['deadcells.exe'], 588650],
  ['Risk of Rain 2', ['risk of rain 2.exe'], 632360],
  ['The Binding of Isaac: Rebirth', ['isaac-ng.exe'], 250900],
  ['Vampire Survivors', ['vampiresurvivors.exe'], 1794680],
  ['Enter the Gungeon', ['etg.exe'], 311690],
  ['Noita', ['noita.exe'], 881100],
  ['ULTRAKILL', ['ultrakill.exe'], 1229490],
  ['DOOM Eternal', ['doometernalx64vk.exe'], 782330],
  ['DOOM: The Dark Ages', ['doomthedarkages.exe'], 3017860],
  ['Resident Evil 4', ['re4.exe'], 2050650],
  ['SILENT HILL 2', ['shproto-win64-shipping.exe'], 2124490],
  ['Alan Wake 2', ['alanwake2.exe']],
  ['Portal 2', ['portal2.exe'], 620],
  ['Half-Life 2', ['hl2.exe'], 220, /half-life/i],
  ['DEATH STRANDING', ['ds.exe'], 1850570],
  // Racing, Sports, Fighting & Rhythm
  ['Rocket League', ['rocketleague.exe'], 252950],
  ['Forza Horizon 5', ['forzahorizon5.exe'], 1551360],
  ['Assetto Corsa', ['acs.exe'], 244210],
  ['Assetto Corsa Competizione', ['ac2-win64-shipping.exe'], 805550],
  ['iRacing', ['iracingsim64dx11.exe'], 266410],
  ['Euro Truck Simulator 2', ['eurotrucks2.exe'], 227300],
  ['American Truck Simulator', ['amtrucks.exe'], 270880],
  ['BeamNG.drive', ['beamng.drive.x64.exe'], 284160],
  ['Trackmania', ['trackmania.exe'], 2225070],
  ['EA SPORTS FC 25', ['fc25.exe'], 2669320],
  ['Street Fighter 6', ['streetfighter6.exe'], 1364780],
  ['TEKKEN 8', ['polaris-win64-shipping.exe'], 1778820],
  ['GUILTY GEAR -STRIVE-', ['ggst-win64-shipping.exe'], 1384160],
  ['Brawlhalla', ['brawlhalla.exe'], 291550],
  ['osu!', ['osu!.exe']],
  ['Geometry Dash', ['geometrydash.exe'], 322170],
  ['Clone Hero', ['clone hero.exe']],
  ['Beat Saber', ['beat saber.exe'], 620980],
];

const BY_EXE = new Map<string, KnownGame[]>();
const BY_NAME = new Map<string, KnownGame>();

for (const [name, exes, steamAppId, titlePattern] of RAW_GAMES) {
  const game: KnownGame = {
    name,
    exes,
    ...(steamAppId !== undefined ? { steamAppId } : {}),
    ...(titlePattern ? { titlePattern } : {}),
  };
  for (const exe of exes) {
    const bucket = BY_EXE.get(exe) ?? [];
    bucket.push(game);
    BY_EXE.set(exe, bucket);
  }
  const key = name.toLowerCase();
  if (!BY_NAME.has(key)) BY_NAME.set(key, game);
}

const FIVEM_GAME: KnownGame = { name: 'FiveM', exes: ['fivem_gtaprocess.exe'] };

export function matchKnownGame(win: Pick<RichStatusRunningApp, 'exe' | 'title'>): KnownGame | null {
  const exe = win.exe.trim().toLowerCase();
  if (!exe) return null;
  if (exe.startsWith('fivem_') && exe.endsWith('gtaprocess.exe')) {
    return FIVEM_GAME;
  }
  const candidates = BY_EXE.get(exe);
  if (!candidates) return null;
  // Prefer title-gated matches first so generic hosts (javaw.exe, hl2.exe) resolve accurately.
  for (const game of candidates) {
    if (game.titlePattern && game.titlePattern.test(win.title)) return game;
  }
  for (const game of candidates) {
    if (!game.titlePattern) return game;
  }
  return null;
}

export function lookupKnownGameByName(name: string): KnownGame | null {
  return BY_NAME.get(name.trim().toLowerCase()) ?? null;
}

export function steamArtworkUrl(appId: number): string {
  return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/capsule_231x87.jpg`;
}

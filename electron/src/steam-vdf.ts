import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function parseSteamLibraryPaths(vdfText: string): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  const pattern = /"path"\s+"([^"]+)"/gi;
  for (const match of vdfText.matchAll(pattern)) {
    const raw = match[1]?.replace(/\\\\/g, '\\').trim();
    if (!raw || seen.has(raw.toLowerCase())) continue;
    seen.add(raw.toLowerCase());
    paths.push(raw);
  }
  return paths;
}

export function parseAppManifestName(acfText: string): string | null {
  const match = /"name"\s+"([^"]+)"/i.exec(acfText);
  const name = match?.[1]?.replace(/\\"/g, '"').trim();
  return name ? name : null;
}

export function resolveSteamAppNameFromDisk(steamPath: string, appId: number): string | null {
  if (!steamPath || appId <= 0) return null;
  const manifestName = `appmanifest_${appId}.acf`;
  const candidates = [steamPath];
  const vdfPath = join(steamPath, 'steamapps', 'libraryfolders.vdf');
  if (existsSync(vdfPath)) {
    try {
      const vdf = readFileSync(vdfPath, 'utf8');
      for (const libPath of parseSteamLibraryPaths(vdf)) {
        if (!candidates.some((entry) => entry.toLowerCase() === libPath.toLowerCase())) {
          candidates.push(libPath);
        }
      }
    } catch {
      // Ignore unreadable libraryfolders.vdf
    }
  }
  for (const libraryRoot of candidates) {
    const acfPath = join(libraryRoot, 'steamapps', manifestName);
    if (!existsSync(acfPath)) continue;
    try {
      const acf = readFileSync(acfPath, 'utf8');
      const name = parseAppManifestName(acf);
      if (name) return name;
    } catch {
      // Ignore unreadable manifest
    }
  }
  return null;
}

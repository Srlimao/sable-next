import { describe, expect, it } from 'vitest';

import { parseAppManifestName, parseSteamLibraryPaths } from './steam-vdf';

describe('steam-vdf', () => {
  it('parses library folder paths and unescapes backslashes', () => {
    const vdf = `
"libraryfolders"
{
	"0"
	{
		"path"		"C:\\\\Program Files (x86)\\\\Steam"
		"label"		""
	}
	"1"
	{
		"path"		"D:\\\\SteamLibrary"
	}
}
`;
    expect(parseSteamLibraryPaths(vdf)).toEqual([
      'C:\\Program Files (x86)\\Steam',
      'D:\\SteamLibrary',
    ]);
  });

  it('deduplicates library paths case-insensitively', () => {
    const vdf = `
"0" { "path" "D:\\\\Games\\\\Steam" }
"1" { "path" "d:\\\\games\\\\steam" }
`;
    expect(parseSteamLibraryPaths(vdf)).toEqual(['D:\\Games\\Steam']);
  });

  it('parses app name from appmanifest ACF text', () => {
    const acf = `
"AppState"
{
	"appid"		"2694490"
	"Universe"		"1"
	"name"		"Path of Exile 2"
	"StateFlags"		"4"
}
`;
    expect(parseAppManifestName(acf)).toBe('Path of Exile 2');
    expect(parseAppManifestName('"AppState" {}')).toBeNull();
  });
});

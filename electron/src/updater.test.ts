import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  app: {
    isPackaged: true,
    getVersion: (): string => '2.0.0',
    getAppPath: (): string => 'electron',
  },
  setFeedURL: vi.fn(),
  handle: vi.fn<(channel: string, handler: (event: { senderFrame: object }) => unknown) => void>(),
  checkForUpdates: vi.fn(),
}));

vi.mock('electron', () => ({ app: mocks.app, ipcMain: { handle: mocks.handle } }));
vi.mock('electron-updater', () => ({ autoUpdater: mocks }));

import { registerUpdater, setUpdateChannel, supportsAutoUpdate } from './updater';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubGlobal('process', {
    ...process,
    platform: 'linux',
    resourcesPath: '/opt/Sable/resources',
  });
  vi.stubEnv('FLATPAK_ID', '');
  vi.stubEnv('APPIMAGE', '');
  vi.stubEnv('PORTABLE_EXECUTABLE_FILE', '');
  mocks.app.isPackaged = true;
  mocks.app.getVersion = () => '2.0.0';
  mocks.app.getAppPath = () => 'electron';
});

test('package-managed Linux installs do not configure or check the self-update feed', async () => {
  expect(supportsAutoUpdate()).toBe(false);
  setUpdateChannel('stable');
  expect(mocks.setFeedURL).not.toHaveBeenCalled();
  registerUpdater(() => true);
  const handler = mocks.handle.mock.calls.find(([channel]) => channel === 'sable-update-check');
  expect(handler).toBeDefined();
  expect(await handler?.[1]({ senderFrame: {} })).toBeNull();
  expect(mocks.checkForUpdates).not.toHaveBeenCalled();
});

test('AppImages install their own updates', () => {
  vi.stubEnv('APPIMAGE', '/home/user/Sable.AppImage');
  expect(supportsAutoUpdate()).toBe(true);
});

test('FreeBSD does not offer self updates', () => {
  vi.stubGlobal('process', { ...process, platform: 'freebsd' });
  expect(supportsAutoUpdate()).toBe(false);
});

test('Flatpak and development builds do not offer self updates', () => {
  vi.stubEnv('FLATPAK_ID', 'moe.sable.client');
  expect(supportsAutoUpdate()).toBe(false);
  vi.stubEnv('FLATPAK_ID', '');
  mocks.app.isPackaged = false;
  expect(supportsAutoUpdate()).toBe(false);
});

test.each(['darwin', 'win32'])('%s retains updates without Linux metadata', (platform) => {
  vi.stubGlobal('process', { ...process, platform });
  expect(supportsAutoUpdate()).toBe(true);
});

test('Windows portable builds do not offer in-place self updates', () => {
  vi.stubGlobal('process', { ...process, platform: 'win32' });
  vi.stubEnv('PORTABLE_EXECUTABLE_FILE', 'C:\\Portable\\sable-26.11.4-x64-portable.exe');
  expect(supportsAutoUpdate()).toBe(false);
  setUpdateChannel('stable');
  expect(mocks.setFeedURL).not.toHaveBeenCalled();
});

test('Windows NSIS installs configure the GitHub release updater feed', () => {
  vi.stubGlobal('process', { ...process, platform: 'win32' });
  setUpdateChannel('stable');
  expect(mocks.setFeedURL).toHaveBeenLastCalledWith({
    provider: 'github',
    owner: 'Srlimao',
    repo: 'sable-next',
    channel: 'latest',
  });
  setUpdateChannel('nightly');
  expect(mocks.setFeedURL).toHaveBeenLastCalledWith({
    provider: 'github',
    owner: 'Srlimao',
    repo: 'sable-next',
  });
});

test('MAS builds do not configure or check for updates', async () => {
  vi.stubGlobal('process', { ...process, platform: 'darwin', mas: true });
  expect(supportsAutoUpdate()).toBe(false);
  setUpdateChannel('stable');
  expect(mocks.setFeedURL).not.toHaveBeenCalled();
  registerUpdater(() => true);
  const handler = mocks.handle.mock.calls.find(([channel]) => channel === 'sable-update-check');
  expect(handler).toBeDefined();
  expect(await handler?.[1]({ senderFrame: {} })).toBeNull();
  expect(mocks.checkForUpdates).not.toHaveBeenCalled();
});

test.each([
  ['2.0.0', 'releases/latest/download/latest-linux.yml'],
  ['2.0.1-nightly.261102225045.g31a82d40d5f4', 'releases/download/nightly/nightly-linux.yml'],
])('Flatpak %s reads the latest version from its own channel feed', async (version, feed) => {
  vi.stubEnv('FLATPAK_ID', 'moe.sable.client');
  vi.resetModules();
  mocks.app.getVersion = () => version;
  const fetch = vi.fn().mockResolvedValue({
    ok: true,
    text: () => Promise.resolve('version: 2.1.0\nfiles:\n  - url: sable.AppImage\n'),
  });
  vi.stubGlobal('fetch', fetch);
  const updater = await import('./updater');
  updater.registerUpdater(
    () => true,
    (notify) => {
      notify();
    }
  );
  const handler = mocks.handle.mock.calls.find(
    ([channel]) => channel === 'sable-update-latest-version'
  );
  expect(await handler?.[1]({ senderFrame: {} })).toBe('2.1.0');
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`/${feed}$`)), {
    cache: 'no-store',
  });
});

test('Flatpak waits for its remote to have the update before reporting it', async () => {
  vi.stubEnv('FLATPAK_ID', 'moe.sable.client');
  const fetch = vi.fn(() => Promise.resolve(new Response('version: 2.1.0\nfiles: []\n')));
  vi.stubGlobal('fetch', fetch);
  let notify = (): void => {};
  registerUpdater(
    () => true,
    (callback) => {
      notify = callback;
    }
  );
  const handler = mocks.handle.mock.calls.find(
    ([channel]) => channel === 'sable-update-latest-version'
  );
  expect(await handler?.[1]({ senderFrame: {} })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  notify();
  expect(await handler?.[1]({ senderFrame: {} })).toBe('2.1.0');
});

test('self-updating builds leave the latest version to the updater', async () => {
  vi.stubEnv('APPIMAGE', '/home/user/Sable.AppImage');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  registerUpdater(() => true);
  const handler = mocks.handle.mock.calls.find(
    ([channel]) => channel === 'sable-update-latest-version'
  );
  expect(await handler?.[1]({ senderFrame: {} })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

test('an rpm or deb install reports the latest release instead of installing it', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('version: 2.4.0\nfiles: []\n')))
  );
  registerUpdater(() => true);
  const check = mocks.handle.mock.calls.find(([channel]) => channel === 'sable-update-check');
  const latest = mocks.handle.mock.calls.find(
    ([channel]) => channel === 'sable-update-latest-version'
  );
  expect(await check?.[1]({ senderFrame: {} })).toBeNull();
  expect(mocks.checkForUpdates).not.toHaveBeenCalled();
  expect(await latest?.[1]({ senderFrame: {} })).toBe('2.4.0');
});

test.each(['gentoo', 'nix'])(
  'a %s install leaves update notices to its repository',
  async (type) => {
    const resources = mkdtempSync(join(tmpdir(), 'sable-updater-'));
    writeFileSync(join(resources, 'package-type'), `${type}\n`);
    mocks.app.getAppPath = () => join(resources, 'app.asar');
    const fetch = vi.fn(() => Promise.resolve(new Response('version: 2.4.0\nfiles: []\n')));
    vi.stubGlobal('fetch', fetch);
    registerUpdater(() => true);
    const latest = mocks.handle.mock.calls.find(
      ([channel]) => channel === 'sable-update-latest-version'
    );
    expect(await latest?.[1]({ senderFrame: {} })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  }
);

test('self-updating builds return trimmed release notes, name, and GitHub release URL', async () => {
  vi.stubGlobal('process', { ...process, platform: 'win32' });
  mocks.checkForUpdates.mockResolvedValue({
    isUpdateAvailable: true,
    updateInfo: {
      version: '2.1.0',
      tag: 'v2.1.0',
      releaseName: '  Release 2.1.0  ',
      releaseNotes: '  <p>Bug fixes</p>  ',
    },
  });
  registerUpdater(() => true);
  const check = mocks.handle.mock.calls.find(([channel]) => channel === 'sable-update-check');
  expect(await check?.[1]({ senderFrame: {} })).toEqual({
    version: '2.1.0',
    notes: '<p>Bug fixes</p>',
    releaseName: 'Release 2.1.0',
    releaseUrl: 'https://github.com/Srlimao/sable-next/releases/tag/v2.1.0',
  });
});

test('sable-update-check normalizes blank notes and falls back to v<version> tag URL', async () => {
  vi.stubGlobal('process', { ...process, platform: 'win32' });
  mocks.checkForUpdates.mockResolvedValue({
    isUpdateAvailable: true,
    updateInfo: {
      version: '2.2.0',
      releaseName: '   ',
      releaseNotes: '   ',
    },
  });
  registerUpdater(() => true);
  const check = mocks.handle.mock.calls.find(([channel]) => channel === 'sable-update-check');
  expect(await check?.[1]({ senderFrame: {} })).toEqual({
    version: '2.2.0',
    notes: undefined,
    releaseName: undefined,
    releaseUrl: 'https://github.com/Srlimao/sable-next/releases/tag/v2.2.0',
  });
});

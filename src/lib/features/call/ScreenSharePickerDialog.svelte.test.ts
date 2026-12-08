// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const platform = vi.hoisted(() => ({
  lastScreenAudioEnabled: vi.fn(() => true),
  screenAudioSupported: vi.fn(() => true),
  screenAudioSystemSupported: vi.fn(() => true),
}));
vi.mock('#lib/platform/screen-audio.js', () => platform);

import ScreenSharePickerDialog from './ScreenSharePickerDialog.svelte';

const sources = [
  { id: 'screen:0:0', name: 'Entire screen', thumbnail: 'data:image/png;base64,' },
  { id: 'window:42:0', name: 'Firefox', thumbnail: '' },
  { id: 'window:99:0', name: 'Sable', thumbnail: '', isSelf: true },
];

beforeEach(() => {
  platform.lastScreenAudioEnabled.mockReturnValue(true);
  platform.screenAudioSupported.mockReturnValue(true);
  platform.screenAudioSystemSupported.mockReturnValue(true);
});

afterEach(() => {
  vi.clearAllMocks();
});

function open(customSources = sources) {
  const onShare = vi.fn();
  const onCancel = vi.fn();
  render(ScreenSharePickerDialog, { sources: customSources, onShare, onCancel });
  return { onShare, onCancel, user: userEvent.setup() };
}

test('groups screens apart from windows', async () => {
  open();

  expect(await screen.findByRole('heading', { name: 'Screens' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Windows' })).toBeTruthy();
});

test('shares the first screen with system audio by default', async () => {
  const { onShare, user } = open();

  await user.click(await screen.findByRole('button', { name: 'Share' }));

  expect(onShare).toHaveBeenCalledWith({
    id: 'screen:0:0',
    audio: { kind: 'system', exclude: [] },
  });
});

test('shares the picked window with window-only audio', async () => {
  const { onShare, user } = open();

  await user.click(await screen.findByRole('radio', { name: 'Firefox' }));
  await user.click(screen.getByRole('button', { name: 'Share' }));

  expect(onShare).toHaveBeenCalledWith({
    id: 'window:42:0',
    audio: { kind: 'window', sourceId: 'window:42:0', name: 'Firefox' },
  });
});

test('unchecking audio shares with kind none', async () => {
  const { onShare, user } = open();

  await user.click(await screen.findByRole('radio', { name: 'Firefox' }));
  await user.click(screen.getByRole('checkbox'));
  await user.click(screen.getByRole('button', { name: 'Share' }));

  expect(onShare).toHaveBeenCalledWith({
    id: 'window:42:0',
    audio: { kind: 'none' },
  });
});

test('disables audio when selecting own window', async () => {
  const { onShare, user } = open();

  await user.click(await screen.findByRole('radio', { name: 'Sable' }));
  expect(screen.getByRole('checkbox')).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Share' }));

  expect(onShare).toHaveBeenCalledWith({
    id: 'window:99:0',
    audio: { kind: 'none' },
  });
});

test('cancelling shares nothing', async () => {
  const { onShare, onCancel, user } = open();

  await user.click(await screen.findByRole('button', { name: 'Cancel' }));

  expect(onCancel).toHaveBeenCalled();
  expect(onShare).not.toHaveBeenCalled();
});

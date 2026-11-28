// @vitest-environment happy-dom

import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, expect, test, vi } from 'vitest';

import {
  closeReleaseNotesDialog,
  desktopUpdate,
  openReleaseNotesDialog,
  setPendingUpdate,
} from '#lib/platform/desktop-update.svelte.js';

import UpdateReleaseNotesDialog from './UpdateReleaseNotesDialog.svelte';

afterEach(() => {
  closeReleaseNotesDialog();
});

test('renders release notes, version, and GitHub link when open', () => {
  const install = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  setPendingUpdate({
    version: '26.11.5',
    releaseName: 'November Patch',
    releaseUrl: 'https://github.com/Srlimao/sable-next/releases/tag/v26.11.5',
    notes: '<h3>Changes</h3><ul><li>Faster startup</li></ul>',
    install,
  });
  openReleaseNotesDialog();

  render(UpdateReleaseNotesDialog);

  expect(screen.getByText('v26.11.5')).toBeInTheDocument();
  expect(screen.getByText('November Patch')).toBeInTheDocument();
  expect(screen.getByText('Faster startup')).toBeInTheDocument();

  const githubLink = screen.getByRole('link', { name: 'View on GitHub' });
  expect(githubLink).toHaveAttribute(
    'href',
    'https://github.com/Srlimao/sable-next/releases/tag/v26.11.5'
  );
  expect(githubLink).toHaveAttribute('target', '_blank');
  expect(githubLink).toHaveAttribute('rel', 'noopener noreferrer');
});

test('renders fallback message when release notes are empty', () => {
  setPendingUpdate({
    version: '26.11.6',
    notes: undefined,
    releaseUrl: 'https://github.com/Srlimao/sable-next/releases/tag/v26.11.6',
    install: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  });
  openReleaseNotesDialog();

  render(UpdateReleaseNotesDialog);

  expect(
    screen.getByText('No release notes were provided for this release.')
  ).toBeInTheDocument();
});

test('cancel closes the dialog without installing, and confirm starts install', async () => {
  const install = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  setPendingUpdate({
    version: '26.11.7',
    notes: '<p>Bug fix</p>',
    install,
  });
  openReleaseNotesDialog();

  render(UpdateReleaseNotesDialog);

  await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(desktopUpdate.releaseNotesOpen).toBe(false);
  expect(install).not.toHaveBeenCalled();

  openReleaseNotesDialog();
  await fireEvent.click(await screen.findByRole('button', { name: 'Install update' }));
  expect(desktopUpdate.releaseNotesOpen).toBe(false);
  expect(install).toHaveBeenCalledTimes(1);
});

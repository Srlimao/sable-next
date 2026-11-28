// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { expect, test, vi } from 'vitest';

vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));
vi.mock('#lib/ui/app-layout.svelte.js', () => ({
  AppLayout: class {
    current = true;
    compactHeight = false;
    drawerCovers() {
      return false;
    }
  },
}));

import CallVolumePopover from './CallVolumePopover.svelte';

test('renders volume slider without Disconnect when onDisconnect is omitted', async () => {
  const anchor = document.createElement('button');
  document.body.append(anchor);

  render(CallVolumePopover, {
    props: {
      open: true,
      anchor,
      userId: '@alice:example.org',
      name: 'Alice',
    },
  });
  await tick();

  expect(screen.getByRole('slider', { name: 'call.participantVolume:Alice' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'call.disconnectParticipant' })).toBeNull();
  anchor.remove();
});

test('renders Disconnect below volume and invokes callback on click', async () => {
  const anchor = document.createElement('button');
  document.body.append(anchor);
  const onDisconnect = vi.fn();

  render(CallVolumePopover, {
    props: {
      open: true,
      anchor,
      userId: '@music:example.org',
      name: 'music',
      onDisconnect,
    },
  });
  await tick();

  const disconnect = screen.getByRole('button', { name: 'call.disconnectParticipant' });
  expect(disconnect).toBeInTheDocument();

  const user = userEvent.setup();
  await user.click(disconnect);
  await tick();

  expect(onDisconnect).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'call.disconnectParticipant' })).toBeNull();
  anchor.remove();
});

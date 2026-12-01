// @vitest-environment happy-dom

import { render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));

import { preferences } from '#lib/settings/preferences.svelte.js';
import MicrophoneNoiseGateSettings from './MicrophoneNoiseGateSettings.svelte';
import * as inputMeter from './input-meter';
import { DEFAULT_NOISE_GATE_SETTINGS } from './noise-gate-dsp';

const originalPrefs = {
  microphoneNoiseGate: preferences.microphoneNoiseGate,
  microphoneGateOpenDb: preferences.microphoneGateOpenDb,
  microphoneGateCloseDb: preferences.microphoneGateCloseDb,
  microphoneGateAttackMs: preferences.microphoneGateAttackMs,
  microphoneGateHoldMs: preferences.microphoneGateHoldMs,
  microphoneGateReleaseMs: preferences.microphoneGateReleaseMs,
  microphoneGateFloorDb: preferences.microphoneGateFloorDb,
  microphoneGateDetectLowHz: preferences.microphoneGateDetectLowHz,
  microphoneGateDetectHighHz: preferences.microphoneGateDetectHighHz,
};

beforeEach(() => {
  vi.stubGlobal('AudioContext', vi.fn());
  vi.stubGlobal('AudioWorkletNode', vi.fn());
  vi.stubGlobal('WebAssembly', {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.assign(preferences, originalPrefs);
});

test('toggles the noise gate switch and starts silent monitoring before playback', async () => {
  const stop = vi.fn();
  const start = vi.spyOn(inputMeter, 'startInputMeter').mockResolvedValue(stop);
  const user = userEvent.setup();

  const instance = render(MicrophoneNoiseGateSettings);

  const toggle = screen.getByRole('switch', { name: 'settings.noiseGate' });
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  await user.click(toggle);
  expect(preferences.microphoneNoiseGate).toBe(true);

  await user.click(screen.getByRole('button', { name: 'settings.noiseGateMonitor' }));
  await waitFor(() => {
    expect(start).toHaveBeenCalledWith(
      preferences.audioInputDevice,
      expect.any(Function),
      expect.objectContaining({
        hearAudio: false,
        noiseGate: true,
        onGateMeter: expect.any(Function),
      })
    );
  });

  await user.click(screen.getByRole('button', { name: 'settings.noiseGateHearPlayback' }));
  await waitFor(() => {
    expect(start).toHaveBeenLastCalledWith(
      preferences.audioInputDevice,
      expect.any(Function),
      expect.objectContaining({ hearAudio: true, noiseGate: true })
    );
  });
  expect(stop).toHaveBeenCalledOnce();

  instance.unmount();
  expect(stop).toHaveBeenCalledTimes(2);
});

test('resets all noise gate sliders to defaults while preserving the enabled switch', async () => {
  preferences.microphoneNoiseGate = true;
  preferences.microphoneGateOpenDb = -20;
  preferences.microphoneGateCloseDb = -28;
  preferences.microphoneGateDetectLowHz = 300;
  preferences.microphoneGateDetectHighHz = 5000;
  const user = userEvent.setup();

  render(MicrophoneNoiseGateSettings);
  await user.click(screen.getByRole('button', { name: 'settings.noiseGateReset' }));

  expect(preferences.microphoneNoiseGate).toBe(true);
  expect(preferences.microphoneGateOpenDb).toBe(DEFAULT_NOISE_GATE_SETTINGS.openDb);
  expect(preferences.microphoneGateCloseDb).toBe(DEFAULT_NOISE_GATE_SETTINGS.closeDb);
  expect(preferences.microphoneGateDetectLowHz).toBe(DEFAULT_NOISE_GATE_SETTINGS.detectLowHz);
  expect(preferences.microphoneGateDetectHighHz).toBe(DEFAULT_NOISE_GATE_SETTINGS.detectHighHz);
});

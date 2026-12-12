import { describe, expect, it } from 'vitest';

import { PRESENCE_KEEPALIVE_MS, resolveOutgoingPresence } from './presence-state.js';

describe('resolveOutgoingPresence', () => {
  it('uses a 2-minute keepalive under server idle timeout', () => {
    expect(PRESENCE_KEEPALIVE_MS).toBe(120_000);
  });

  it('keeps an active desktop user online with keepalive even when unfocused', () => {
    expect(
      resolveOutgoingPresence({
        sendPresence: true,
        revised: false,
        manualPresence: 'online',
        manualStatusMessage: 'Coffee',
        activityStatusMessage: null,
        away: false,
        inCall: false,
      })
    ).toEqual({
      presence: 'online',
      statusMessage: 'Coffee',
      needsKeepalive: true,
    });
  });

  it('marks an OS-idle user away without keepalive', () => {
    expect(
      resolveOutgoingPresence({
        sendPresence: true,
        revised: false,
        manualPresence: 'online',
        manualStatusMessage: '',
        activityStatusMessage: null,
        away: true,
        inCall: false,
      })
    ).toEqual({
      presence: 'unavailable',
      statusMessage: null,
      needsKeepalive: false,
    });
  });

  it('keeps gaming or in-call users online even if away is true', () => {
    expect(
      resolveOutgoingPresence({
        sendPresence: true,
        revised: false,
        manualPresence: 'online',
        manualStatusMessage: '',
        activityStatusMessage: 'Playing Path of Exile 2',
        away: true,
        inCall: false,
      })
    ).toEqual({
      presence: 'online',
      statusMessage: 'Playing Path of Exile 2',
      needsKeepalive: true,
    });

    expect(
      resolveOutgoingPresence({
        sendPresence: true,
        revised: false,
        manualPresence: 'online',
        manualStatusMessage: '',
        activityStatusMessage: null,
        away: true,
        inCall: true,
      })
    ).toEqual({
      presence: 'online',
      statusMessage: null,
      needsKeepalive: true,
    });
  });

  it('respects manual away, manual offline, and disabled sendPresence', () => {
    expect(
      resolveOutgoingPresence({
        sendPresence: true,
        revised: false,
        manualPresence: 'unavailable',
        manualStatusMessage: 'BRB',
        activityStatusMessage: null,
        away: false,
        inCall: false,
      })
    ).toEqual({
      presence: 'unavailable',
      statusMessage: 'BRB',
      needsKeepalive: false,
    });

    expect(
      resolveOutgoingPresence({
        sendPresence: true,
        revised: false,
        manualPresence: 'offline',
        manualStatusMessage: 'Hidden',
        activityStatusMessage: 'Playing Path of Exile 2',
        away: false,
        inCall: false,
      })
    ).toEqual({
      presence: 'offline',
      statusMessage: null,
      needsKeepalive: false,
    });

    expect(
      resolveOutgoingPresence({
        sendPresence: false,
        revised: false,
        manualPresence: 'online',
        manualStatusMessage: 'Hi',
        activityStatusMessage: 'Playing Path of Exile 2',
        away: false,
        inCall: true,
      })
    ).toEqual({
      presence: 'offline',
      statusMessage: null,
      needsKeepalive: false,
    });
  });
});

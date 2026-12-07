import { describe, expect, test } from 'vitest';

import type { CallParticipant } from './call-transport.js';
import { PeerScreenshareCue } from './peer-screenshare-cue.js';

function remote(identity: string, shareId?: string, muted = false): CallParticipant {
  return {
    identity,
    screenShare: shareId === undefined ? undefined : { id: shareId, muted, subscribed: false },
  };
}

describe('PeerScreenshareCue', () => {
  test('does not chime on join for already-active screen shares', () => {
    const cue = new PeerScreenshareCue();
    expect(cue.update(true, '!room-a:example.org', [remote('@bob:example.org', 'tr-1')])).toBe(
      false
    );
    expect(cue.update(true, '!room-a:example.org', [remote('@bob:example.org', 'tr-1')])).toBe(
      false
    );
  });

  test('chimes once when a remote participant starts sharing after join', () => {
    const cue = new PeerScreenshareCue();
    expect(cue.update(true, '!room-a:example.org', [remote('@bob:example.org')])).toBe(false);

    expect(cue.update(true, '!room-a:example.org', [remote('@bob:example.org', 'tr-1')])).toBe(
      true
    );
    expect(cue.update(true, '!room-a:example.org', [remote('@bob:example.org', 'tr-1')])).toBe(
      false
    );
  });

  test('chimes again if the remote participant stops and restarts sharing', () => {
    const cue = new PeerScreenshareCue();
    expect(cue.update(true, '!room-a:example.org', [])).toBe(false);
    expect(cue.update(true, '!room-a:example.org', [remote('@bob:example.org', 'tr-1')])).toBe(
      true
    );
    expect(cue.update(true, '!room-a:example.org', [remote('@bob:example.org')])).toBe(false);
    expect(cue.update(true, '!room-a:example.org', [remote('@bob:example.org', 'tr-2')])).toBe(
      true
    );
  });

  test('ignores muted screen share tracks and local participants', () => {
    const cue = new PeerScreenshareCue();
    expect(cue.update(true, '!room-a:example.org', [])).toBe(false);

    expect(
      cue.update(true, '!room-a:example.org', [
        { identity: '@me:example.org', local: true, screenShare: { id: 'tr-self', muted: false, subscribed: true } },
        remote('@bob:example.org', 'tr-muted', true),
      ])
    ).toBe(false);
  });

  test('resets snapshot when leaving or switching rooms', () => {
    const cue = new PeerScreenshareCue();
    expect(cue.update(true, '!room-a:example.org', [])).toBe(false);
    expect(cue.update(false, null, [])).toBe(false);

    // Joining room-b where @carol is already sharing should not chime.
    expect(cue.update(true, '!room-b:example.org', [remote('@carol:example.org', 'tr-9')])).toBe(
      false
    );
    // Direct switch to room-c where @dave is already sharing should also not chime.
    expect(cue.update(true, '!room-c:example.org', [remote('@dave:example.org', 'tr-10')])).toBe(
      false
    );
  });
});

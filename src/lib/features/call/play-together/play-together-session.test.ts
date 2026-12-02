import { describe, expect, it, vi } from 'vitest';
import type { CallDataPacket } from '../call-transport';
import {
  PLAY_TOGETHER_TOPIC,
  encodeControlMessage,
  encodeGamepadInputFrame,
  encodeRumbleFrame,
} from './protocol';
import { PlayTogetherSession } from './play-together-session.svelte';

function createMeshPeer(
  identity: string,
  options: {
    screenShare?: boolean;
    driverStatus?: 'available' | 'missing' | 'unsupported';
    peers?: () => string[];
    deliver?: (from: string, payload: Uint8Array, reliable: boolean, targets?: string[]) => void;
  }
) {
  const listeners = new Set<(packet: CallDataPacket) => void>();
  const plugged = new Set<number>();
  const reports: Array<{ slot: number; report: Uint8Array }> = [];
  let rumbleHandler:
    | ((event: { slot: number; largeMotor: number; smallMotor: number; ledNumber: number }) => void)
    | undefined;
  let sharing = options.screenShare ?? false;

  const session = new PlayTogetherSession({
    ownIdentity: () => identity,
    screenShareEnabled: () => sharing,
    participantIdentities: options.peers ?? (() => []),
    publishData: (payload, publishOpts) => {
      options.deliver?.(identity, payload, publishOpts.reliable, publishOpts.destinationIdentities);
      return Promise.resolve();
    },
    onDataReceived: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    bridge: {
      playTogetherHostCapable: options.driverStatus !== 'unsupported',
      getPlayTogetherStatus: () => Promise.resolve(options.driverStatus ?? 'unsupported'),
      plugPlayTogetherSlot: (slot) => {
        plugged.add(slot);
        return Promise.resolve();
      },
      unplugPlayTogetherSlot: (slot) => {
        plugged.delete(slot);
        return Promise.resolve();
      },
      unplugAllPlayTogetherSlots: () => {
        plugged.clear();
        return Promise.resolve();
      },
      sendPlayTogetherReport: (slot, report) => {
        reports.push({ slot, report: new Uint8Array(report) });
      },
      onPlayTogetherRumble: (cb) => {
        rumbleHandler = cb;
        return () => {
          rumbleHandler = undefined;
        };
      },
    },
  });

  return {
    session,
    plugged,
    reports,
    emitPacket: (senderIdentity: string, payload: Uint8Array, reliable = true) => {
      for (const listener of listeners) {
        listener({ payload, senderIdentity, topic: PLAY_TOGETHER_TOPIC, reliable });
      }
    },
    emitRumble: (slot: number, largeMotor: number, smallMotor: number) => {
      rumbleHandler?.({ slot, largeMotor, smallMotor, ledNumber: slot });
    },
    setScreenShare: (next: boolean) => {
      sharing = next;
      session.syncCallState();
    },
  };
}

describe('PlayTogetherSession', () => {
  it('advertises when sharing with ViGEmBus, accepts guest, forwards input & rumble, and cleans up on stop share', async () => {
    let hostPeers = ['@guest1:s', '@guest2:s'];
    const nodes = new Map<string, ReturnType<typeof createMeshPeer>>();
    const deliver = (from: string, payload: Uint8Array, reliable: boolean, targets?: string[]) => {
      for (const [id, peer] of nodes) {
        if (id === from) continue;
        if (targets && targets.length > 0 && !targets.includes(id)) continue;
        peer.emitPacket(from, payload, reliable);
      }
    };

    const host = createMeshPeer('@host:s', {
      driverStatus: 'available',
      screenShare: false,
      peers: () => hostPeers,
      deliver,
    });
    const guest1 = createMeshPeer('@guest1:s', {
      driverStatus: 'unsupported',
      peers: () => ['@host:s', '@guest2:s'],
      deliver,
    });
    const guest2 = createMeshPeer('@guest2:s', {
      driverStatus: 'unsupported',
      peers: () => ['@host:s', '@guest1:s'],
      deliver,
    });
    nodes.set('@host:s', host);
    nodes.set('@guest1:s', guest1);
    nodes.set('@guest2:s', guest2);

    await host.session.refreshDriverStatus();
    host.session.attachCall();
    guest1.session.attachCall();
    guest2.session.attachCall();

    expect(host.session.hostActive).toBe(false);
    expect(guest1.session.availableHosts['@host:s']).toBeUndefined();

    // Start screen sharing -> guests immediately see host advertisement.
    host.setScreenShare(true);
    await Promise.resolve();
    expect(host.session.hostActive).toBe(true);
    expect(guest1.session.availableHosts['@host:s']).toBeDefined();

    // Guest 1 requests controller; host approves.
    await guest1.session.requestController('@host:s');
    expect(host.session.pendingRequests.map((r) => r.identity)).toEqual(['@guest1:s']);

    expect(await host.session.acceptRequest('@guest1:s')).toBe(true);
    expect(host.plugged.has(0)).toBe(true);
    expect(guest1.session.assignedSlot).toBe(0);
    expect(guest1.session.assignedHostIdentity).toBe('@host:s');

    // Auto-accept lets guest2 claim slot 1 immediately.
    await host.session.setAutoAccept(true);
    await guest2.session.requestController('@host:s');
    await Promise.resolve();
    expect(host.plugged.has(1)).toBe(true);
    expect(guest2.session.assignedSlot).toBe(1);

    // Clear initial neutral frames emitted by poller.start() before checking forged-slot filtering.
    host.reports.length = 0;

    // Input frame validation: guest1 cannot inject into slot 1, and stale seq is dropped.
    host.emitPacket(
      '@guest1:s',
      encodeGamepadInputFrame({
        slot: 1,
        seq: 1,
        buttons: 0x1000,
        leftTrigger: 0,
        rightTrigger: 0,
        thumbLx: 0,
        thumbLy: 0,
        thumbRx: 0,
        thumbRy: 0,
      }),
      false
    );
    expect(host.reports).toHaveLength(0);

    host.emitPacket(
      '@guest1:s',
      encodeGamepadInputFrame({
        slot: 0,
        seq: 10,
        buttons: 0x1000,
        leftTrigger: 0,
        rightTrigger: 0,
        thumbLx: 100,
        thumbLy: 0,
        thumbRx: 0,
        thumbRy: 0,
      }),
      false
    );
    host.emitPacket(
      '@guest1:s',
      encodeGamepadInputFrame({
        slot: 0,
        seq: 9,
        buttons: 0,
        leftTrigger: 0,
        rightTrigger: 0,
        thumbLx: 0,
        thumbLy: 0,
        thumbRx: 0,
        thumbRy: 0,
      }),
      false
    );
    expect(host.reports).toHaveLength(1);
    expect(host.reports[0]?.slot).toBe(0);

    // Peer disconnect revokes guest2's slot cleanly.
    hostPeers = ['@guest1:s'];
    host.session.syncCallState();
    await Promise.resolve();
    expect(host.plugged.has(1)).toBe(false);
    expect(host.session.slots[1]).toBeNull();

    // Stop screen share revokes all slots and hides advertisement.
    host.setScreenShare(false);
    await Promise.resolve();
    expect(host.plugged.size).toBe(0);
    expect(guest1.session.assignedSlot).toBeNull();
    expect(guest1.session.availableHosts['@host:s']).toBeUndefined();

    await host.session.reset();
    await guest1.session.reset();
    await guest2.session.reset();
  });

  it('drops rumble when muted', async () => {
    const playEffect = vi.fn().mockResolvedValue('complete');
    vi.stubGlobal('navigator', {
      getGamepads: () => [
        {
          connected: true,
          index: 0,
          id: 'Pad',
          mapping: 'standard',
          axes: [0, 0, 0, 0],
          buttons: [],
          vibrationActuator: { playEffect },
        },
      ],
    });
    const guest = createMeshPeer('@guest:s', { driverStatus: 'unsupported' });
    guest.session.attachCall();
    guest.emitPacket(
      '@host:s',
      encodeControlMessage({
        kind: 'host_state',
        active: true,
        autoAccept: false,
        slots: ['@guest:s', null, null, null],
      })
    );
    guest.session.setRumbleMuted(false);
    guest.emitPacket(
      '@host:s',
      encodeRumbleFrame({ slot: 0, largeMotor: 180, smallMotor: 90, ledNumber: 0, flags: 0 }),
      false
    );
    expect(playEffect).toHaveBeenCalledTimes(1);

    guest.session.setRumbleMuted(true);
    guest.emitPacket(
      '@host:s',
      encodeRumbleFrame({ slot: 0, largeMotor: 255, smallMotor: 255, ledNumber: 0, flags: 0 }),
      false
    );
    expect(playEffect).toHaveBeenCalledTimes(1);
    await guest.session.reset();
    vi.unstubAllGlobals();
  });
});

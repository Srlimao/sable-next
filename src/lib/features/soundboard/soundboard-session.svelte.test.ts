import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import type { CallDataPacket } from '#lib/features/call/call-transport.js';
import type { CoreEvent, RoomPowerLevelsView } from '#src/generated/protocol';
import type { SoundboardPlayer } from './soundboard-player';
import { SENDER_COOLDOWN_MS, SoundboardSession } from './soundboard-session.svelte.js';
import { decodeSoundboardPacket, encodeSoundboardPacket, SOUNDBOARD_EVENT_TYPE, SOUNDBOARD_TOPIC } from './types';

function createHarness(
  options: {
    deafened?: boolean;
    globalVolume?: number;
    participantVol?: number;
    canChangePowerLevels?: boolean;
    ownPowerLevel?: number;
    soundEventLevel?: number;
  } = {}
) {
  let nowMs = 1_000;
  let dataListener: ((packet: CallDataPacket) => void) | null = null;
  const eventListeners: ((event: CoreEvent) => void)[] = [];
  const published: { payload: Uint8Array; topic: string }[] = [];
  const played: { playId: string; url: string; gain?: number }[] = [];
  const stateEvents: Record<string, unknown[]> = {
    '!space:e': [
      {
        type: SOUNDBOARD_EVENT_TYPE,
        state_key: 's1',
        sender: '@alice:e',
        content: {
          v: 1,
          name: 'Horn',
          url: 'mxc://e/horn',
          emoji: '📯',
          volume: 1,
          duration_ms: 1500,
          trim_start_ms: 0,
          trim_end_ms: 1500,
          mime: 'audio/wav',
          size: 512,
        },
      },
    ],
  };

  const stopAll = vi.fn();
  const mockPlayer = {
    setOutputDevice: vi.fn(),
    evict: vi.fn(),
    stopAll,
    dispose: vi.fn(),
    playBuffer: vi.fn(() => ({ stop: vi.fn() })),
    playFromUrl: vi.fn((url: string, _fetch: unknown, opts: { playId: string; gain?: number }) => {
      played.push({ playId: opts.playId, url, gain: opts.gain });
      return Promise.resolve({ stop: vi.fn() });
    }),
  } as unknown as SoundboardPlayer;

  const sendEvent = vi.fn(() => Promise.resolve('$evt'));
  const fullState = vi.fn(({ room_id }: { room_id: string }) =>
    Promise.resolve(stateEvents[room_id] ?? [])
  );
  const eventsMap: Record<string, number> =
    options.soundEventLevel !== undefined ? { [SOUNDBOARD_EVENT_TYPE]: options.soundEventLevel } : {};
  const powerLevels: RoomPowerLevelsView = {
    ban: 50,
    events: eventsMap,
    events_default: 0,
    invite: 0,
    kick: 50,
    notifications_room: 50,
    redact: 50,
    state_default: 50,
    users: {},
    users_default: 0,
  };
  const setPowerLevel = vi.fn(
    ({ levels, level }: { levels: RoomPowerLevelsView; level: number }) =>
      Promise.resolve({
        ...levels,
        events: { ...levels.events, [SOUNDBOARD_EVENT_TYPE]: level },
      })
  );
  const permissionsFn = vi.fn(() =>
    Promise.resolve({
      own_power_level: options.ownPowerLevel ?? 100,
      can_change_power_levels: options.canChangePowerLevels ?? true,
    })
  );
  const powerLevelsFn = vi.fn(() => Promise.resolve(powerLevels));

  const call = {
    roomId: '!voice:e',
    active: true,
    deafened: options.deafened ?? false,
    ownIdentity: 'me',
    members: [
      {
        identity: 'peer1',
        user_id: '@bob:e',
        device_id: 'DEV1',
        joined_ts: 1,
        backend_id: null,
        screen_sharing: false,
      },
    ],
    publishData: vi.fn((payload: Uint8Array, opts: { topic: string }) => {
      published.push({ payload, topic: opts.topic });
      return Promise.resolve();
    }),
    onDataReceived: (listener: (packet: CallDataPacket) => void) => {
      dataListener = listener;
      return () => {
        if (dataListener === listener) dataListener = null;
      };
    },
  };

  const session = new SoundboardSession({
    core: {
      session: { user_id: '@alice:e' } as never,
      rpc: {
        room_state: { fullState, sendEvent },
        members: {
          permissions: permissionsFn,
          powerLevels: powerLevelsFn,
          setPowerLevel,
        },
      } as never,
      media: {
        fetchMedia: vi.fn(() => Promise.resolve(new Uint8Array([1, 2, 3]))),
        uploadMedia: vi.fn(() => Promise.resolve('mxc://e/uploaded')),
      } as never,
      subscribeEvents: (listener) => {
        eventListeners.push(listener);
        return () => {
          const idx = eventListeners.indexOf(listener);
          if (idx >= 0) eventListeners.splice(idx, 1);
        };
      },
    },
    roomList: {
      rooms: [],
      roomSpaces: () => undefined,
    },
    call,
    player: mockPlayer,
    now: () => nowMs,
    getGlobalVolume: () => options.globalVolume ?? 1,
    getParticipantVolume: () => options.participantVol ?? 1,
  });

  session.attachCall();
  return {
    session,
    call,
    mockPlayer,
    stopAll,
    published,
    played,
    sendEvent,
    fullState,
    setPowerLevel,
    advance: (ms: number) => {
      nowMs += ms;
    },
    emitPacket: (senderIdentity: string, payload: Uint8Array) => {
      dataListener?.({ payload, senderIdentity, topic: SOUNDBOARD_TOPIC, reliable: true });
    },
  };
}

describe('SoundboardSession', () => {
  it('loads and sorts sounds from room_state.fullState', async () => {
    const { session } = createHarness();
    await session.loadSpace('!space:e');
    expect(session.soundsForSpace('!space:e')).toHaveLength(1);
    expect(session.soundsForSpace('!space:e')[0]?.name).toBe('Horn');
    session.dispose();
  });

  it('ignores own echo and enforces sender cooldown and concurrency cap', () => {
    const { session, emitPacket, played, advance } = createHarness();
    const packet = (playId: string) =>
      encodeSoundboardPacket({
        v: 1,
        type: 'play',
        playId,
        soundId: 's1',
        spaceId: '!space:e',
        name: 'Horn',
        emoji: '📯',
        url: 'mxc://e/horn',
        volume: 1,
        trimStartMs: 0,
        trimEndMs: 5000,
      });

    emitPacket('me', packet('own-echo'));
    expect(played).toHaveLength(0);

    emitPacket('peer1', packet('p1'));
    expect(played).toHaveLength(1);

    // Within cooldown -> ignored
    emitPacket('peer1', packet('p2'));
    expect(played).toHaveLength(1);

    advance(SENDER_COOLDOWN_MS + 10);
    emitPacket('peer1', packet('p3'));
    expect(played).toHaveLength(2);

    // Already 2 concurrent from peer1 -> ignored even after cooldown
    advance(SENDER_COOLDOWN_MS + 10);
    emitPacket('peer1', packet('p4'));
    expect(played).toHaveLength(2);
    session.dispose();
  });

  it('respects deafened, global volume 0, and muted participant', () => {
    const packet = encodeSoundboardPacket({
      v: 1,
      type: 'play',
      playId: 'p1',
      soundId: 's1',
      spaceId: '!space:e',
      name: 'Horn',
      emoji: '📯',
      url: 'mxc://e/horn',
      volume: 1,
      trimStartMs: 0,
      trimEndMs: 1000,
    });

    const d1 = createHarness({ deafened: true });
    d1.emitPacket('peer1', packet);
    expect(d1.played).toHaveLength(0);
    d1.session.dispose();

    const d2 = createHarness({ globalVolume: 0 });
    d2.emitPacket('peer1', packet);
    expect(d2.played).toHaveLength(0);
    d2.session.dispose();

    const d3 = createHarness({ participantVol: 0 });
    d3.emitPacket('peer1', packet);
    expect(d3.played).toHaveLength(0);
    d3.session.dispose();
  });

  it('broadcasts catalog_updated when deleting a sound', async () => {
    const { session, sendEvent, published } = createHarness();
    await session.loadSpace('!space:e');
    await session.deleteSound('!space:e', 's1');

    expect(sendEvent).toHaveBeenCalledWith({
      room_id: '!space:e',
      event_type: SOUNDBOARD_EVENT_TYPE,
      state_key: 's1',
      content: {},
    });
    expect(published).toHaveLength(1);
    expect(decodeSoundboardPacket(published[0].payload)).toEqual({
      v: 1,
      type: 'catalog_updated',
      spaceId: '!space:e',
    });
    session.dispose();
  });

  it('does not re-run attachCall effect or call stopAll when playback starts', async () => {
    const { session, stopAll, emitPacket } = createHarness();
    await session.loadSpace('!space:e');
    const sound = session.soundsForSpace('!space:e')[0];

    const cleanup = $effect.root(() => {
      $effect(() => {
        session.attachCall();
        return () => {
          session.detachCall();
        };
      });
    });

    flushSync();
    const callsAfterAttach = stopAll.mock.calls.length;

    await session.playSound(sound);
    flushSync();

    expect(stopAll.mock.calls.length).toBe(callsAfterAttach);
    expect(session.activePlaybacks).toHaveLength(1);

    emitPacket(
      'peer1',
      encodeSoundboardPacket({
        v: 1,
        type: 'play',
        playId: 'remote-1',
        soundId: 's1',
        spaceId: '!space:e',
        name: 'Horn',
        emoji: '📯',
        url: 'mxc://e/horn',
        volume: 1,
        trimStartMs: 0,
        trimEndMs: 1500,
      })
    );
    flushSync();

    expect(stopAll.mock.calls.length).toBe(callsAfterAttach);
    expect(session.activePlaybacks).toHaveLength(2);
    cleanup();
    session.dispose();
  });

  it('auto-opens soundboard permissions for admins only when unset', async () => {
    const unset = createHarness({ canChangePowerLevels: true, ownPowerLevel: 100 });
    const openState = await unset.session.ensureOpenPermissions('!space:e');
    expect(unset.setPowerLevel).toHaveBeenCalledTimes(1);
    expect(openState.membersCanManage).toBe(true);
    expect(openState.canEdit).toBe(true);
    unset.session.dispose();

    const restricted = createHarness({
      canChangePowerLevels: true,
      ownPowerLevel: 100,
      soundEventLevel: 50,
    });
    const restrictedState = await restricted.session.ensureOpenPermissions('!space:e');
    expect(restricted.setPowerLevel).not.toHaveBeenCalled();
    expect(restrictedState.membersCanManage).toBe(false);
    restricted.session.dispose();
  });
});

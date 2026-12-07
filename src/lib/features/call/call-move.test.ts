import { describe, expect, test, vi } from 'vitest';

import { createCoreStub } from '#lib/core/__mocks__/context.js';
import { roomView } from '#lib/test-support/room-views.js';
import type { CoreEvent, MemberView, RoomListItemView } from '#src/generated/protocol';

import {
  CALL_MOVE_EVENT_TYPE,
  MOVE_MAX_AGE_MS,
  isFreshMoveEvent,
  parseCallMoveEvent,
  sendCallMove,
  watchCallMoves,
} from './call-move.js';

function eventPayload(overrides: Record<string, unknown> = {}) {
  return {
    type: CALL_MOVE_EVENT_TYPE,
    event_id: '$move-1',
    room_id: '!voice-a:example.org',
    sender: '@mod:example.org',
    origin_server_ts: 10_000,
    content: {
      v: 1,
      target_user_id: '@alice:example.org',
      target_room_id: '!voice-b:example.org',
    },
    ...overrides,
  };
}

function defaultPowerLevels(kick = 50) {
  return {
    ban: 50,
    kick,
    redact: 50,
    invite: 0,
    events_default: 0,
    state_default: 50,
    users_default: 0,
    events: {},
    users: {},
    notifications_room: 50,
  };
}

function makeMember(
  userId: string,
  powerLevel: number,
  membership: MemberView['membership'] = 'join',
  displayName = 'Moderator'
): MemberView {
  return {
    user_id: userId,
    display_name: displayName,
    avatar_url: null,
    real_name: displayName,
    real_avatar_url: null,
    power_level: powerLevel,
    membership,
    member_ts: null,
    kicked: false,
    service: false,
  };
}

function voiceRoom(overrides: Partial<RoomListItemView> = {}): RoomListItemView {
  return roomView({
    room_id: '!voice-b:example.org',
    name: 'Lounge B',
    display_name: 'Lounge B',
    room_kind: 'voice',
    state: 'joined',
    ...overrides,
  });
}

function setupWatcher(options?: {
  sourceKick?: number;
  targetKick?: number;
  sourceMember?: MemberView | null;
  targetMember?: MemberView | null;
  rules?: { require_acceptance: boolean; accepted: boolean };
  support?: { supported: boolean; can_join: boolean; has_focus: boolean };
  targetRoom?: RoomListItemView | undefined;
  active?: boolean;
  roomId?: string | null;
  microphoneEnabled?: boolean;
  cameraEnabled?: boolean;
  serviceUrl?: string | null;
  now?: () => number;
}) {
  let listener: ((event: CoreEvent) => void) | undefined;
  const sourceKick = options?.sourceKick ?? 50;
  const targetKick = options?.targetKick ?? 50;
  const sourceMember =
    options && 'sourceMember' in options ? options.sourceMember : makeMember('@mod:example.org', 50);
  const targetMember =
    options && 'targetMember' in options ? options.targetMember : makeMember('@mod:example.org', 50);

  const core = createCoreStub({
    session: {
      account_id: 'acc-1',
      user_id: '@alice:example.org',
      device_id: 'DEV1',
      homeserver: 'https://example.org',
      needs_reauth: false,
    },
    subscribeEvents: vi.fn((cb: (event: CoreEvent) => void) => {
      listener = cb;
      return () => {};
    }),
    rpc: {
      members: {
        powerLevels: vi.fn(({ room_id }: { room_id: string }) =>
          Promise.resolve(
            defaultPowerLevels(room_id === '!voice-a:example.org' ? sourceKick : targetKick)
          )
        ),
        member: vi.fn(({ room_id }: { room_id: string }) =>
          Promise.resolve(room_id === '!voice-a:example.org' ? sourceMember : targetMember)
        ),
      },
      room_state: {
        rules: vi.fn().mockResolvedValue(
          options?.rules ?? { require_acceptance: false, accepted: true }
        ),
      },
      calls: {
        support: vi.fn().mockResolvedValue(
          options?.support ?? { supported: true, can_join: true, has_focus: true }
        ),
      },
    },
  });

  const callSession = {
    active: options?.active ?? true,
    roomId: options?.roomId !== undefined ? options.roomId : '!voice-a:example.org',
    microphoneEnabled: options?.microphoneEnabled ?? true,
    transport: {
      connection: 'connected' as const,
      participants: [],
      microphoneEnabled: options?.microphoneEnabled ?? true,
      cameraEnabled: options?.cameraEnabled ?? false,
      screenShareEnabled: false,
    },
    switchTo: vi.fn().mockResolvedValue(undefined),
  };

  const targetRoom =
    options && 'targetRoom' in options ? options.targetRoom : voiceRoom();
  const onMoved = vi.fn();

  const stop = watchCallMoves({
    core,
    callSession,
    roomById: (id) => (id === '!voice-b:example.org' ? targetRoom : undefined),
    resolveServiceUrl: vi.fn().mockResolvedValue(options?.serviceUrl ?? 'https://lk.example.org'),
    onMoved,
    now: options?.now ?? (() => 20_000),
  });

  return {
    emit: (event: CoreEvent) => listener?.(event),
    callSession,
    onMoved,
    stop,
  };
}

describe('call-move', () => {
  test('parseCallMoveEvent parses valid events and rejects invalid ones', () => {
    expect(parseCallMoveEvent(eventPayload())).toEqual({
      eventId: '$move-1',
      roomId: '!voice-a:example.org',
      sender: '@mod:example.org',
      targetUserId: '@alice:example.org',
      targetRoomId: '!voice-b:example.org',
      originServerTs: 10_000,
    });
    expect(parseCallMoveEvent({ ...eventPayload(), type: 'm.room.message' })).toBeNull();
    expect(
      parseCallMoveEvent({
        ...eventPayload(),
        content: { v: 2, target_user_id: '@a:b', target_room_id: '!voice-b:example.org' },
      })
    ).toBeNull();
    expect(
      parseCallMoveEvent({
        ...eventPayload(),
        content: { v: 1, target_user_id: '@a:b' },
      })
    ).toBeNull();
    expect(
      parseCallMoveEvent({
        ...eventPayload(),
        content: {
          v: 1,
          target_user_id: '@alice:example.org',
          target_room_id: '!voice-a:example.org',
        },
      })
    ).toBeNull();
  });

  test('isFreshMoveEvent allows missing or recent timestamps and rejects stale ones', () => {
    expect(isFreshMoveEvent(null, 100_000)).toBe(true);
    expect(isFreshMoveEvent(50_000, 50_000 + MOVE_MAX_AGE_MS)).toBe(true);
    expect(isFreshMoveEvent(50_000, 50_000 + MOVE_MAX_AGE_MS + 1)).toBe(false);
  });

  test('sendCallMove sends raw Matrix room event', async () => {
    const sendRawEvent = vi.fn().mockResolvedValue('$ev1');
    const core = createCoreStub({
      rpc: { messages: { sendRawEvent } },
    });

    await sendCallMove(
      core.rpc,
      '!voice-a:example.org',
      '@bob:example.org',
      '!voice-b:example.org'
    );
    expect(sendRawEvent).toHaveBeenCalledWith({
      room_id: '!voice-a:example.org',
      event_type: CALL_MOVE_EVENT_TYPE,
      content: {
        v: 1,
        target_user_id: '@bob:example.org',
        target_room_id: '!voice-b:example.org',
      },
      persona: null,
    });
  });

  test('watchCallMoves switches active call when moderator in both rooms moves local user', async () => {
    const { emit, callSession, onMoved, stop } = setupWatcher({
      microphoneEnabled: false,
      cameraEnabled: true,
      serviceUrl: 'https://sfu.example.org',
    });

    emit({ type: 'widget_room_event', event: eventPayload() });
    await vi.waitFor(() => {
      expect(callSession.switchTo).toHaveBeenCalledTimes(1);
    });
    expect(callSession.switchTo).toHaveBeenCalledWith(
      '!voice-b:example.org',
      { microphone: false, camera: true },
      'https://sfu.example.org'
    );
    expect(onMoved).toHaveBeenCalledWith({
      fromRoomId: '!voice-a:example.org',
      targetRoomId: '!voice-b:example.org',
      targetRoomName: 'Lounge B',
      senderName: 'Moderator',
    });

    // Duplicate event_id is ignored
    emit({ type: 'widget_room_event', event: eventPayload() });
    await Promise.resolve();
    expect(callSession.switchTo).toHaveBeenCalledTimes(1);
    stop();
  });

  test('watchCallMoves rejects sender without kick power in source or target room or not joined in target', async () => {
    const noSourceMod = setupWatcher({
      sourceMember: makeMember('@mod:example.org', 10),
    });
    noSourceMod.emit({ type: 'widget_room_event', event: eventPayload() });
    await new Promise((r) => setTimeout(r, 10));
    expect(noSourceMod.callSession.switchTo).not.toHaveBeenCalled();
    noSourceMod.stop();

    const noTargetMod = setupWatcher({
      targetMember: makeMember('@mod:example.org', 10),
    });
    noTargetMod.emit({ type: 'widget_room_event', event: eventPayload() });
    await new Promise((r) => setTimeout(r, 10));
    expect(noTargetMod.callSession.switchTo).not.toHaveBeenCalled();
    noTargetMod.stop();

    const notJoinedTarget = setupWatcher({
      targetMember: makeMember('@mod:example.org', 50, 'invite'),
    });
    notJoinedTarget.emit({ type: 'widget_room_event', event: eventPayload() });
    await new Promise((r) => setTimeout(r, 10));
    expect(notJoinedTarget.callSession.switchTo).not.toHaveBeenCalled();
    notJoinedTarget.stop();
  });

  test('watchCallMoves rejects non-voice, unjoined, unaccepted-rules, or unsupported target rooms', async () => {
    const textTarget = setupWatcher({ targetRoom: voiceRoom({ room_kind: 'text' }) });
    textTarget.emit({ type: 'widget_room_event', event: eventPayload() });
    await new Promise((r) => setTimeout(r, 10));
    expect(textTarget.callSession.switchTo).not.toHaveBeenCalled();
    textTarget.stop();

    const invitedTarget = setupWatcher({ targetRoom: voiceRoom({ state: 'invited' }) });
    invitedTarget.emit({ type: 'widget_room_event', event: eventPayload() });
    await new Promise((r) => setTimeout(r, 10));
    expect(invitedTarget.callSession.switchTo).not.toHaveBeenCalled();
    invitedTarget.stop();

    const blockedRules = setupWatcher({ rules: { require_acceptance: true, accepted: false } });
    blockedRules.emit({ type: 'widget_room_event', event: eventPayload() });
    await new Promise((r) => setTimeout(r, 10));
    expect(blockedRules.callSession.switchTo).not.toHaveBeenCalled();
    blockedRules.stop();

    const unsupported = setupWatcher({
      support: { supported: true, can_join: false, has_focus: true },
    });
    unsupported.emit({ type: 'widget_room_event', event: eventPayload() });
    await new Promise((r) => setTimeout(r, 10));
    expect(unsupported.callSession.switchTo).not.toHaveBeenCalled();
    unsupported.stop();
  });

  test('watchCallMoves ignores wrong target, self-sent, wrong active room, stale events, and mid-flight leave', async () => {
    const { emit, callSession, stop } = setupWatcher({ now: () => 200_000 });

    emit({
      type: 'widget_room_event',
      event: eventPayload({
        event_id: '$wrong-target',
        origin_server_ts: 195_000,
        content: { v: 1, target_user_id: '@bob:example.org', target_room_id: '!voice-b:example.org' },
      }),
    });
    emit({
      type: 'widget_room_event',
      event: eventPayload({ event_id: '$self', sender: '@alice:example.org', origin_server_ts: 195_000 }),
    });
    emit({
      type: 'widget_room_event',
      event: eventPayload({ event_id: '$wrong-room', room_id: '!other:example.org', origin_server_ts: 195_000 }),
    });
    emit({
      type: 'widget_room_event',
      event: eventPayload({ event_id: '$stale', origin_server_ts: 10_000 }),
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(callSession.switchTo).not.toHaveBeenCalled();

    // User leaves call before async checks complete
    emit({
      type: 'widget_room_event',
      event: eventPayload({ event_id: '$midflight', origin_server_ts: 195_000 }),
    });
    callSession.active = false;
    await new Promise((r) => setTimeout(r, 10));
    expect(callSession.switchTo).not.toHaveBeenCalled();
    stop();
  });
});

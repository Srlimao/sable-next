import { describe, expect, test, vi } from 'vitest';

import { createCoreStub } from '#lib/core/__mocks__/context.js';
import type { CoreEvent } from '#src/generated/protocol';

import {
  CALL_DISCONNECT_EVENT_TYPE,
  DISCONNECT_MAX_AGE_MS,
  isFreshDisconnectEvent,
  parseCallDisconnectEvent,
  sendCallDisconnect,
  watchCallDisconnects,
} from './call-disconnect.js';

function eventPayload(overrides: Record<string, unknown> = {}) {
  return {
    type: CALL_DISCONNECT_EVENT_TYPE,
    event_id: '$disc-1',
    room_id: '!voice:example.org',
    sender: '@mod:example.org',
    origin_server_ts: 10_000,
    content: {
      v: 1,
      target_user_id: '@alice:example.org',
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

describe('call-disconnect', () => {
  test('parseCallDisconnectEvent parses valid events and rejects invalid ones', () => {
    expect(parseCallDisconnectEvent(eventPayload())).toEqual({
      eventId: '$disc-1',
      roomId: '!voice:example.org',
      sender: '@mod:example.org',
      targetUserId: '@alice:example.org',
      originServerTs: 10_000,
    });
    expect(parseCallDisconnectEvent({ ...eventPayload(), type: 'm.room.message' })).toBeNull();
    expect(
      parseCallDisconnectEvent({ ...eventPayload(), content: { v: 2, target_user_id: '@a:b' } })
    ).toBeNull();
    expect(parseCallDisconnectEvent({ ...eventPayload(), content: { v: 1 } })).toBeNull();
  });

  test('isFreshDisconnectEvent allows missing or recent timestamps and rejects stale ones', () => {
    expect(isFreshDisconnectEvent(null, 100_000)).toBe(true);
    expect(isFreshDisconnectEvent(50_000, 50_000 + DISCONNECT_MAX_AGE_MS)).toBe(true);
    expect(isFreshDisconnectEvent(50_000, 50_000 + DISCONNECT_MAX_AGE_MS + 1)).toBe(false);
  });

  test('sendCallDisconnect sends raw Matrix room event', async () => {
    const sendRawEvent = vi.fn().mockResolvedValue('$ev1');
    const core = createCoreStub({
      rpc: { messages: { sendRawEvent } },
    });

    await sendCallDisconnect(core.rpc, '!voice:example.org', '@bob:example.org');
    expect(sendRawEvent).toHaveBeenCalledWith({
      room_id: '!voice:example.org',
      event_type: CALL_DISCONNECT_EVENT_TYPE,
      content: { v: 1, target_user_id: '@bob:example.org' },
      persona: null,
    });
  });

  test('watchCallDisconnects leaves active call when moderator disconnects local user', async () => {
    let listener: ((event: CoreEvent) => void) | undefined;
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
          powerLevels: vi.fn().mockResolvedValue(defaultPowerLevels(50)),
          member: vi.fn().mockResolvedValue({
            user_id: '@mod:example.org',
            display_name: 'Moderator',
            avatar_url: null,
            real_name: 'Moderator',
            real_avatar_url: null,
            power_level: 50,
            membership: 'join',
            member_ts: null,
            kicked: false,
            service: false,
          }),
        },
      },
    });
    const leave = vi.fn().mockResolvedValue(undefined);
    const onDisconnected = vi.fn();

    const stop = watchCallDisconnects({
      core,
      callSession: { active: true, roomId: '!voice:example.org', leave },
      onDisconnected,
      now: () => 20_000,
    });

    listener?.({ type: 'widget_room_event', event: eventPayload() });
    await vi.waitFor(() => {
      expect(leave).toHaveBeenCalledTimes(1);
    });
    expect(onDisconnected).toHaveBeenCalledWith('Moderator');

    // Duplicate event_id is ignored
    listener?.({ type: 'widget_room_event', event: eventPayload() });
    await Promise.resolve();
    expect(leave).toHaveBeenCalledTimes(1);
    stop();
  });

  test('watchCallDisconnects ignores spoofed non-mod, wrong target, wrong room, and stale events', async () => {
    let listener: ((event: CoreEvent) => void) | undefined;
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
          powerLevels: vi.fn().mockResolvedValue(defaultPowerLevels(50)),
          member: vi.fn().mockResolvedValue({
            user_id: '@pleb:example.org',
            display_name: 'Pleb',
            avatar_url: null,
            real_name: 'Pleb',
            real_avatar_url: null,
            power_level: 0,
            membership: 'join',
            member_ts: null,
            kicked: false,
            service: false,
          }),
        },
      },
    });
    const leave = vi.fn().mockResolvedValue(undefined);

    const stop = watchCallDisconnects({
      core,
      callSession: { active: true, roomId: '!voice:example.org', leave },
      now: () => 100_000,
    });

    // Non-moderator sender
    listener?.({
      type: 'widget_room_event',
      event: eventPayload({ event_id: '$e1', sender: '@pleb:example.org', origin_server_ts: 90_000 }),
    });
    // Different target user
    listener?.({
      type: 'widget_room_event',
      event: eventPayload({
        event_id: '$e2',
        origin_server_ts: 90_000,
        content: { v: 1, target_user_id: '@bob:example.org' },
      }),
    });
    // Self-targeted by self
    listener?.({
      type: 'widget_room_event',
      event: eventPayload({
        event_id: '$e3',
        sender: '@alice:example.org',
        origin_server_ts: 90_000,
      }),
    });
    // Different room
    listener?.({
      type: 'widget_room_event',
      event: eventPayload({ event_id: '$e4', room_id: '!other:example.org', origin_server_ts: 90_000 }),
    });
    // Stale event (> 60s old)
    listener?.({
      type: 'widget_room_event',
      event: eventPayload({ event_id: '$e5', origin_server_ts: 10_000 }),
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(leave).not.toHaveBeenCalled();
    stop();
  });
});

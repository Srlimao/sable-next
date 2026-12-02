import { describe, expect, it, vi } from 'vitest';
import {
  GamepadPoller,
  listConnectedGamepads,
  quantizeAxis,
  readGamepadState,
} from './gamepad-poller';
import { neutralGamepadState, type GamepadInputState } from './protocol';

function fakeGamepad(overrides: Partial<Gamepad> & { vibrationActuator?: unknown } = {}): Gamepad {
  const buttons = Array.from({ length: 17 }, () => ({
    pressed: false,
    touched: false,
    value: 0,
  }));
  return {
    axes: [0, 0, 0, 0],
    buttons,
    connected: true,
    id: 'Xbox Wireless Controller',
    index: 0,
    mapping: 'standard',
    timestamp: 0,
    hapticActuators: [],
    ...overrides,
  } as Gamepad;
}

describe('gamepad-poller', () => {
  it('quantizes axes with deadzone and Y-axis inversion', () => {
    expect(quantizeAxis(0.02, false)).toBe(0);
    expect(quantizeAxis(-0.03, true)).toBe(0);
    expect(quantizeAxis(1, false)).toBe(32767);
    expect(quantizeAxis(-1, false)).toBe(-32768);
    expect(quantizeAxis(-1, true)).toBe(32767); // W3C up (-1) -> XInput up (+32767)
    expect(quantizeAxis(1, true)).toBe(-32768); // W3C down (+1) -> XInput down (-32768)
  });

  it('maps standard gamepad buttons and triggers to XInput state', () => {
    const pad = fakeGamepad({ axes: [1, -1, 0, 1] });
    const buttons = pad.buttons as { pressed: boolean; touched: boolean; value: number }[];
    buttons[0] = { pressed: true, touched: true, value: 1 }; // A -> 0x1000
    buttons[5] = { pressed: true, touched: true, value: 1 }; // RB -> 0x0200
    buttons[12] = { pressed: true, touched: true, value: 1 }; // D-pad Up -> 0x0001
    buttons[6] = { pressed: true, touched: true, value: 0.5 }; // LT -> ~128
    buttons[7] = { pressed: true, touched: true, value: 1 }; // RT -> 255

    const state = readGamepadState(pad);
    expect(state.buttons).toBe(0x1201);
    expect(state.leftTrigger).toBe(128);
    expect(state.rightTrigger).toBe(255);
    expect(state.thumbLx).toBe(32767);
    expect(state.thumbLy).toBe(32767);
    expect(state.thumbRy).toBe(-32768);
  });

  it('emits on state change, heartbeat interval, and neutral frame on stop', () => {
    vi.useFakeTimers();
    let nowMs = 0;
    const emitted: GamepadInputState[] = [];
    const buttons = Array.from({ length: 17 }, () => ({
      pressed: false,
      touched: false,
      value: 0,
    }));
    const pad = fakeGamepad({ buttons });
    const poller = new GamepadPoller({
      pollIntervalMs: 8,
      heartbeatMs: 100,
      getGamepads: () => [pad],
      now: () => nowMs,
      onState: (state) => emitted.push(state),
    });

    poller.start();
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toEqual(neutralGamepadState());

    nowMs = 16;
    vi.advanceTimersByTime(16);
    expect(emitted).toHaveLength(1); // unchanged and before heartbeat

    buttons[0] = { pressed: true, touched: true, value: 1 };
    nowMs = 24;
    vi.advanceTimersByTime(8);
    expect(emitted).toHaveLength(2);
    expect(emitted[1]?.buttons).toBe(0x1000);

    nowMs = 130;
    vi.advanceTimersByTime(106);
    expect(emitted.length).toBeGreaterThanOrEqual(3);

    const countBeforeStop = emitted.length;
    poller.stop();
    expect(emitted).toHaveLength(countBeforeStop + 1);
    expect(emitted.at(-1)).toEqual(neutralGamepadState());
    vi.useRealTimers();
  });

  it('forwards dual-rumble to vibrationActuator', () => {
    const playEffect = vi.fn().mockResolvedValue('complete');
    const reset = vi.fn().mockResolvedValue('complete');
    const pad = fakeGamepad({
      vibrationActuator: { playEffect, reset } as unknown as GamepadHapticActuator,
    });
    const poller = new GamepadPoller({
      getGamepads: () => [pad],
      onState: () => {},
    });

    poller.applyRumble(255, 128);
    expect(playEffect).toHaveBeenCalledWith(
      'dual-rumble',
      expect.objectContaining({
        strongMagnitude: 1,
        weakMagnitude: 128 / 255,
      })
    );
  });

  it('prioritizes standard-mapped gamepads over non-standard HID devices', () => {
    const hid0 = fakeGamepad({ index: 0, id: 'If_Hid', mapping: '' });
    const hid1 = fakeGamepad({ index: 1, id: 'Headset Receiver', mapping: '' });
    const buttons = Array.from({ length: 17 }, () => ({
      pressed: false,
      touched: false,
      value: 0,
    }));
    buttons[0] = { pressed: true, touched: true, value: 1 };
    const xbox = fakeGamepad({
      index: 3,
      id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)',
      mapping: 'standard',
      buttons,
    });

    const list = listConnectedGamepads(() => [hid0, hid1, null, xbox]);
    expect(list.map((d) => d.index)).toEqual([3, 0, 1]);

    const emitted: GamepadInputState[] = [];
    const poller = new GamepadPoller({
      getGamepads: () => [hid0, hid1, null, xbox],
      onState: (state) => emitted.push(state),
    });
    poller.start();
    poller.tick();
    expect(emitted.at(-1)?.buttons).toBe(0x1000);
    poller.stop();
  });
});

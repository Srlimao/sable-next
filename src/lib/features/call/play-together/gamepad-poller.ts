import {
  neutralGamepadState,
  type GamepadInputState,
} from './protocol';

export interface ConnectedGamepad {
  index: number;
  id: string;
  mapping: GamepadMappingType;
}

export interface GamepadPollerOptions {
  pollIntervalMs?: number;
  heartbeatMs?: number;
  deadzone?: number;
  onState: (state: GamepadInputState) => void;
  onDevicesChanged?: (devices: ConnectedGamepad[]) => void;
  getGamepads?: () => readonly (Gamepad | null)[];
  now?: () => number;
}

const DEFAULT_POLL_MS = 8; // ~120 Hz
const DEFAULT_HEARTBEAT_MS = 100;
const DEFAULT_DEADZONE = 0.04;
const RUMBLE_DURATION_MS = 400;

// W3C Standard Gamepad button indices -> X360Button bitmask.
const STANDARD_BUTTON_MAP: ReadonlyArray<readonly [index: number, bit: number]> = [
  [0, 0x1000], // A
  [1, 0x2000], // B
  [2, 0x4000], // X
  [3, 0x8000], // Y
  [4, 0x0100], // LB
  [5, 0x0200], // RB
  [8, 0x0020], // Back
  [9, 0x0010], // Start
  [10, 0x0040], // LS
  [11, 0x0080], // RS
  [12, 0x0001], // D-pad Up
  [13, 0x0002], // D-pad Down
  [14, 0x0004], // D-pad Left
  [15, 0x0008], // D-pad Right
  [16, 0x0400], // Guide
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function quantizeTrigger(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(clamp(value, 0, 1) * 255);
}

/**
 * Quantizes a W3C Gamepad axis (`-1..1`) into signed 16-bit XInput range (`-32768..32767`),
 * applying an axial deadzone and optional Y-axis inversion (`-1 = up` -> `+32767 = up`).
 */
export function quantizeAxis(raw: number, invertY: boolean, deadzone = DEFAULT_DEADZONE): number {
  if (!Number.isFinite(raw)) return 0;
  const clamped = clamp(raw, -1, 1);
  if (Math.abs(clamped) < deadzone) return 0;
  const sign = clamped < 0 ? -1 : 1;
  const rescaled = (Math.abs(clamped) - deadzone) / (1 - deadzone);
  const oriented = sign * rescaled * (invertY ? -1 : 1);
  return oriented >= 0 ? Math.round(oriented * 32767) : Math.round(oriented * 32768);
}

export function readGamepadState(
  gamepad: Pick<Gamepad, 'buttons' | 'axes'>,
  deadzone = DEFAULT_DEADZONE
): GamepadInputState {
  let buttons = 0;
  for (const [index, bit] of STANDARD_BUTTON_MAP) {
    if (gamepad.buttons[index]?.pressed) buttons |= bit;
  }
  const leftTrigger = quantizeTrigger(gamepad.buttons[6]?.value ?? 0);
  const rightTrigger = quantizeTrigger(gamepad.buttons[7]?.value ?? 0);
  const thumbLx = quantizeAxis(gamepad.axes[0] ?? 0, false, deadzone);
  const thumbLy = quantizeAxis(gamepad.axes[1] ?? 0, true, deadzone);
  const thumbRx = quantizeAxis(gamepad.axes[2] ?? 0, false, deadzone);
  const thumbRy = quantizeAxis(gamepad.axes[3] ?? 0, true, deadzone);
  return {
    buttons,
    leftTrigger,
    rightTrigger,
    thumbLx,
    thumbLy,
    thumbRx,
    thumbRy,
  };
}

export function statesEqual(a: GamepadInputState, b: GamepadInputState): boolean {
  return (
    a.buttons === b.buttons &&
    a.leftTrigger === b.leftTrigger &&
    a.rightTrigger === b.rightTrigger &&
    a.thumbLx === b.thumbLx &&
    a.thumbLy === b.thumbLy &&
    a.thumbRx === b.thumbRx &&
    a.thumbRy === b.thumbRy
  );
}

export function listConnectedGamepads(
  getGamepads: () => readonly (Gamepad | null)[] = () =>
    typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function'
      ? navigator.getGamepads()
      : []
): ConnectedGamepad[] {
  const list: ConnectedGamepad[] = [];
  for (const pad of getGamepads()) {
    if (!pad || !pad.connected) continue;
    list.push({ index: pad.index, id: pad.id, mapping: pad.mapping });
  }
  return list.sort((a, b) => {
    const aStd = a.mapping === 'standard' ? 0 : 1;
    const bStd = b.mapping === 'standard' ? 0 : 1;
    return aStd - bStd || a.index - b.index;
  });
}

export class GamepadPoller {
  readonly #pollIntervalMs: number;
  readonly #heartbeatMs: number;
  readonly #deadzone: number;
  readonly #onState: (state: GamepadInputState) => void;
  readonly #onDevicesChanged?: (devices: ConnectedGamepad[]) => void;
  readonly #getGamepads: () => readonly (Gamepad | null)[];
  readonly #now: () => number;

  #selectedIndex: number | null = null;
  #timer: ReturnType<typeof setInterval> | undefined;
  #lastSent: GamepadInputState = neutralGamepadState();
  #lastSentAt = 0;
  #lastDevicesKey = '';
  #running = false;
  #listeningEvents = false;

  constructor(options: GamepadPollerOptions) {
    this.#pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_MS;
    this.#heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this.#deadzone = options.deadzone ?? DEFAULT_DEADZONE;
    this.#onState = options.onState;
    this.#onDevicesChanged = options.onDevicesChanged;
    this.#getGamepads =
      options.getGamepads ??
      (() =>
        typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function'
          ? navigator.getGamepads()
          : []);
    this.#now = options.now ?? (() => performance.now());
  }

  getDevices(): ConnectedGamepad[] {
    return listConnectedGamepads(this.#getGamepads);
  }

  selectGamepad(index: number | null): void {
    this.#selectedIndex = index;
  }

  watchDevices(): () => void {
    this.#emitDevices();
    if (typeof window === 'undefined' || this.#listeningEvents) {
      return () => {};
    }
    this.#listeningEvents = true;
    const onChange = () => {
      this.#emitDevices();
    };
    window.addEventListener('gamepadconnected', onChange);
    window.addEventListener('gamepaddisconnected', onChange);
    return () => {
      this.#listeningEvents = false;
      window.removeEventListener('gamepadconnected', onChange);
      window.removeEventListener('gamepaddisconnected', onChange);
    };
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#lastSent = neutralGamepadState();
    this.#lastSentAt = this.#now();
    this.#onState(this.#lastSent);
    this.#timer = setInterval(() => {
      this.tick();
    }, this.#pollIntervalMs);
  }

  stop(): void {
    if (!this.#running) return;
    this.#running = false;
    if (this.#timer !== undefined) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
    const neutral = neutralGamepadState();
    this.#lastSent = neutral;
    this.#lastSentAt = this.#now();
    this.#onState(neutral);
  }

  tick(): void {
    if (!this.#running) return;
    const pads = this.#getGamepads();
    const devicesKey = pads
      .filter((pad): pad is Gamepad => Boolean(pad?.connected))
      .map((pad) => `${pad.index}:${pad.id}`)
      .join('\u0000');
    if (devicesKey !== this.#lastDevicesKey) {
      this.#lastDevicesKey = devicesKey;
      this.#emitDevices();
    }
    const pad = this.#activeGamepad(pads);
    const next = pad ? readGamepadState(pad, this.#deadzone) : neutralGamepadState();
    const now = this.#now();
    if (!statesEqual(next, this.#lastSent) || now - this.#lastSentAt >= this.#heartbeatMs) {
      this.#lastSent = next;
      this.#lastSentAt = now;
      this.#onState(next);
    }
  }

  applyRumble(largeMotor: number, smallMotor: number): void {
    const pad = this.#activeGamepad() as
      | (Gamepad & {
          vibrationActuator?: {
            playEffect?: (
              type: string,
              params: {
                startDelay?: number;
                duration: number;
                weakMagnitude: number;
                strongMagnitude: number;
              }
            ) => Promise<unknown>;
          };
        })
      | undefined;
    const actuator = pad?.vibrationActuator;
    if (!actuator || typeof actuator.playEffect !== 'function') return;
    void actuator
      .playEffect('dual-rumble', {
        startDelay: 0,
        duration: RUMBLE_DURATION_MS,
        strongMagnitude: clamp(largeMotor / 255, 0, 1),
        weakMagnitude: clamp(smallMotor / 255, 0, 1),
      })
      .catch(() => {});
  }

  #activeGamepad(pads: readonly (Gamepad | null)[] = this.#getGamepads()): Gamepad | undefined {
    if (this.#selectedIndex !== null) {
      const selected = pads[this.#selectedIndex];
      if (selected && selected.connected) return selected;
    }
    let fallback: Gamepad | undefined;
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      if (pad.mapping === 'standard') return pad;
      fallback ??= pad;
    }
    return fallback;
  }

  #emitDevices(): void {
    const devices = this.getDevices();
    this.#lastDevicesKey = devices.map((pad) => `${pad.index}:${pad.id}`).join('\u0000');
    this.#onDevicesChanged?.(devices);
  }
}

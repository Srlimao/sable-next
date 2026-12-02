export const PLAY_TOGETHER_TOPIC = 'sable.play-together.v1';
export const PLAY_TOGETHER_SLOTS = 4;

const PROTOCOL_VERSION = 1;
const MSG_CONTROL_JSON = 0x01;
const MSG_GAMEPAD_INPUT = 0x02;
const MSG_RUMBLE = 0x03;

const HEADER_CONTROL = (PROTOCOL_VERSION << 4) | MSG_CONTROL_JSON;
const HEADER_INPUT = (PROTOCOL_VERSION << 4) | MSG_GAMEPAD_INPUT;
const HEADER_RUMBLE = (PROTOCOL_VERSION << 4) | MSG_RUMBLE;

export const GAMEPAD_INPUT_FRAME_BYTES = 18;
export const GAMEPAD_NATIVE_REPORT_BYTES = 14;
export const RUMBLE_FRAME_BYTES = 6;

export type PlayTogetherControlMessage =
  | {
      kind: 'host_state';
      active: boolean;
      autoAccept: boolean;
      slots: (string | null)[];
    }
  | {
      kind: 'request_slot';
      hostIdentity: string;
      preferredSlot?: number;
    }
  | {
      kind: 'cancel_request';
      hostIdentity: string;
    }
  | {
      kind: 'release_slot';
      hostIdentity: string;
      slot: number;
    }
  | {
      kind: 'request_denied';
      targetIdentity: string;
    };

export interface GamepadInputState {
  buttons: number;
  leftTrigger: number;
  rightTrigger: number;
  thumbLx: number;
  thumbLy: number;
  thumbRx: number;
  thumbRy: number;
}

export interface GamepadInputFrame extends GamepadInputState {
  slot: number;
  seq: number;
}

export interface RumbleFrame {
  slot: number;
  largeMotor: number;
  smallMotor: number;
  ledNumber: number;
  flags: number;
}

export type DecodedPlayTogetherPacket =
  | { kind: 'control'; message: PlayTogetherControlMessage }
  | { kind: 'input'; frame: GamepadInputFrame }
  | { kind: 'rumble'; frame: RumbleFrame };

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function neutralGamepadState(): GamepadInputState {
  return {
    buttons: 0,
    leftTrigger: 0,
    rightTrigger: 0,
    thumbLx: 0,
    thumbLy: 0,
    thumbRx: 0,
    thumbRy: 0,
  };
}

export function isValidSlot(slot: unknown): slot is number {
  return Number.isInteger(slot) && (slot as number) >= 0 && (slot as number) < PLAY_TOGETHER_SLOTS;
}

export function isNewerSeq(next: number, prev: number): boolean {
  const diff = (next - prev) & 0xffff;
  return diff > 0 && diff < 0x8000;
}

export function encodeControlMessage(message: PlayTogetherControlMessage): Uint8Array {
  const json = textEncoder.encode(JSON.stringify(message));
  const out = new Uint8Array(1 + json.byteLength);
  out[0] = HEADER_CONTROL;
  out.set(json, 1);
  return out;
}

export function encodeGamepadInputFrame(frame: GamepadInputFrame): Uint8Array {
  const out = new Uint8Array(GAMEPAD_INPUT_FRAME_BYTES);
  const view = new DataView(out.buffer);
  view.setUint8(0, HEADER_INPUT);
  view.setUint8(1, frame.slot & 0xff);
  view.setUint16(2, frame.seq & 0xffff, true);
  view.setUint16(4, frame.buttons & 0xffff, true);
  view.setUint8(6, frame.leftTrigger & 0xff);
  view.setUint8(7, frame.rightTrigger & 0xff);
  view.setInt16(8, frame.thumbLx, true);
  view.setInt16(10, frame.thumbLy, true);
  view.setInt16(12, frame.thumbRx, true);
  view.setInt16(14, frame.thumbRy, true);
  view.setUint16(16, 0, true);
  return out;
}

/** Extracts the 14-byte native report (`buttons..reserved`) from an 18-byte input frame. */
export function extractNativeGamepadReport(payload: Uint8Array): Uint8Array | null {
  if (payload.byteLength !== GAMEPAD_INPUT_FRAME_BYTES || payload[0] !== HEADER_INPUT) {
    return null;
  }
  return payload.subarray(4, GAMEPAD_INPUT_FRAME_BYTES);
}

export function encodeRumbleFrame(frame: RumbleFrame): Uint8Array {
  const out = new Uint8Array(RUMBLE_FRAME_BYTES);
  out[0] = HEADER_RUMBLE;
  out[1] = frame.slot & 0xff;
  out[2] = frame.largeMotor & 0xff;
  out[3] = frame.smallMotor & 0xff;
  out[4] = frame.ledNumber & 0xff;
  out[5] = frame.flags & 0xff;
  return out;
}

function validateControlMessage(raw: unknown): PlayTogetherControlMessage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  switch (obj.kind) {
    case 'host_state': {
      if (
        typeof obj.active !== 'boolean' ||
        typeof obj.autoAccept !== 'boolean' ||
        !Array.isArray(obj.slots) ||
        obj.slots.length !== PLAY_TOGETHER_SLOTS
      ) {
        return null;
      }
      const slots: (string | null)[] = [];
      for (const entry of obj.slots as unknown[]) {
        if (entry !== null && (typeof entry !== 'string' || entry.length === 0)) return null;
        slots.push(entry);
      }
      return { kind: 'host_state', active: obj.active, autoAccept: obj.autoAccept, slots };
    }
    case 'request_slot':
      if (typeof obj.hostIdentity !== 'string' || !obj.hostIdentity) return null;
      if (obj.preferredSlot !== undefined && !isValidSlot(obj.preferredSlot)) return null;
      return {
        kind: 'request_slot',
        hostIdentity: obj.hostIdentity,
        ...(obj.preferredSlot !== undefined ? { preferredSlot: obj.preferredSlot } : {}),
      };
    case 'cancel_request':
      if (typeof obj.hostIdentity !== 'string' || !obj.hostIdentity) return null;
      return { kind: 'cancel_request', hostIdentity: obj.hostIdentity };
    case 'release_slot':
      if (typeof obj.hostIdentity !== 'string' || !obj.hostIdentity || !isValidSlot(obj.slot)) {
        return null;
      }
      return { kind: 'release_slot', hostIdentity: obj.hostIdentity, slot: obj.slot };
    case 'request_denied':
      if (typeof obj.targetIdentity !== 'string' || !obj.targetIdentity) return null;
      return { kind: 'request_denied', targetIdentity: obj.targetIdentity };
    default:
      return null;
  }
}

export function decodePlayTogetherPacket(payload: Uint8Array): DecodedPlayTogetherPacket | null {
  if (payload.byteLength < 2) return null;
  const header = payload[0];
  if (header === HEADER_CONTROL) {
    try {
      const parsed: unknown = JSON.parse(textDecoder.decode(payload.subarray(1)));
      const message = validateControlMessage(parsed);
      return message ? { kind: 'control', message } : null;
    } catch {
      return null;
    }
  }
  if (header === HEADER_INPUT) {
    if (payload.byteLength !== GAMEPAD_INPUT_FRAME_BYTES) return null;
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const slot = view.getUint8(1);
    if (!isValidSlot(slot)) return null;
    return {
      kind: 'input',
      frame: {
        slot,
        seq: view.getUint16(2, true),
        buttons: view.getUint16(4, true),
        leftTrigger: view.getUint8(6),
        rightTrigger: view.getUint8(7),
        thumbLx: view.getInt16(8, true),
        thumbLy: view.getInt16(10, true),
        thumbRx: view.getInt16(12, true),
        thumbRy: view.getInt16(14, true),
      },
    };
  }
  if (header === HEADER_RUMBLE) {
    if (payload.byteLength !== RUMBLE_FRAME_BYTES) return null;
    const slot = payload[1];
    if (!isValidSlot(slot)) return null;
    return {
      kind: 'rumble',
      frame: {
        slot,
        largeMotor: payload[2],
        smallMotor: payload[3],
        ledNumber: payload[4],
        flags: payload[5],
      },
    };
  }
  return null;
}

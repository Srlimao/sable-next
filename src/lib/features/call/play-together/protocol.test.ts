import { describe, expect, it } from 'vitest';
import {
  GAMEPAD_INPUT_FRAME_BYTES,
  GAMEPAD_NATIVE_REPORT_BYTES,
  RUMBLE_FRAME_BYTES,
  decodePlayTogetherPacket,
  encodeControlMessage,
  encodeGamepadInputFrame,
  encodeRumbleFrame,
  extractNativeGamepadReport,
  isNewerSeq,
  type PlayTogetherControlMessage,
} from './protocol';

describe('play-together protocol', () => {
  it('round-trips control messages', () => {
    const messages: PlayTogetherControlMessage[] = [
      { kind: 'host_state', active: true, autoAccept: false, slots: ['@a:s', null, '@b:s', null] },
      { kind: 'request_slot', hostIdentity: '@host:s', preferredSlot: 2 },
      { kind: 'cancel_request', hostIdentity: '@host:s' },
      { kind: 'release_slot', hostIdentity: '@host:s', slot: 1 },
      { kind: 'request_denied', targetIdentity: '@guest:s' },
    ];

    for (const message of messages) {
      const encoded = encodeControlMessage(message);
      const decoded = decodePlayTogetherPacket(encoded);
      expect(decoded).toEqual({ kind: 'control', message });
    }
  });

  it('round-trips 18-byte gamepad input frames and extracts 14-byte native report', () => {
    const encoded = encodeGamepadInputFrame({
      slot: 2,
      seq: 65530,
      buttons: 0x9001,
      leftTrigger: 42,
      rightTrigger: 255,
      thumbLx: -12345,
      thumbLy: 32767,
      thumbRx: 0,
      thumbRy: -32768,
    });
    expect(encoded.byteLength).toBe(GAMEPAD_INPUT_FRAME_BYTES);
    expect(decodePlayTogetherPacket(encoded)).toEqual({
      kind: 'input',
      frame: {
        slot: 2,
        seq: 65530,
        buttons: 0x9001,
        leftTrigger: 42,
        rightTrigger: 255,
        thumbLx: -12345,
        thumbLy: 32767,
        thumbRx: 0,
        thumbRy: -32768,
      },
    });
    const report = extractNativeGamepadReport(encoded);
    expect(report?.byteLength).toBe(GAMEPAD_NATIVE_REPORT_BYTES);
    expect(report?.[0]).toBe(0x01);
    expect(report?.[1]).toBe(0x90);
    expect(report?.[2]).toBe(42);
    expect(report?.[3]).toBe(255);
  });

  it('round-trips 6-byte rumble frames', () => {
    const encoded = encodeRumbleFrame({
      slot: 3,
      largeMotor: 200,
      smallMotor: 75,
      ledNumber: 3,
      flags: 0,
    });
    expect(encoded.byteLength).toBe(RUMBLE_FRAME_BYTES);
    expect(decodePlayTogetherPacket(encoded)).toEqual({
      kind: 'rumble',
      frame: {
        slot: 3,
        largeMotor: 200,
        smallMotor: 75,
        ledNumber: 3,
        flags: 0,
      },
    });
  });

  it('rejects malformed or out-of-range frames cleanly', () => {
    expect(decodePlayTogetherPacket(new Uint8Array([0x12]))).toBeNull();
    expect(decodePlayTogetherPacket(new Uint8Array([0x99, 1, 2]))).toBeNull();
    expect(decodePlayTogetherPacket(new Uint8Array([0x11, 0x7b]))).toBeNull();
    const badSlot = encodeRumbleFrame({ slot: 4, largeMotor: 1, smallMotor: 1, ledNumber: 0, flags: 0 });
    expect(decodePlayTogetherPacket(badSlot)).toBeNull();
    const badHost = encodeControlMessage({
      kind: 'host_state',
      active: true,
      autoAccept: false,
      slots: [null, null],
    });
    expect(decodePlayTogetherPacket(badHost)).toBeNull();
  });

  it('handles uint16 sequence wraparound ordering', () => {
    expect(isNewerSeq(2, 1)).toBe(true);
    expect(isNewerSeq(1, 2)).toBe(false);
    expect(isNewerSeq(0, 65535)).toBe(true);
    expect(isNewerSeq(65535, 0)).toBe(false);
    expect(isNewerSeq(5, 5)).toBe(false);
  });
});

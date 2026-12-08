import { beforeEach, expect, test, vi } from 'vitest';

const native = vi.hoisted(() => ({
  startScreenAudio: vi.fn<(pid: number, frames: (data: Buffer) => void) => void>(),
  startWindowScreenAudio:
    vi.fn<(hwnd: string, pid: number, rootPid: number, frames: (data: Buffer) => void) => void>(),
  stopScreenAudio: vi.fn(),
  metrics: vi.fn((): { name: string; pid: number }[] => [{ name: 'Audio Service', pid: 42 }]),
}));
vi.mock('node:module', () => ({ createRequire: () => () => native }));
vi.mock('electron', () => ({ app: { getAppMetrics: native.metrics } }));

import { start, stop } from './windows-screen-audio';

beforeEach(() => {
  stop();
  vi.clearAllMocks();
  native.metrics.mockReturnValue([{ name: 'Audio Service', pid: 42 }]);
});

test('captures system audio and ignores frames after stop', () => {
  const receive = vi.fn();
  start({ kind: 'system', exclude: [] }, receive);
  expect(native.startScreenAudio).toHaveBeenCalledWith(42, expect.any(Function));
  const frames = native.startScreenAudio.mock.calls[0][1];
  const chunk = Buffer.alloc(3840);
  frames(chunk);
  expect(receive).toHaveBeenCalledWith(chunk);
  stop();
  frames(chunk);
  expect(receive).toHaveBeenCalledOnce();
  expect(native.stopScreenAudio).toHaveBeenCalled();
});

test('ignores frames from a replaced capture', () => {
  const previous = vi.fn();
  const current = vi.fn();
  start({ kind: 'system', exclude: [] }, previous);
  const previousFrames = native.startScreenAudio.mock.calls[0][1];
  start({ kind: 'system', exclude: [] }, current);
  previousFrames(Buffer.alloc(3840));
  expect(previous).not.toHaveBeenCalled();
  expect(native.startScreenAudio).toHaveBeenLastCalledWith(42, expect.any(Function));
  native.startScreenAudio.mock.calls[1][1](Buffer.alloc(3840));
  expect(current).toHaveBeenCalledOnce();
});

test('does not capture when the audio service cannot be identified', () => {
  native.metrics.mockReturnValue([]);
  expect(() => {
    start({ kind: 'system', exclude: [] }, vi.fn());
  }).toThrow('Sable audio service is unavailable');
  expect(native.startScreenAudio).not.toHaveBeenCalled();
});

test.each([
  null,
  {},
  { kind: 'none' },
  { kind: 'apps', include: [] },
  { kind: 'apps', include: ['mpv', 'Firefox'] },
  { kind: 'apps', include: [1] },
  { kind: 'window', sourceId: 'screen:0:0' },
  { kind: 'window', sourceId: '' },
])('rejects invalid selections: %j', (selection) => {
  expect(() => {
    start(selection, vi.fn());
  }).toThrow();
  expect(native.startScreenAudio).not.toHaveBeenCalled();
  expect(native.startWindowScreenAudio).not.toHaveBeenCalled();
});

test('captures only the selected window process tree on Windows', () => {
  const receive = vi.fn();
  start({ kind: 'window', sourceId: 'window:987654:0', name: 'Game' }, receive);
  expect(native.startWindowScreenAudio).toHaveBeenCalledWith(
    '987654',
    42,
    process.pid,
    expect.any(Function)
  );
  expect(native.startScreenAudio).not.toHaveBeenCalled();
  const chunk = Buffer.alloc(3840);
  native.startWindowScreenAudio.mock.calls[0][3](chunk);
  expect(receive).toHaveBeenCalledWith(chunk);
  stop();
  native.startWindowScreenAudio.mock.calls[0][3](chunk);
  expect(receive).toHaveBeenCalledOnce();
});

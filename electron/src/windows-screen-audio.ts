import { createRequire } from 'node:module';
import { join } from 'node:path';
import { app } from 'electron';
import { windowHwndFromSourceId } from './screen-share';

interface NativeAudio {
  startScreenAudio(audioPid: number, frames: (data: Buffer) => void): void;
  startWindowScreenAudio(
    hwnd: string,
    audioPid: number,
    rootPid: number,
    frames: (data: Buffer) => void
  ): void;
  stopScreenAudio(): void;
}

let native: NativeAudio | undefined;
let generation = 0;

function backend(): NativeAudio {
  const load = createRequire(join(__dirname, 'main.cjs'));
  native ??= load('./sable_node.node') as NativeAudio;
  return native;
}

export function start(value: unknown, frames: (data: Buffer) => void): void {
  if (typeof value !== 'object' || value === null) throw new Error('invalid audio selection');
  const selection = value as Record<string, unknown>;
  if (selection.kind !== 'system' && selection.kind !== 'window') {
    throw new Error('invalid audio selection');
  }
  const hwnd =
    selection.kind === 'window'
      ? typeof selection.sourceId === 'string'
        ? windowHwndFromSourceId(selection.sourceId)
        : null
      : null;
  if (selection.kind === 'window' && !hwnd) throw new Error('invalid window source');

  stop();
  const audioPid = app.getAppMetrics().find((entry) => entry.name === 'Audio Service')?.pid;
  if (!audioPid) throw new Error('Sable audio service is unavailable');
  const current = generation;
  const onFrames = (data: Buffer) => {
    if (generation === current) frames(data);
  };
  if (hwnd !== null) {
    backend().startWindowScreenAudio(hwnd, audioPid, process.pid, onFrames);
    return;
  }
  backend().startScreenAudio(audioPid, onFrames);
}

export function stop(): void {
  generation += 1;
  native?.stopScreenAudio();
}

import {
  app,
  desktopCapturer,
  nativeImage,
  type DesktopCapturerSource,
} from 'electron';
import type { ScreenShareCandidateUpdate } from '../../src/lib/platform/electron';
import { windowHwndFromSourceId } from './screen-share';

export interface DescribedWindow {
  hwnd: string;
  pid: number;
  exePath: string;
  exeName: string;
  isMinimized: boolean;
  isHung: boolean;
  isSelf: boolean;
}

export interface NativeWindowCapture {
  describeWindows?(hwnds: string[], rootPid: number): string;
  captureWindowThumbnail?(
    hwnd: string,
    maxWidth: number,
    maxHeight: number
  ): Promise<{ width: number; height: number; data: Buffer } | null>;
}

const THUMB_WIDTH = 320;
const THUMB_HEIGHT = 180;
const JPEG_QUALITY = 75;
const WINDOW_CAPTURE_CONCURRENCY = 3;

export async function streamProgressiveThumbnails(
  sources: DesktopCapturerSource[],
  described: Map<string, DescribedWindow>,
  native: NativeWindowCapture | null,
  isCancelled: () => boolean,
  sendUpdates: (updates: ScreenShareCandidateUpdate[]) => void
): Promise<void> {
  const tasks: Promise<void>[] = [
    fetchAppIcons(sources, described, isCancelled, sendUpdates),
    fetchScreenThumbnails(isCancelled, sendUpdates),
  ];
  if (native?.captureWindowThumbnail) {
    tasks.push(
      fetchWindowThumbnails(
        sources,
        described,
        native.captureWindowThumbnail,
        isCancelled,
        sendUpdates
      )
    );
  }
  await Promise.allSettled(tasks);
}

async function fetchAppIcons(
  sources: DesktopCapturerSource[],
  described: Map<string, DescribedWindow>,
  isCancelled: () => boolean,
  sendUpdates: (updates: ScreenShareCandidateUpdate[]) => void
): Promise<void> {
  if (process.platform !== 'win32') return;
  const byPath = new Map<string, string[]>();
  for (const source of sources) {
    const exePath = described.get(source.id)?.exePath;
    if (!exePath) continue;
    const ids = byPath.get(exePath) ?? [];
    ids.push(source.id);
    byPath.set(exePath, ids);
  }
  if (byPath.size === 0) return;

  const updates: ScreenShareCandidateUpdate[] = [];
  await Promise.allSettled(
    [...byPath.entries()].map(async ([exePath, ids]) => {
      if (isCancelled()) return;
      const icon = await app.getFileIcon(exePath, { size: 'normal' }).catch(() => null);
      if (!icon || icon.isEmpty() || isCancelled()) return;
      const dataUrl = icon.toDataURL();
      for (const id of ids) updates.push({ id, appIcon: dataUrl });
    })
  );
  sendUpdates(updates);
}

async function fetchScreenThumbnails(
  isCancelled: () => boolean,
  sendUpdates: (updates: ScreenShareCandidateUpdate[]) => void
): Promise<void> {
  if (isCancelled()) return;
  const screens = await desktopCapturer
    .getSources({
      types: ['screen'],
      thumbnailSize: { width: THUMB_WIDTH, height: THUMB_HEIGHT },
    })
    .catch(() => []);
  if (isCancelled()) return;
  const updates: ScreenShareCandidateUpdate[] = [];
  for (const screenSource of screens) {
    if (screenSource.thumbnail.isEmpty()) continue;
    const jpeg = screenSource.thumbnail.toJPEG(JPEG_QUALITY);
    if (jpeg.byteLength === 0) continue;
    updates.push({
      id: screenSource.id,
      thumbnail: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
    });
  }
  sendUpdates(updates);
}

async function fetchWindowThumbnails(
  sources: DesktopCapturerSource[],
  described: Map<string, DescribedWindow>,
  capture: NonNullable<NativeWindowCapture['captureWindowThumbnail']>,
  isCancelled: () => boolean,
  sendUpdates: (updates: ScreenShareCandidateUpdate[]) => void
): Promise<void> {
  const queue = sources.filter((source) => {
    if (!source.id.startsWith('window:')) return false;
    const info = described.get(source.id);
    return !info?.isMinimized && !info?.isHung && windowHwndFromSourceId(source.id) !== null;
  });
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (!isCancelled()) {
      const source = queue[cursor++];
      if (!source) return;
      const hwnd = windowHwndFromSourceId(source.id);
      if (!hwnd) continue;
      const bitmap = await capture(hwnd, THUMB_WIDTH, THUMB_HEIGHT).catch(() => null);
      if (!bitmap || isCancelled() || bitmap.width <= 0 || bitmap.height <= 0) continue;
      const jpeg = nativeImage
        .createFromBitmap(bitmap.data, { width: bitmap.width, height: bitmap.height })
        .toJPEG(JPEG_QUALITY);
      if (jpeg.byteLength === 0) continue;
      sendUpdates([
        {
          id: source.id,
          thumbnail: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
        },
      ]);
    }
  };
  const workers = Array.from(
    { length: Math.min(WINDOW_CAPTURE_CONCURRENCY, queue.length) },
    () => worker()
  );
  await Promise.allSettled(workers);
}

import {
  desktopCapturer,
  dialog,
  shell,
  systemPreferences,
  type BrowserWindow,
  type DesktopCapturerSource,
} from 'electron';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type {
  ScreenShareCandidate,
  ScreenShareCandidateUpdate,
  ScreenSharePickResult,
} from '../../src/lib/platform/electron';
import { APP_NAME } from './app-name';
import { windowHwndFromSourceId } from './screen-share';
import {
  streamProgressiveThumbnails,
  type DescribedWindow,
  type NativeWindowCapture,
} from './screen-thumbnails';

export interface ChosenShareSource {
  source: DesktopCapturerSource;
  shareAudio: boolean;
}

interface PendingPick {
  resolve: (reply: ScreenSharePickResult | null) => void;
  cancel: () => void;
}

let nativeAddon: NativeWindowCapture | null | undefined;

function loadNativeCapture(): NativeWindowCapture | null {
  if (nativeAddon !== undefined) return nativeAddon;
  nativeAddon = null;
  if (process.platform !== 'win32') return null;
  try {
    const load = createRequire(join(__dirname, 'main.cjs'));
    nativeAddon = load('./sable_node.node') as NativeWindowCapture;
  } catch (error) {
    console.warn('[sable screen share] native window capture unavailable', error);
  }
  return nativeAddon;
}

function normalizePickReply(raw: unknown): ScreenSharePickResult | null {
  if (typeof raw === 'string' && raw) return { id: raw, shareAudio: true };
  if (typeof raw !== 'object' || raw === null) return null;
  const { id, shareAudio } = raw as { id?: unknown; shareAudio?: unknown };
  if (typeof id !== 'string' || !id) return null;
  return { id, shareAudio: shareAudio !== false };
}

export class ScreenPickerManager {
  #nextRequest = 1;
  readonly #pending = new Map<number, PendingPick>();

  handlePicked(request: unknown, rawReply: unknown): void {
    if (typeof request !== 'number') return;
    const entry = this.#pending.get(request);
    if (!entry) return;
    this.#pending.delete(request);
    entry.cancel();
    entry.resolve(normalizePickReply(rawReply));
  }

  cancelAll(): void {
    for (const entry of this.#pending.values()) {
      entry.cancel();
      entry.resolve(null);
    }
    this.#pending.clear();
  }

  async chooseShareSource(
    mainWindow: BrowserWindow | null,
    isWayland: boolean
  ): Promise<ChosenShareSource | undefined> {
    // Enumeration requests macOS consent; a status check alone does not.
    const sources = await desktopCapturer
      .getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      })
      .catch((error: unknown) => {
        console.error('[sable screen share] could not list sources', error);
        return [];
      });

    if (process.platform === 'darwin') {
      const access = systemPreferences.getMediaAccessStatus('screen');
      if (access === 'denied' || access === 'restricted') {
        const { response } = await dialog.showMessageBox({
          type: 'warning',
          message: 'Screen recording access is required to share your screen.',
          detail: `Allow ${APP_NAME} in System Settings → Privacy & Security → Screen Recording, then restart ${APP_NAME}.`,
          buttons: ['Open System Settings', 'Cancel'],
          defaultId: 0,
          cancelId: 1,
        });
        if (response === 0) {
          await shell.openExternal(
            'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
          );
        }
        return undefined;
      }
    }

    if (isWayland) {
      const first = sources[0];
      return first ? { source: first, shareAudio: true } : undefined;
    }

    const reply = await this.#pickScreenSource(mainWindow, sources);
    if (!reply) return undefined;
    const source = sources.find((candidate) => candidate.id === reply.id);
    return source ? { source, shareAudio: reply.shareAudio } : undefined;
  }

  #pickScreenSource(
    mainWindow: BrowserWindow | null,
    sources: DesktopCapturerSource[]
  ): Promise<ScreenSharePickResult | null> {
    if (!mainWindow || mainWindow.isDestroyed() || sources.length === 0) {
      return Promise.resolve(null);
    }
    const request = this.#nextRequest++;
    const native = loadNativeCapture();
    const described = this.#describeWindows(native, sources);

    const candidates: ScreenShareCandidate[] = sources.map(({ id, name }) => {
      const info = described.get(id);
      return {
        id,
        name,
        thumbnail: '',
        ...(info?.exeName ? { appName: info.exeName } : {}),
        ...(info?.isSelf ? { isSelf: true } : {}),
      };
    });

    mainWindow.webContents.send('sable-pick-screen', request, candidates);

    let cancelled = false;
    const sendUpdates = (updates: ScreenShareCandidateUpdate[]): void => {
      if (cancelled || updates.length === 0 || mainWindow.isDestroyed()) return;
      mainWindow.webContents.send('sable-screen-thumbnails', request, updates);
    };
    const isCancelled = (): boolean => cancelled || mainWindow.isDestroyed();

    void streamProgressiveThumbnails(sources, described, native, isCancelled, sendUpdates);

    return new Promise((resolve) => {
      this.#pending.set(request, {
        resolve,
        cancel: () => {
          cancelled = true;
        },
      });
    });
  }

  #describeWindows(
    native: NativeWindowCapture | null,
    sources: DesktopCapturerSource[]
  ): Map<string, DescribedWindow> {
    const map = new Map<string, DescribedWindow>();
    if (!native?.describeWindows) return map;
    const hwnds: { id: string; hwnd: string }[] = [];
    for (const source of sources) {
      if (!source.id.startsWith('window:')) continue;
      const hwnd = windowHwndFromSourceId(source.id);
      if (hwnd) hwnds.push({ id: source.id, hwnd });
    }
    if (hwnds.length === 0) return map;
    try {
      const parsed = JSON.parse(
        native.describeWindows(
          hwnds.map((entry) => entry.hwnd),
          process.pid
        )
      ) as DescribedWindow[];
      const byHwnd = new Map(parsed.map((item) => [item.hwnd, item]));
      for (const { id, hwnd } of hwnds) {
        const info = byHwnd.get(hwnd);
        if (info) map.set(id, info);
      }
    } catch (error) {
      console.warn('[sable screen share] could not describe windows', error);
    }
    return map;
  }
}

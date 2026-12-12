import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  PickedFile,
  PickFilesRequest,
  SaveFileRequest,
  ThemeFileSnapshot,
} from '../../src/lib/platform/file-dialog-types';
import type { ScreenAudioListing } from '../../src/lib/platform/screen-audio-types';
import type {
  DesktopCallShortcut,
  DesktopCallShortcutEvent,
} from '../../src/lib/platform/call-shortcut-types';
import type { TrayCallState } from '../../src/lib/platform/tray-call-types';
import type {
  VoiceOverlayAction,
  VoiceOverlayConfig,
  VoiceOverlayRunningApp,
  VoiceOverlayState,
} from '../../src/lib/platform/voice-overlay-types';
import type {
  RichActivity,
  RichStatusConfig,
  RichStatusRunningApp,
} from '../../src/lib/platform/rich-status-types';
import type { YoutubeShortsSequenceResult } from '../../src/lib/platform/youtube-shorts-types';
import type {
  PlayTogetherDriverStatus,
  PlayTogetherInstallProgress,
  PlayTogetherRumbleEvent,
} from '../../src/lib/platform/play-together-types';

import type {
  ScreenShareCandidate,
  ScreenShareCandidateUpdate,
  ScreenSharePickResult,
} from '../../src/lib/platform/electron';

type ScreenSharePick = (sources: ScreenShareCandidate[]) => Promise<ScreenSharePickResult | null>;

let screenSharePick: ScreenSharePick | null = null;
let activePickRequest: number | null = null;
const thumbnailListeners = new Set<(updates: ScreenShareCandidateUpdate[]) => void>();

contextBridge.exposeInMainWorld(
  '__SABLE_AUTO_UPDATE__',
  !process.argv.includes('--sable-disable-auto-update')
);

ipcRenderer.on('sable-pick-screen', (_event, request: number, sources: ScreenShareCandidate[]) => {
  activePickRequest = request;
  const pick = screenSharePick ?? (() => Promise.resolve(null));
  void pick(sources)
    .catch(() => null)
    .then((reply) => {
      if (activePickRequest === request) activePickRequest = null;
      ipcRenderer.send('sable-screen-picked', request, reply);
    });
});

ipcRenderer.on(
  'sable-screen-thumbnails',
  (_event, request: number, updates: ScreenShareCandidateUpdate[]) => {
    if (request !== activePickRequest) return;
    for (const listener of thumbnailListeners) {
      listener(updates);
    }
  }
);

contextBridge.exposeInMainWorld('sableElectron', {
  setCallShortcuts: (bindings: DesktopCallShortcut[]) =>
    ipcRenderer.invoke('sable-call-shortcuts', bindings) as Promise<void>,
  onCallShortcut: (callback: (event: DesktopCallShortcutEvent) => void) => {
    const listener = (_event: IpcRendererEvent, value: DesktopCallShortcutEvent) => {
      callback(value);
    };
    ipcRenderer.on('sable-call-shortcut', listener);
    return () => {
      ipcRenderer.removeListener('sable-call-shortcut', listener);
    };
  },
  platform: process.platform,
  screenAudioAvailable: process.argv.includes('--sable-screen-audio'),
  autostartAvailable: process.argv.includes('--sable-autostart'),
  voiceOverlayAvailable: process.argv.includes('--sable-voice-overlay'),
  richStatusAvailable: process.argv.includes('--sable-rich-status'),
  playTogetherHostCapable: process.argv.includes('--sable-play-together-host'),
  getPlayTogetherStatus: () =>
    ipcRenderer.invoke('sable-play-together-status') as Promise<PlayTogetherDriverStatus>,
  installPlayTogetherDriver: () =>
    ipcRenderer.invoke('sable-play-together-install') as Promise<PlayTogetherDriverStatus>,
  onPlayTogetherInstallProgress: (callback: (progress: PlayTogetherInstallProgress) => void) => {
    const listener = (_event: IpcRendererEvent, progress: PlayTogetherInstallProgress) => {
      callback(progress);
    };
    ipcRenderer.on('sable-play-together-install-progress', listener);
    return () => {
      ipcRenderer.removeListener('sable-play-together-install-progress', listener);
    };
  },
  plugPlayTogetherSlot: (slot: number) =>
    ipcRenderer.invoke('sable-play-together-plug-slot', slot) as Promise<void>,
  unplugPlayTogetherSlot: (slot: number) =>
    ipcRenderer.invoke('sable-play-together-unplug-slot', slot) as Promise<void>,
  unplugAllPlayTogetherSlots: () =>
    ipcRenderer.invoke('sable-play-together-unplug-all') as Promise<void>,
  sendPlayTogetherReport: (slot: number, report: Uint8Array) => {
    ipcRenderer.send('sable-play-together-report', slot, report);
  },
  onPlayTogetherRumble: (callback: (event: PlayTogetherRumbleEvent) => void) => {
    const listener = (_event: IpcRendererEvent, event: PlayTogetherRumbleEvent) => {
      callback(event);
    };
    ipcRenderer.on('sable-play-together-rumble', listener);
    return () => {
      ipcRenderer.removeListener('sable-play-together-rumble', listener);
    };
  },
  listVoiceOverlayApps: () =>
    ipcRenderer.invoke('sable-voice-overlay-apps') as Promise<VoiceOverlayRunningApp[]>,
  updateRichStatusConfig: (config: RichStatusConfig) => {
    ipcRenderer.send('sable-rich-status-config', config);
  },
  getRichStatus: () =>
    ipcRenderer.invoke('sable-rich-status-current') as Promise<RichActivity | null>,
  listRichStatusApps: () =>
    ipcRenderer.invoke('sable-rich-status-apps') as Promise<RichStatusRunningApp[]>,
  onRichStatusChanged: (callback: (activity: RichActivity | null) => void) => {
    const listener = (_event: IpcRendererEvent, activity: RichActivity | null) => {
      callback(activity);
    };
    ipcRenderer.on('sable-rich-status-changed', listener);
    return () => {
      ipcRenderer.removeListener('sable-rich-status-changed', listener);
    };
  },
  getSystemIdle: () => ipcRenderer.invoke('sable-system-idle-state') as Promise<boolean>,
  onSystemIdleChanged: (callback: (idle: boolean) => void) => {
    const listener = (_event: IpcRendererEvent, idle: boolean) => {
      callback(idle);
    };
    ipcRenderer.on('sable-system-idle-changed', listener);
    return () => {
      ipcRenderer.removeListener('sable-system-idle-changed', listener);
    };
  },
  updateVoiceOverlayConfig: (config: VoiceOverlayConfig, shortcutLabel: string) => {
    ipcRenderer.send('sable-voice-overlay-config', config, shortcutLabel);
  },
  updateVoiceOverlayState: (state: VoiceOverlayState) => {
    ipcRenderer.send('sable-voice-overlay-state', state);
  },
  toggleVoiceOverlayLock: () => {
    ipcRenderer.send('sable-voice-overlay-toggle-lock');
  },
  onVoiceOverlayAction: (callback: (action: VoiceOverlayAction) => void) => {
    const listener = (_event: IpcRendererEvent, action: VoiceOverlayAction) => {
      callback(action);
    };
    ipcRenderer.on('sable-voice-overlay-action', listener);
    return () => {
      ipcRenderer.removeListener('sable-voice-overlay-action', listener);
    };
  },
  setBadge: (count: number, overlay: string | null) =>
    ipcRenderer.invoke('sable-badge', count, overlay) as Promise<void>,
  setTrayCallState: (state: TrayCallState) => {
    ipcRenderer.send('sable-tray-call-state', state);
  },
  requestAttention: () => {
    ipcRenderer.send('sable-request-attention');
  },
  clearWebCaches: () => ipcRenderer.invoke('sable-clear-web-caches') as Promise<void>,
  dataDir: () => ipcRenderer.invoke('sable-data-dir') as Promise<string | null>,
  gpuVideoStatus: () =>
    ipcRenderer.invoke('sable-gpu-video-status') as Promise<{
      encode: string;
      decode: string;
    } | null>,
  applyWindowSettings: (settings: unknown) =>
    ipcRenderer.invoke('sable-apply-window-settings', settings) as Promise<{
      trayAvailable: boolean;
    } | null>,
  minimizeWindow: () => {
    ipcRenderer.send('sable-window-minimize');
  },
  showWindow: () => {
    ipcRenderer.send('sable-window-show');
  },
  toggleMaximizeWindow: () => {
    ipcRenderer.send('sable-window-toggle-maximize');
  },
  closeWindow: () => {
    ipcRenderer.send('sable-window-close');
  },
  isWindowMaximized: () => ipcRenderer.invoke('sable-window-is-maximized') as Promise<boolean>,
  onWindowHiddenToTray: (callback: () => void) => {
    const listener = () => {
      callback();
    };
    ipcRenderer.on('sable-window-hidden-to-tray', listener);
    return () => {
      ipcRenderer.removeListener('sable-window-hidden-to-tray', listener);
    };
  },
  onWindowMaximized: (callback: (maximized: boolean) => void) => {
    const listener = (_event: IpcRendererEvent, maximized: boolean) => {
      callback(maximized);
    };
    ipcRenderer.on('sable-window-maximized', listener);
    return () => {
      ipcRenderer.removeListener('sable-window-maximized', listener);
    };
  },
  applySettings: (settings: unknown) => {
    ipcRenderer.send('sable-apply-settings', settings);
  },
  setTelemetryConsent: (enabled: boolean) => {
    ipcRenderer.send('sable-telemetry-consent', enabled);
  },
  takeDeepLinks: () => ipcRenderer.invoke('sable-take-deep-links') as Promise<string[]>,
  openAuthInSystemBrowser: (url: string) =>
    ipcRenderer.invoke('sable-auth-external', url) as Promise<void>,
  startAuthLoopback: () => ipcRenderer.invoke('sable-auth-loopback-start') as Promise<string>,
  closeAuthLoopback: () => ipcRenderer.invoke('sable-auth-loopback-close') as Promise<void>,
  onDeepLinks: (callback: (urls: string[]) => void) => {
    const listener = (_event: IpcRendererEvent, urls: string[]) => {
      callback(urls);
    };
    ipcRenderer.on('sable-deep-links', listener);
    ipcRenderer.send('sable-deep-links-listening');
    return () => {
      ipcRenderer.removeListener('sable-deep-links', listener);
    };
  },
  screenAudioApps: () =>
    ipcRenderer.invoke('sable-screen-audio-apps') as Promise<ScreenAudioListing>,
  startScreenAudio: (selection: unknown) =>
    ipcRenderer.invoke('sable-screen-audio-start', selection) as Promise<string>,
  startScreenAudioStream: (selection: unknown) =>
    ipcRenderer.invoke('sable-screen-audio-stream-start', selection) as Promise<void>,
  onScreenAudioFrames: (callback: (data: ArrayBuffer) => void) => {
    const listener = (_event: IpcRendererEvent, data: Uint8Array) => {
      callback(new Uint8Array(data).buffer);
    };
    ipcRenderer.on('sable-screen-audio-frames', listener);
    return () => {
      ipcRenderer.removeListener('sable-screen-audio-frames', listener);
    };
  },
  stopScreenAudio: () => ipcRenderer.invoke('sable-screen-audio-stop') as Promise<void>,
  unmuteScreenAudio: () => ipcRenderer.invoke('sable-screen-audio-unmute') as Promise<void>,
  pickFiles: (request: PickFilesRequest) =>
    ipcRenderer.invoke('sable-pick-files', request) as Promise<PickedFile[] | null>,
  pickThemeFiles: () =>
    ipcRenderer.invoke('sable-pick-theme-files') as Promise<ThemeFileSnapshot[]>,
  readThemeFile: (path: string, since: number | null) =>
    ipcRenderer.invoke('sable-read-theme-file', path, since) as Promise<ThemeFileSnapshot | null>,
  fetchYoutubeShortsSequence: (videoId: string, continuation?: string | null) =>
    ipcRenderer.invoke('sable-youtube-shorts-sequence', {
      videoId,
      continuation: continuation ?? null,
    }) as Promise<YoutubeShortsSequenceResult>,
  saveFile: (request: SaveFileRequest) =>
    ipcRenderer.invoke('sable-save-file', request) as Promise<{ path: string } | null>,
  shareFile: (request: PickedFile) =>
    ipcRenderer.invoke('sable-share-file', request) as Promise<void>,
  openAppLink: (url: string) => ipcRenderer.invoke('sable-open-app-link', url) as Promise<void>,
  checkForUpdate: () =>
    ipcRenderer.invoke('sable-update-check') as Promise<{
      version: string;
      notes: string | undefined;
      releaseName?: string;
      releaseUrl?: string;
    } | null>,
  latestVersion: () => ipcRenderer.invoke('sable-update-latest-version') as Promise<string | null>,
  downloadUpdate: async (onProgress: (percent: number) => void) => {
    const listener = (_event: IpcRendererEvent, percent: number) => {
      onProgress(percent);
    };
    ipcRenderer.on('sable-update-progress', listener);
    try {
      await ipcRenderer.invoke('sable-update-download');
    } finally {
      ipcRenderer.removeListener('sable-update-progress', listener);
    }
  },
  installUpdate: () => ipcRenderer.invoke('sable-update-install') as Promise<void>,
  onScreenSharePick: (pick: ScreenSharePick) => {
    screenSharePick = pick;
    return () => {
      if (screenSharePick === pick) screenSharePick = null;
    };
  },
  onScreenShareThumbnails: (callback: (updates: ScreenShareCandidateUpdate[]) => void) => {
    thumbnailListeners.add(callback);
    return () => {
      thumbnailListeners.delete(callback);
    };
  },
});

window.addEventListener('message', (event) => {
  if (event.source !== window || event.data !== 'sable-core-connect') return;
  if (event.ports.length !== 1) return;
  ipcRenderer.postMessage('sable-core-connect', null, [...event.ports]);
});

ipcRenderer.on('sable-core-exit', (_event, message: string) => {
  window.postMessage({ sableCoreExit: message }, window.location.origin);
});

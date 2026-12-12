import type { UpdateChannel, WebRtcIpPolicy } from '#lib/settings/definitions.js';
import type {
  PickedFile,
  PickFilesRequest,
  SaveFileRequest,
  ThemeFileSnapshot,
} from './file-dialog-types';
import type { ScreenAudioChoice } from './screen-audio-stream';
import type { ScreenAudioListing } from './screen-audio-types';
import type { DesktopWindowSettings, DesktopWindowState } from './window-decorations';
import type { DesktopCallShortcut, DesktopCallShortcutEvent } from './call-shortcut-types';
import type { TrayCallState } from './tray-call-types';
import type {
  VoiceOverlayAction,
  VoiceOverlayConfig,
  VoiceOverlayRunningApp,
  VoiceOverlayState,
} from './voice-overlay-types';
import type {
  RichActivity,
  RichStatusConfig,
  RichStatusRunningApp,
} from './rich-status-types';
import type { YoutubeShortsSequenceResult } from './youtube-shorts-types';
import type {
  PlayTogetherDriverStatus,
  PlayTogetherInstallProgress,
  PlayTogetherRumbleEvent,
} from './play-together-types';

export interface ElectronSettings {
  hardwareAcceleration: boolean;
  hardwareVideoEncode: boolean;
  hardwareVideoDecode: boolean;
  smoothScrolling: boolean;
  webRtcIpPolicy: WebRtcIpPolicy;
  updateChannel: UpdateChannel;
  launchAtLogin: boolean;
  startMinimized: boolean;
}

export interface ScreenShareCandidate {
  id: string;
  name: string;
  thumbnail: string;
  appIcon?: string;
  appName?: string;
  isSelf?: boolean;
}

export interface ScreenShareCandidateUpdate {
  id: string;
  thumbnail?: string;
  appIcon?: string;
}

export interface ScreenSharePickResult {
  id: string;
  shareAudio: boolean;
}

export interface ElectronBridge {
  platform: string;
  screenAudioAvailable: boolean;
  autostartAvailable: boolean;
  voiceOverlayAvailable?: boolean;
  richStatusAvailable?: boolean;
  playTogetherHostCapable?: boolean;
  getPlayTogetherStatus?(): Promise<PlayTogetherDriverStatus>;
  installPlayTogetherDriver?(): Promise<PlayTogetherDriverStatus>;
  onPlayTogetherInstallProgress?(
    callback: (progress: PlayTogetherInstallProgress) => void
  ): () => void;
  plugPlayTogetherSlot?(slot: number): Promise<void>;
  unplugPlayTogetherSlot?(slot: number): Promise<void>;
  unplugAllPlayTogetherSlots?(): Promise<void>;
  sendPlayTogetherReport?(slot: number, report: Uint8Array): void;
  onPlayTogetherRumble?(callback: (event: PlayTogetherRumbleEvent) => void): () => void;
  listVoiceOverlayApps?(): Promise<VoiceOverlayRunningApp[]>;
  updateRichStatusConfig?(config: RichStatusConfig): void;
  getRichStatus?(): Promise<RichActivity | null>;
  listRichStatusApps?(): Promise<RichStatusRunningApp[]>;
  onRichStatusChanged?(callback: (activity: RichActivity | null) => void): () => void;
  getSystemIdle?(): Promise<boolean>;
  onSystemIdleChanged?(callback: (idle: boolean) => void): () => void;
  updateVoiceOverlayConfig?(config: VoiceOverlayConfig, shortcutLabel: string): void;
  updateVoiceOverlayState?(state: VoiceOverlayState): void;
  toggleVoiceOverlayLock?(): void;
  onVoiceOverlayAction?(callback: (action: VoiceOverlayAction) => void): () => void;
  setCallShortcuts(bindings: DesktopCallShortcut[]): Promise<void>;
  onCallShortcut(callback: (event: DesktopCallShortcutEvent) => void): () => void;
  setBadge(count: number, overlay: string | null): Promise<void>;
  setTrayCallState?(state: TrayCallState): void;
  requestAttention(): void;
  clearWebCaches(): Promise<void>;
  dataDir(): Promise<string | null>;
  gpuVideoStatus(): Promise<{ encode: string; decode: string } | null>;
  applyWindowSettings(settings: DesktopWindowSettings): Promise<DesktopWindowState | null>;
  minimizeWindow(): void;
  showWindow(): void;
  toggleMaximizeWindow(): void;
  closeWindow(): void;
  isWindowMaximized(): Promise<boolean>;
  onWindowMaximized(callback: (maximized: boolean) => void): () => void;
  onWindowHiddenToTray(callback: () => void): () => void;
  applySettings(settings: ElectronSettings): void;
  setTelemetryConsent(enabled: boolean): void;
  takeDeepLinks(): Promise<string[]>;
  openAuthInSystemBrowser(url: string): Promise<void>;
  startAuthLoopback(): Promise<string>;
  closeAuthLoopback(): Promise<void>;
  onDeepLinks(callback: (urls: string[]) => void): () => void;
  screenAudioApps(): Promise<ScreenAudioListing>;
  startScreenAudio(selection: Exclude<ScreenAudioChoice, { kind: 'none' }>): Promise<string>;
  startScreenAudioStream(selection: Exclude<ScreenAudioChoice, { kind: 'none' }>): Promise<void>;
  onScreenAudioFrames(callback: (data: ArrayBuffer) => void): () => void;
  stopScreenAudio(): Promise<void>;
  unmuteScreenAudio(): Promise<void>;
  pickFiles(request: PickFilesRequest): Promise<PickedFile[] | null>;
  pickThemeFiles(): Promise<ThemeFileSnapshot[]>;
  readThemeFile(path: string, since: number | null): Promise<ThemeFileSnapshot | null>;
  fetchYoutubeShortsSequence?(
    videoId: string,
    continuation?: string | null
  ): Promise<YoutubeShortsSequenceResult>;
  saveFile(request: SaveFileRequest): Promise<{ path: string } | null>;
  shareFile(request: PickedFile): Promise<void>;
  openAppLink(url: string): Promise<void>;
  checkForUpdate(): Promise<{
    version: string;
    notes: string | undefined;
    releaseName?: string;
    releaseUrl?: string;
  } | null>;
  latestVersion(): Promise<string | null>;
  downloadUpdate(onProgress: (percent: number) => void): Promise<void>;
  installUpdate(): Promise<void>;
  onScreenSharePick(
    pick: (sources: ScreenShareCandidate[]) => Promise<ScreenSharePickResult | null>
  ): () => void;
  onScreenShareThumbnails?(
    callback: (updates: ScreenShareCandidateUpdate[]) => void
  ): () => void;
}

export function electronBridge(): ElectronBridge | undefined {
  return (globalThis as { sableElectron?: ElectronBridge }).sableElectron;
}

export function isElectron(): boolean {
  return electronBridge() !== undefined;
}

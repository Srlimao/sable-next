export const PLAY_TOGETHER_MAX_SLOTS = 4;

export type PlayTogetherDriverStatus = 'available' | 'missing' | 'unsupported';

export type PlayTogetherInstallState =
  | 'idle'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'installed'
  | 'error';

export interface PlayTogetherInstallProgress {
  state: PlayTogetherInstallState;
  percent?: number;
  error?: string;
}

export interface PlayTogetherRumbleEvent {
  slot: number;
  largeMotor: number;
  smallMotor: number;
  ledNumber: number;
}

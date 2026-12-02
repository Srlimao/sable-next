import type { ElectronBridge } from '#lib/platform/electron.js';
import type { CallDataPacket, CallDataPublishOptions } from '../call-transport';

export interface PlayTogetherRequest {
  identity: string;
  preferredSlot?: number;
  requestedAt: number;
}

export interface HostAdvertisement {
  hostIdentity: string;
  autoAccept: boolean;
  slots: (string | null)[];
}

export interface PlayTogetherHostBridge {
  ownIdentity: () => string | undefined;
  screenShareEnabled: () => boolean;
  participantIdentities: () => readonly string[];
  publishData: (payload: Uint8Array, options: CallDataPublishOptions) => Promise<void>;
  onDataReceived: (listener: (packet: CallDataPacket) => void) => () => void;
  bridge?: Pick<
    ElectronBridge,
    | 'playTogetherHostCapable'
    | 'getPlayTogetherStatus'
    | 'plugPlayTogetherSlot'
    | 'unplugPlayTogetherSlot'
    | 'unplugAllPlayTogetherSlots'
    | 'sendPlayTogetherReport'
    | 'onPlayTogetherRumble'
  >;
}

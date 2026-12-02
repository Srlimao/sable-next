import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { electronBridge } from '#lib/platform/electron.js';
import type { PlayTogetherDriverStatus } from '#lib/platform/play-together-types.js';
import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
import type { CallDataPacket } from '../call-transport';
import { GamepadPoller, type ConnectedGamepad } from './gamepad-poller';
import {
  PLAY_TOGETHER_SLOTS,
  PLAY_TOGETHER_TOPIC,
  decodePlayTogetherPacket,
  encodeControlMessage,
  encodeGamepadInputFrame,
  encodeRumbleFrame,
  extractNativeGamepadReport,
  isNewerSeq,
  isValidSlot,
  type GamepadInputState,
  type PlayTogetherControlMessage,
} from './protocol';
import type {
  HostAdvertisement,
  PlayTogetherHostBridge,
  PlayTogetherRequest,
} from './types';

export type { HostAdvertisement, PlayTogetherHostBridge, PlayTogetherRequest };

const emptySlots = (): (string | null)[] => Array.from({ length: PLAY_TOGETHER_SLOTS }, () => null);
const activeSessions = new SvelteSet<PlayTogetherSession>();

function withoutHost(
  hosts: Partial<Record<string, HostAdvertisement>>,
  key: string
): Partial<Record<string, HostAdvertisement>> {
  return Object.fromEntries(Object.entries(hosts).filter(([id]) => id !== key));
}

export function refreshActivePlayTogetherDrivers(): void {
  for (const session of activeSessions) {
    void session.refreshDriverStatus();
  }
}

export class PlayTogetherSession {
  driverStatus = $state<PlayTogetherDriverStatus>('unsupported');
  slots = $state.raw<(string | null)[]>(emptySlots());
  pendingRequests = $state.raw<PlayTogetherRequest[]>([]);
  autoAccept = $state(false);
  availableHosts = $state.raw<Partial<Record<string, HostAdvertisement>>>({});
  assignedHostIdentity = $state<string | null>(null);
  assignedSlot = $state<number | null>(null);
  requestPendingForHost = $state<string | null>(null);
  connectedGamepads = $state.raw<ConnectedGamepad[]>([]);
  selectedGamepadIndex = $state<number | null>(null);
  rumbleMuted = $state(!preferences.callPlayTogetherRumble);

  #connected = $state(false);
  #screenSharing = $state(false);
  readonly hostActive = $derived(
    this.#connected && this.driverStatus === 'available' && this.#screenSharing
  );
  readonly activeHostCount = $derived(this.slots.filter((entry) => entry !== null).length);

  readonly #host: PlayTogetherHostBridge;
  readonly #bridge: PlayTogetherHostBridge['bridge'];
  readonly #poller: GamepadPoller;
  #knownPeers = new SvelteSet<string>();
  #lastSeq = new SvelteMap<number, number>();
  #txSeq = 0;
  #unsubscribeData: (() => void) | undefined;
  #unsubscribeRumble: (() => void) | undefined;
  #unsubscribeGamepads: (() => void) | undefined;

  constructor(host: PlayTogetherHostBridge) {
    this.#host = host;
    this.#bridge = host.bridge ?? electronBridge();
    this.#poller = new GamepadPoller({
      onState: (state) => {
        this.#sendInputState(state);
      },
      onDevicesChanged: (devices) => {
        this.connectedGamepads = devices;
      },
    });
    if (this.#bridge?.playTogetherHostCapable) void this.refreshDriverStatus();
    activeSessions.add(this);
  }

  async refreshDriverStatus(): Promise<PlayTogetherDriverStatus> {
    if (!this.#bridge?.playTogetherHostCapable || !this.#bridge.getPlayTogetherStatus) {
      this.driverStatus = 'unsupported';
      return this.driverStatus;
    }
    try {
      this.driverStatus = await this.#bridge.getPlayTogetherStatus();
    } catch {
      this.driverStatus = 'missing';
    }
    if (this.hostActive) await this.#broadcastHostState(true);
    return this.driverStatus;
  }

  attachCall(): void {
    if (this.#connected) return;
    this.#connected = true;
    this.#screenSharing = this.#host.screenShareEnabled();
    this.#knownPeers = new SvelteSet(this.#host.participantIdentities());
    this.#unsubscribeGamepads = this.#poller.watchDevices();
    this.#unsubscribeData = this.#host.onDataReceived((packet) => {
      this.#onDataPacket(packet);
    });
    this.#unsubscribeRumble = this.#bridge?.onPlayTogetherRumble?.((rumble) => {
      if (!this.hostActive || !isValidSlot(rumble.slot)) return;
      const target = this.slots[rumble.slot];
      if (!target) return;
      const frame = encodeRumbleFrame({
        slot: rumble.slot,
        largeMotor: rumble.largeMotor,
        smallMotor: rumble.smallMotor,
        ledNumber: rumble.ledNumber,
        flags: 0,
      });
      void this.#publish(frame, false, [target]);
    });
    if (this.hostActive) void this.#broadcastHostState(true);
  }

  syncCallState(): void {
    if (!this.#connected) return;
    const sharingNow = this.#host.screenShareEnabled();
    const wasHostActive = this.driverStatus === 'available' && this.#screenSharing;
    this.#screenSharing = sharingNow;
    const isHostActive = this.driverStatus === 'available' && this.#screenSharing;

    const currentPeers = new SvelteSet(this.#host.participantIdentities());
    let peerAdded = false;
    for (const id of currentPeers) {
      if (!this.#knownPeers.has(id)) {
        peerAdded = true;
        break;
      }
    }
    for (const id of this.#knownPeers) {
      if (!currentPeers.has(id)) this.#handlePeerLeft(id);
    }
    this.#knownPeers = currentPeers;

    if (!wasHostActive && isHostActive) void this.#broadcastHostState(true);
    else if (wasHostActive && !isHostActive) void this.#deactivateHost(true);
    else if (isHostActive && peerAdded) void this.#broadcastHostState(true);
  }

  async reset(): Promise<void> {
    this.#connected = false;
    this.#screenSharing = false;
    this.#poller.stop();
    this.#unsubscribeData?.();
    this.#unsubscribeData = undefined;
    this.#unsubscribeRumble?.();
    this.#unsubscribeRumble = undefined;
    this.#unsubscribeGamepads?.();
    this.#unsubscribeGamepads = undefined;
    this.#knownPeers.clear();
    await this.#deactivateHost(false);
    this.availableHosts = {};
    this.assignedHostIdentity = null;
    this.assignedSlot = null;
    this.requestPendingForHost = null;
  }

  async assignSlot(slot: number, identity: string | null): Promise<boolean> {
    if (!this.hostActive || !isValidSlot(slot)) return false;
    if (identity === null) {
      await this.revokeSlot(slot);
      return true;
    }
    await this.#bridge?.plugPlayTogetherSlot?.(slot);
    const next = [...this.slots];
    next[slot] = identity;
    this.slots = next;
    this.#lastSeq.delete(slot);
    this.pendingRequests = this.pendingRequests.filter((req) => req.identity !== identity);
    await this.#broadcastHostState(true);
    return true;
  }

  async acceptRequest(identity: string, preferredSlot?: number): Promise<boolean> {
    if (!this.hostActive) return false;
    const slot = this.#pickFreeSlot(preferredSlot);
    return slot === null ? false : this.assignSlot(slot, identity);
  }

  async denyRequest(identity: string): Promise<void> {
    this.pendingRequests = this.pendingRequests.filter((req) => req.identity !== identity);
    await this.#publish(
      encodeControlMessage({ kind: 'request_denied', targetIdentity: identity }),
      true,
      [identity]
    );
  }

  async revokeSlot(slot: number): Promise<void> {
    if (!isValidSlot(slot) || this.slots[slot] === null) return;
    const next = [...this.slots];
    next[slot] = null;
    this.slots = next;
    this.#lastSeq.delete(slot);
    await this.#bridge?.unplugPlayTogetherSlot?.(slot);
    if (this.hostActive) await this.#broadcastHostState(true);
  }

  async revokeAll(): Promise<void> {
    const hadAny = this.slots.some((entry) => entry !== null) || this.pendingRequests.length > 0;
    this.slots = emptySlots();
    this.pendingRequests = [];
    this.#lastSeq.clear();
    await this.#bridge?.unplugAllPlayTogetherSlots?.();
    if (this.hostActive && hadAny) await this.#broadcastHostState(true);
  }

  async setAutoAccept(enabled: boolean): Promise<void> {
    if (this.autoAccept === enabled) return;
    this.autoAccept = enabled;
    if (this.hostActive) await this.#broadcastHostState(true);
  }

  async requestController(hostIdentity: string, preferredSlot?: number): Promise<void> {
    if (!this.#connected || !this.availableHosts[hostIdentity]) return;
    this.requestPendingForHost = hostIdentity;
    await this.#publish(
      encodeControlMessage({
        kind: 'request_slot',
        hostIdentity,
        ...(isValidSlot(preferredSlot) ? { preferredSlot } : {}),
      }),
      true,
      [hostIdentity]
    );
  }

  async cancelRequest(): Promise<void> {
    const hostIdentity = this.requestPendingForHost;
    if (!hostIdentity) return;
    this.requestPendingForHost = null;
    await this.#publish(encodeControlMessage({ kind: 'cancel_request', hostIdentity }), true, [
      hostIdentity,
    ]);
  }

  async releaseController(): Promise<void> {
    const hostIdentity = this.assignedHostIdentity;
    const slot = this.assignedSlot;
    this.#clearGuestAssignment();
    if (hostIdentity !== null && slot !== null) {
      await this.#publish(
        encodeControlMessage({ kind: 'release_slot', hostIdentity, slot }),
        true,
        [hostIdentity]
      );
    }
  }

  selectGamepad(index: number | null): void {
    this.selectedGamepadIndex = index;
    this.#poller.selectGamepad(index);
  }

  setRumbleMuted(muted: boolean): void {
    this.rumbleMuted = muted;
    setPreference('callPlayTogetherRumble', !muted);
  }

  slotForParticipant(identity: string): number | null {
    const index = this.slots.indexOf(identity);
    return index === -1 ? null : index + 1;
  }

  #pickFreeSlot(preferredSlot?: number): number | null {
    if (isValidSlot(preferredSlot) && this.slots[preferredSlot] === null) return preferredSlot;
    const index = this.slots.indexOf(null);
    return index === -1 ? null : index;
  }

  #handlePeerLeft(identity: string): void {
    if (this.availableHosts[identity]) {
      this.availableHosts = withoutHost(this.availableHosts, identity);
    }
    if (this.assignedHostIdentity === identity) this.#clearGuestAssignment();
    if (this.requestPendingForHost === identity) this.requestPendingForHost = null;
    this.pendingRequests = this.pendingRequests.filter((req) => req.identity !== identity);
    for (let slot = 0; slot < PLAY_TOGETHER_SLOTS; slot += 1) {
      if (this.slots[slot] === identity) void this.revokeSlot(slot);
    }
  }

  async #deactivateHost(broadcast: boolean): Promise<void> {
    this.autoAccept = false;
    this.slots = emptySlots();
    this.pendingRequests = [];
    this.#lastSeq.clear();
    await this.#bridge?.unplugAllPlayTogetherSlots?.();
    if (broadcast && this.#connected) await this.#broadcastHostState(false);
  }

  #clearGuestAssignment(): void {
    this.assignedHostIdentity = null;
    this.assignedSlot = null;
    this.#poller.stop();
  }

  #sendInputState(state: GamepadInputState): void {
    if (!this.#connected || this.assignedHostIdentity === null || this.assignedSlot === null) {
      return;
    }
    this.#txSeq = (this.#txSeq + 1) & 0xffff;
    const frame = encodeGamepadInputFrame({ slot: this.assignedSlot, seq: this.#txSeq, ...state });
    void this.#publish(frame, false, [this.assignedHostIdentity]);
  }

  #onDataPacket(packet: CallDataPacket): void {
    if (packet.topic !== PLAY_TOGETHER_TOPIC) return;
    const decoded = decodePlayTogetherPacket(packet.payload);
    if (!decoded) return;
    if (decoded.kind === 'control') {
      this.#onControlMessage(packet.senderIdentity, decoded.message);
      return;
    }
    if (decoded.kind === 'input') {
      if (!this.hostActive) return;
      const { frame } = decoded;
      if (this.slots[frame.slot] !== packet.senderIdentity) return;
      const prev = this.#lastSeq.get(frame.slot);
      if (prev !== undefined && !isNewerSeq(frame.seq, prev)) return;
      this.#lastSeq.set(frame.slot, frame.seq);
      const report = extractNativeGamepadReport(packet.payload);
      if (report) this.#bridge?.sendPlayTogetherReport?.(frame.slot, report);
      return;
    }
    if (
      packet.senderIdentity === this.assignedHostIdentity &&
      decoded.frame.slot === this.assignedSlot &&
      !this.rumbleMuted
    ) {
      this.#poller.applyRumble(decoded.frame.largeMotor, decoded.frame.smallMotor);
    }
  }

  #onControlMessage(sender: string, message: PlayTogetherControlMessage): void {
    const ownId = this.#host.ownIdentity();
    if (message.kind === 'host_state') {
      if (!message.active) {
        this.availableHosts = withoutHost(this.availableHosts, sender);
        if (this.assignedHostIdentity === sender) this.#clearGuestAssignment();
        if (this.requestPendingForHost === sender) this.requestPendingForHost = null;
        return;
      }
      this.availableHosts = {
        ...this.availableHosts,
        [sender]: { hostIdentity: sender, autoAccept: message.autoAccept, slots: message.slots },
      };
      if (!ownId) return;
      const mySlot = message.slots.indexOf(ownId);
      if (mySlot !== -1) {
        const changed = this.assignedHostIdentity !== sender || this.assignedSlot !== mySlot;
        this.assignedHostIdentity = sender;
        this.assignedSlot = mySlot;
        this.requestPendingForHost = null;
        if (changed) this.#poller.start();
      } else if (this.assignedHostIdentity === sender) {
        this.#clearGuestAssignment();
      }
      return;
    }
    if (message.kind === 'request_slot') {
      if (!this.hostActive || (ownId && message.hostIdentity !== ownId)) return;
      if (this.slots.includes(sender)) {
        void this.#broadcastHostState(true);
        return;
      }
      if (this.autoAccept) {
        const slot = this.#pickFreeSlot(message.preferredSlot);
        if (slot !== null) void this.assignSlot(slot, sender);
        else void this.denyRequest(sender);
        return;
      }
      if (!this.pendingRequests.some((req) => req.identity === sender)) {
        this.pendingRequests = [
          ...this.pendingRequests,
          { identity: sender, preferredSlot: message.preferredSlot, requestedAt: Date.now() },
        ];
      }
      return;
    }
    if (message.kind === 'cancel_request') {
      if (!this.hostActive || (ownId && message.hostIdentity !== ownId)) return;
      this.pendingRequests = this.pendingRequests.filter((req) => req.identity !== sender);
      return;
    }
    if (message.kind === 'release_slot') {
      if (this.hostActive && (!ownId || message.hostIdentity === ownId) && this.slots[message.slot] === sender) {
        void this.revokeSlot(message.slot);
      }
      return;
    }
    if (ownId && message.targetIdentity !== ownId) return;
    if (this.requestPendingForHost === sender) this.requestPendingForHost = null;
  }

  async #broadcastHostState(active: boolean): Promise<void> {
    await this.#publish(
      encodeControlMessage({
        kind: 'host_state',
        active,
        autoAccept: active ? this.autoAccept : false,
        slots: active ? this.slots : emptySlots(),
      }),
      true
    );
  }

  async #publish(payload: Uint8Array, reliable: boolean, destinationIdentities?: string[]): Promise<void> {
    await this.#host
      .publishData(payload, {
        reliable,
        topic: PLAY_TOGETHER_TOPIC,
        ...(destinationIdentities ? { destinationIdentities } : {}),
      })
      .catch(() => {});
  }
}

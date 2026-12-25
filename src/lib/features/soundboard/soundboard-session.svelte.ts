import { getContext, setContext } from 'svelte';

import type {
  CallMemberView,
  CoreEvent,
  RoomListItemView,
  RoomPowerLevelsView,
} from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';
import type { CallDataPacket, CallDataPublishOptions } from '#lib/features/call/call-transport.js';
import { participantVolume } from '#lib/features/call/participant-volumes.svelte.js';
import { isRecord } from '#lib/guards.js';
import { canSendState } from '#lib/model/model.js';
import type { RoomList } from '#lib/rooms/room-list.svelte.js';
import { ancestorSpaceIds } from '#lib/rooms/spaces.js';
import { preferences } from '#lib/settings/preferences.svelte.js';

import { prepareSoundUpload } from './audio-clip';
import { SoundboardPlayer } from './soundboard-player';
import {
  decodeSoundboardPacket,
  encodeSoundboardPacket,
  MAX_SOUND_DURATION_MS,
  parseSoundStateEvent,
  serializeSoundContent,
  SOUNDBOARD_EVENT_TYPE,
  SOUNDBOARD_TOPIC,
  type ActiveSoundPlayback,
  type SoundboardDraft,
  type SoundboardPacket,
  type SoundboardSound,
} from './types';

export const SENDER_COOLDOWN_MS = 400;
export const MAX_CONCURRENT_PER_SENDER = 2;
const LOAD_BATCH_SIZE = 4;

export interface SoundboardCallBridge {
  readonly roomId: string | null;
  readonly active: boolean;
  readonly deafened: boolean;
  readonly ownIdentity: string | undefined;
  readonly members: readonly CallMemberView[];
  publishData: (payload: Uint8Array, options: CallDataPublishOptions) => Promise<void>;
  onDataReceived: (listener: (packet: CallDataPacket) => void) => () => void;
}

export interface SoundboardSessionDeps {
  core: Pick<CoreClient, 'rpc' | 'media' | 'subscribeEvents' | 'session'>;
  roomList: Pick<RoomList, 'rooms' | 'roomSpaces'>;
  call: SoundboardCallBridge;
  player?: SoundboardPlayer;
  now?: () => number;
  getGlobalVolume?: () => number;
  getParticipantVolume?: (userId: string) => number;
  onPlaybackError?: (error: unknown) => void;
}

export interface SoundboardPermissionState {
  canEdit: boolean;
  canManagePermissions: boolean;
  membersCanManage: boolean;
  levels: RoomPowerLevelsView | null;
}

export interface SoundboardUploadInput {
  file: File;
  buffer: AudioBuffer;
  name: string;
  emoji: string | null;
  volume: number;
  trimStartMs: number;
  trimEndMs: number;
}

export interface SoundboardUpdateInput {
  name: string;
  emoji: string | null;
  volume: number;
  trimStartMs: number;
  trimEndMs: number;
}

function makePlayId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export class SoundboardSession {
  drawerOpen = $state(false);
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced immutably
  soundsBySpace = $state.raw<ReadonlyMap<string, readonly SoundboardSound[]>>(new Map());
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced immutably
  loadingSpaces = $state.raw<ReadonlySet<string>>(new Set());
  activePlaybacks = $state.raw<readonly ActiveSoundPlayback[]>([]);

  readonly #core: SoundboardSessionDeps['core'];
  readonly #roomList: SoundboardSessionDeps['roomList'];
  readonly #call: SoundboardCallBridge;
  readonly #player: SoundboardPlayer;
  readonly #now: () => number;
  readonly #getGlobalVolume: () => number;
  readonly #getParticipantVolume: (userId: string) => number;
  readonly #onPlaybackError: ((error: unknown) => void) | undefined;

  #unsubscribeData: (() => void) | null = null;
  #unsubscribeCore: (() => void) | null = null;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- internal bookkeeping, never rendered
  #loadedSpaces = new Set<string>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- internal bookkeeping, never rendered
  #inFlightLoads = new Map<string, Promise<void>>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- internal bookkeeping, never rendered
  #lastPlayBySender = new Map<string, number>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- internal bookkeeping, never rendered
  #activeTimers = new Map<string, ReturnType<typeof setTimeout>>();

  readonly activeByIdentity = $derived.by((): ReadonlyMap<string, ActiveSoundPlayback> => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- rebuilt whole on derive
    const map = new Map<string, ActiveSoundPlayback>();
    for (const entry of this.activePlaybacks) {
      map.set(entry.senderIdentity, entry);
    }
    return map;
  });

  readonly currentSpaceIds = $derived.by((): string[] => {
    const roomId = this.#call.roomId;
    if (!roomId) return [];
    const ancestors = ancestorSpaceIds(this.#roomList.roomSpaces(roomId));
    const ordered = [...ancestors].reverse();
    if (!ordered.includes(roomId)) {
      const hasRoomSounds = (this.soundsBySpace.get(roomId)?.length ?? 0) > 0;
      if (ordered.length === 0 || hasRoomSounds) ordered.push(roomId);
    }
    return ordered;
  });

  readonly primaryManageSpaceId = $derived.by((): string | null => {
    const roomId = this.#call.roomId;
    if (!roomId) return null;
    const ancestors = ancestorSpaceIds(this.#roomList.roomSpaces(roomId));
    return ancestors.at(-1) ?? roomId;
  });

  readonly otherSpaceIds = $derived.by((): string[] => {
    const current = this.currentSpaceIds;
    return this.#roomList.rooms
      .filter(
        (room: RoomListItemView) =>
          room.room_kind === 'space' && room.state === 'joined' && !current.includes(room.room_id)
      )
      .map((room) => room.room_id);
  });

  constructor(deps: SoundboardSessionDeps) {
    this.#core = deps.core;
    this.#roomList = deps.roomList;
    this.#call = deps.call;
    this.#player = deps.player ?? new SoundboardPlayer();
    this.#now = deps.now ?? (() => Date.now());
    this.#getGlobalVolume = deps.getGlobalVolume ?? (() => preferences.soundsSoundboardVolume);
    this.#getParticipantVolume = deps.getParticipantVolume ?? participantVolume;
    this.#onPlaybackError = deps.onPlaybackError;

    this.#unsubscribeCore = this.#core.subscribeEvents((event: CoreEvent) => {
      if (event.type !== 'widget_room_event') return;
      if (!isRecord(event.event) || event.event.type !== SOUNDBOARD_EVENT_TYPE) return;
      const roomId = event.event.room_id;
      if (typeof roomId === 'string' && roomId) {
        this.#loadedSpaces.delete(roomId);
        void this.loadSpace(roomId, true);
      }
    });
  }

  attachCall(): void {
    this.detachCall();
    this.#unsubscribeData = this.#call.onDataReceived((packet) => {
      this.#onDataPacket(packet);
    });
  }

  detachCall(): void {
    this.#unsubscribeData?.();
    this.#unsubscribeData = null;
    this.stopAll();
    this.#lastPlayBySender.clear();
  }

  syncDeafened(deafened: boolean): void {
    if (deafened) this.#player.stopAll();
  }

  setOutputDevice(deviceId: string): void {
    this.#player.setOutputDevice(deviceId);
  }

  async loadSpace(spaceId: string, force = false): Promise<void> {
    if (!spaceId) return;
    if (!force && this.#loadedSpaces.has(spaceId)) return;
    const existing = this.#inFlightLoads.get(spaceId);
    if (existing) return existing;

    const promise = this.#fetchSpaceSounds(spaceId);
    this.#inFlightLoads.set(spaceId, promise);
    this.#setLoading(spaceId, true);
    try {
      await promise;
    } finally {
      this.#inFlightLoads.delete(spaceId);
      this.#setLoading(spaceId, false);
    }
  }

  async #fetchSpaceSounds(spaceId: string): Promise<void> {
    try {
      const events = await this.#core.rpc.room_state.fullState({ room_id: spaceId });
      const parsed: SoundboardSound[] = [];
      for (const raw of events) {
        const sound = parseSoundStateEvent(spaceId, raw);
        if (sound) parsed.push(sound);
      }
      parsed.sort((a, b) => a.name.localeCompare(b.name));
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced immutably
      const next = new Map(this.soundsBySpace);
      next.set(spaceId, parsed);
      this.soundsBySpace = next;
      this.#loadedSpaces.add(spaceId);
    } catch (error) {
      console.warn('[sable soundboard] failed to load sounds for', spaceId, error);
    }
  }

  #setLoading(spaceId: string, loading: boolean): void {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced immutably
    const next = new Set(this.loadingSpaces);
    if (loading) next.add(spaceId);
    else next.delete(spaceId);
    this.loadingSpaces = next;
  }

  async loadAllJoinedSpaces(force = false): Promise<void> {
    const primary = this.currentSpaceIds;
    await Promise.all(primary.map((id) => this.loadSpace(id, force)));
    const rest = this.otherSpaceIds;
    for (let i = 0; i < rest.length; i += LOAD_BATCH_SIZE) {
      await Promise.all(rest.slice(i, i + LOAD_BATCH_SIZE).map((id) => this.loadSpace(id, force)));
    }
  }

  soundsForSpace(spaceId: string): readonly SoundboardSound[] {
    return this.soundsBySpace.get(spaceId) ?? [];
  }

  async playSound(sound: SoundboardSound): Promise<void> {
    const playId = makePlayId();
    const packet: SoundboardPacket = {
      v: 1,
      type: 'play',
      playId,
      soundId: sound.id,
      spaceId: sound.spaceId,
      name: sound.name,
      emoji: sound.emoji,
      url: sound.url,
      volume: sound.volume,
      trimStartMs: sound.trimStartMs,
      trimEndMs: sound.trimEndMs,
    };

    const ownIdentity = this.#call.ownIdentity ?? this.#core.session?.user_id ?? 'local';
    const ownUserId = this.#core.session?.user_id ?? null;
    this.#triggerPlayback(packet, ownIdentity, ownUserId, false);

    if (this.#call.active) {
      try {
        await this.#call.publishData(encodeSoundboardPacket(packet), {
          reliable: true,
          topic: SOUNDBOARD_TOPIC,
        });
      } catch (error) {
        console.warn('[sable soundboard] failed to broadcast sound', error);
      }
    }
  }

  async ensureOpenPermissions(spaceId: string): Promise<SoundboardPermissionState> {
    if (!spaceId) {
      return { canEdit: false, canManagePermissions: false, membersCanManage: false, levels: null };
    }
    const [permissions, loadedLevels] = await Promise.all([
      this.#core.rpc.members.permissions({ room_id: spaceId }),
      this.#core.rpc.members.powerLevels({ room_id: spaceId }),
    ]);
    let levels = loadedLevels;
    const explicit = Object.hasOwn(levels.events, SOUNDBOARD_EVENT_TYPE);
    if (permissions.can_change_power_levels && !explicit) {
      try {
        levels = await this.#core.rpc.members.setPowerLevel({
          room_id: spaceId,
          levels: $state.snapshot(levels),
          location: { kind: 'state', event_type: SOUNDBOARD_EVENT_TYPE },
          level: 0,
        });
      } catch (error) {
        console.warn('[sable soundboard] failed to auto-open soundboard permissions', error);
      }
    }
    return {
      canEdit: canSendState(levels, permissions.own_power_level, SOUNDBOARD_EVENT_TYPE),
      canManagePermissions: permissions.can_change_power_levels,
      membersCanManage: levels.events[SOUNDBOARD_EVENT_TYPE] === 0,
      levels,
    };
  }

  async previewSound(sound: SoundboardSound): Promise<void> {
    const playId = `preview-${makePlayId()}`;
    const globalVolume = this.#getGlobalVolume();
    if (globalVolume <= 0) return;
    try {
      await this.#player.playFromUrl(
        sound.url,
        (url) => this.#core.media.fetchMedia(url, 0, 0, false),
        {
          playId,
          trimStartMs: sound.trimStartMs,
          trimEndMs: sound.trimEndMs,
          gain: sound.volume * globalVolume,
        }
      );
    } catch (error) {
      console.warn('[sable soundboard] preview failed', error);
      this.#onPlaybackError?.(error);
    }
  }

  previewBuffer(buffer: AudioBuffer, trimStartMs: number, trimEndMs: number, volume: number) {
    const globalVolume = this.#getGlobalVolume();
    return this.#player.playBuffer(buffer, {
      playId: `preview-buf-${makePlayId()}`,
      trimStartMs,
      trimEndMs,
      gain: volume * Math.max(globalVolume, 0.25),
    });
  }

  stopAll(): void {
    this.#player.stopAll();
    for (const timer of this.#activeTimers.values()) clearTimeout(timer);
    this.#activeTimers.clear();
    this.activePlaybacks = [];
  }

  async addSound(spaceId: string, input: SoundboardUploadInput): Promise<SoundboardSound> {
    const prepared = await prepareSoundUpload(
      input.file,
      input.buffer,
      input.trimStartMs,
      input.trimEndMs
    );
    const url = await this.#core.media.uploadMedia(prepared.mime, prepared.bytes);
    const soundId = makePlayId();
    const draft: SoundboardDraft = {
      name: input.name,
      url,
      emoji: input.emoji,
      volume: input.volume,
      durationMs: prepared.durationMs,
      trimStartMs: prepared.trimStartMs,
      trimEndMs: prepared.trimEndMs,
      mime: prepared.mime,
      size: prepared.bytes.byteLength,
    };
    const content = serializeSoundContent(draft);
    await this.#core.rpc.room_state.sendEvent({
      room_id: spaceId,
      event_type: SOUNDBOARD_EVENT_TYPE,
      state_key: soundId,
      content,
    });
    await this.loadSpace(spaceId, true);
    await this.#broadcastCatalogUpdated(spaceId);
    void this.ensureOpenPermissions(spaceId).catch(() => {});
    const added = this.soundsForSpace(spaceId).find((entry) => entry.id === soundId);
    return (
      added ?? {
        id: soundId,
        spaceId,
        ...draft,
        addedBy: this.#core.session?.user_id ?? null,
        addedAt: this.#now(),
      }
    );
  }

  async updateSound(
    spaceId: string,
    sound: SoundboardSound,
    patch: SoundboardUpdateInput
  ): Promise<void> {
    const content = serializeSoundContent({
      name: patch.name,
      url: sound.url,
      emoji: patch.emoji,
      volume: patch.volume,
      durationMs: sound.durationMs,
      trimStartMs: patch.trimStartMs,
      trimEndMs: patch.trimEndMs,
      mime: sound.mime,
      size: sound.size,
    });
    await this.#core.rpc.room_state.sendEvent({
      room_id: spaceId,
      event_type: SOUNDBOARD_EVENT_TYPE,
      state_key: sound.id,
      content,
    });
    await this.loadSpace(spaceId, true);
    await this.#broadcastCatalogUpdated(spaceId);
  }

  async deleteSound(spaceId: string, soundId: string): Promise<void> {
    const existing = this.soundsForSpace(spaceId).find((entry) => entry.id === soundId);
    await this.#core.rpc.room_state.sendEvent({
      room_id: spaceId,
      event_type: SOUNDBOARD_EVENT_TYPE,
      state_key: soundId,
      content: {},
    });
    if (existing) this.#player.evict(existing.url);
    await this.loadSpace(spaceId, true);
    await this.#broadcastCatalogUpdated(spaceId);
  }

  async #broadcastCatalogUpdated(spaceId: string): Promise<void> {
    if (!this.#call.active) return;
    const packet: SoundboardPacket = { v: 1, type: 'catalog_updated', spaceId };
    try {
      await this.#call.publishData(encodeSoundboardPacket(packet), {
        reliable: true,
        topic: SOUNDBOARD_TOPIC,
      });
    } catch (error) {
      console.debug('[sable soundboard] catalog update broadcast failed', error);
    }
  }

  #onDataPacket(packet: CallDataPacket): void {
    if (packet.topic !== SOUNDBOARD_TOPIC) return;
    const decoded = decodeSoundboardPacket(packet.payload);
    if (!decoded) return;

    if (decoded.type === 'catalog_updated') {
      this.#loadedSpaces.delete(decoded.spaceId);
      void this.loadSpace(decoded.spaceId, true);
      return;
    }

    const ownIdentity = this.#call.ownIdentity;
    if (ownIdentity && packet.senderIdentity === ownIdentity) return;

    const now = this.#now();
    const last = this.#lastPlayBySender.get(packet.senderIdentity) ?? 0;
    if (now - last < SENDER_COOLDOWN_MS) return;

    const senderActiveCount = this.activePlaybacks.filter(
      (entry) => entry.senderIdentity === packet.senderIdentity
    ).length;
    if (senderActiveCount >= MAX_CONCURRENT_PER_SENDER) return;

    this.#lastPlayBySender.set(packet.senderIdentity, now);
    const senderUserId =
      this.#call.members.find((member) => member.identity === packet.senderIdentity)?.user_id ??
      null;
    this.#triggerPlayback(decoded, packet.senderIdentity, senderUserId, true);
  }

  #triggerPlayback(
    packet: Extract<SoundboardPacket, { type: 'play' }>,
    senderIdentity: string,
    senderUserId: string | null,
    isRemote: boolean
  ): void {
    const durationMs = Math.max(
      100,
      Math.min(MAX_SOUND_DURATION_MS, packet.trimEndMs - packet.trimStartMs)
    );
    const entry: ActiveSoundPlayback = {
      playId: packet.playId,
      soundId: packet.soundId,
      name: packet.name,
      emoji: packet.emoji,
      senderIdentity,
      senderUserId,
      startedAt: this.#now(),
      durationMs,
    };
    this.activePlaybacks = [...this.activePlaybacks, entry];

    const finish = (): void => {
      const timer = this.#activeTimers.get(packet.playId);
      if (timer !== undefined) {
        clearTimeout(timer);
        this.#activeTimers.delete(packet.playId);
      }
      this.activePlaybacks = this.activePlaybacks.filter((item) => item.playId !== packet.playId);
    };
    const timer = setTimeout(finish, durationMs + 500);
    this.#activeTimers.set(packet.playId, timer);

    const globalVolume = this.#getGlobalVolume();
    const senderMuted =
      isRemote && senderUserId !== null && this.#getParticipantVolume(senderUserId) <= 0;
    if (this.#call.deafened || globalVolume <= 0 || senderMuted) return;

    void this.#player
      .playFromUrl(packet.url, (url) => this.#core.media.fetchMedia(url, 0, 0, false), {
        playId: packet.playId,
        trimStartMs: packet.trimStartMs,
        trimEndMs: packet.trimEndMs,
        gain: packet.volume * globalVolume,
        onEnded: finish,
      })
      .catch((error: unknown) => {
        console.warn('[sable soundboard] playback failed', error);
        this.#onPlaybackError?.(error);
        finish();
      });
  }

  dispose(): void {
    this.detachCall();
    this.#unsubscribeCore?.();
    this.#unsubscribeCore = null;
    this.#player.dispose();
  }
}

const SOUNDBOARD_CONTEXT_KEY = Symbol('sable-soundboard-session');

export function provideSoundboardSession(session: SoundboardSession): void {
  setContext(SOUNDBOARD_CONTEXT_KEY, session);
}

export function maybeUseSoundboardSession(): SoundboardSession | undefined {
  return getContext<SoundboardSession | undefined>(SOUNDBOARD_CONTEXT_KEY);
}

export function useSoundboardSession(): SoundboardSession {
  const session = maybeUseSoundboardSession();
  if (!session) throw new Error('SoundboardSession context not provided');
  return session;
}

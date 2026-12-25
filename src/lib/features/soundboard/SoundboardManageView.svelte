<script lang="ts">
  import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
  import MegaphoneSimpleIcon from 'phosphor-svelte/lib/MegaphoneSimpleIcon';
  import PencilSimpleIcon from 'phosphor-svelte/lib/PencilSimpleIcon';
  import PlayIcon from 'phosphor-svelte/lib/PlayIcon';
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';

  import type { RoomPowerLevelsView } from '#src/generated/protocol';
  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import ConfirmDialog from '#lib/ui/primitives/ConfirmDialog.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';

  import SoundboardUploadDialog from './SoundboardUploadDialog.svelte';
  import type { SoundboardSession } from './soundboard-session.svelte.js';
  import {
    formatSoundDuration,
    SOUNDBOARD_EVENT_TYPE,
    type SoundboardSound,
  } from './types.js';

  const MEMBER_LEVEL = 0;
  const MODERATOR_LEVEL = 50;

  interface Props {
    spaceId: string;
    soundboard: SoundboardSession;
    onBack: () => void;
  }

  let { spaceId, soundboard, onBack }: Props = $props();
  const core = useCoreClient();
  const roomList = useRoomList();

  let loadingPerms = $state(true);
  let canEdit = $state(false);
  let canManagePermissions = $state(false);
  let membersCanManage = $state(false);
  let levels = $state.raw<RoomPowerLevelsView | null>(null);
  let busy = $state(false);
  let errorKey = $state<string | null>(null);
  let dialogOpen = $state(false);
  let editingSound = $state<SoundboardSound | null>(null);
  let soundToRemove = $state<SoundboardSound | null>(null);
  let permRun = 0;

  let spaceName = $derived(roomList.labelFor(spaceId));
  let sounds = $derived(soundboard.soundsForSpace(spaceId));
  let loadingSounds = $derived(soundboard.loadingSpaces.has(spaceId));

  $effect(() => {
    const target = spaceId;
    const current = ++permRun;
    loadingPerms = true;
    errorKey = null;
    void soundboard
      .ensureOpenPermissions(target)
      .then((state) => {
        if (current !== permRun) return;
        canEdit = state.canEdit;
        canManagePermissions = state.canManagePermissions;
        membersCanManage = state.membersCanManage;
        levels = state.levels;
      })
      .catch(() => {
        if (current !== permRun) return;
        canEdit = false;
        canManagePermissions = false;
        membersCanManage = false;
        levels = null;
      })
      .finally(() => {
        if (current === permRun) loadingPerms = false;
      });
  });

  function openAdd(): void {
    editingSound = null;
    dialogOpen = true;
  }

  function openEdit(sound: SoundboardSound): void {
    editingSound = sound;
    dialogOpen = true;
  }

  async function toggleMembersCanManage(allowed: boolean): Promise<void> {
    if (!levels || busy) return;
    busy = true;
    errorKey = null;
    try {
      const updated = await core.rpc.members.setPowerLevel({
        room_id: spaceId,
        levels: $state.snapshot(levels),
        location: { kind: 'state', event_type: SOUNDBOARD_EVENT_TYPE },
        level: allowed ? MEMBER_LEVEL : MODERATOR_LEVEL,
      });
      levels = updated;
      membersCanManage = allowed;
    } catch (error) {
      console.warn('[sable soundboard] failed to update permission', error);
      errorKey = 'soundboard.errorSave';
    } finally {
      busy = false;
    }
  }

  async function confirmRemove(): Promise<void> {
    const sound = soundToRemove;
    if (!sound || busy) return;
    busy = true;
    errorKey = null;
    try {
      await soundboard.deleteSound(spaceId, sound.id);
      soundToRemove = null;
    } catch (error) {
      console.warn('[sable soundboard] delete failed', error);
      errorKey = 'soundboard.errorDelete';
    } finally {
      busy = false;
    }
  }
</script>

<div class="manage">
  <div class="manage-bar">
    <Button variant="ghost" size="small" onclick={onBack}>
      <ArrowLeftIcon class="mirror-rtl" weight="bold" />
      {i18n.t('common.back')}
    </Button>
    <span class="space-name">{spaceName}</span>
    {#if canEdit}
      <Button variant="primary" size="small" onclick={openAdd}>
        <PlusIcon weight="bold" />
        {i18n.t('soundboard.addSound')}
      </Button>
    {/if}
  </div>

  {#if errorKey}
    <Alert variant="critical" role="alert">{i18n.t(errorKey)}</Alert>
  {/if}

  {#if !loadingPerms && !canEdit}
    <Alert variant="info">{i18n.t('soundboard.manageNeedsAdmin')}</Alert>
  {/if}

  {#if canManagePermissions}
    <label class="perm-row">
      <div class="perm-text">
        <span class="perm-title">{i18n.t('soundboard.allowMembersTitle')}</span>
        <span class="perm-hint">{i18n.t('soundboard.allowMembersHint')}</span>
      </div>
      <Switch
        label={i18n.t('soundboard.allowMembersTitle')}
        checked={membersCanManage}
        disabled={busy || levels === null}
        onCheckedChange={(checked) => {
          void toggleMembersCanManage(checked);
        }}
      />
    </label>
  {/if}

  <div class="manage-list">
    {#if (loadingSounds || loadingPerms) && sounds.length === 0}
      <div class="status" role="status"><Spinner small /></div>
    {:else if sounds.length === 0}
      <p class="empty">
        {i18n.t(canEdit ? 'soundboard.emptyServer' : 'soundboard.emptyNoPermission')}
      </p>
    {:else}
      {#each sounds as sound (sound.id)}
        <div class="manage-row">
          <span class="row-emoji" aria-hidden="true">
            {#if sound.emoji}
              {sound.emoji}
            {:else}
              <MegaphoneSimpleIcon weight="fill" />
            {/if}
          </span>
          <div class="row-meta">
            <span class="row-name">{sound.name}</span>
            <span class="row-sub">
              {formatSoundDuration(sound.trimEndMs - sound.trimStartMs)} · {Math.round(
                sound.volume * 100
              )}%
            </span>
          </div>
          <div class="row-actions">
            <IconButton
              variant="ghost"
              size="small"
              label={i18n.t('soundboard.previewSound', { name: sound.name })}
              onclick={() => void soundboard.previewSound(sound)}
            >
              <PlayIcon weight="fill" />
            </IconButton>
            {#if canEdit}
              <IconButton
                variant="ghost"
                size="small"
                label={i18n.t('soundboard.editSound')}
                disabled={busy}
                onclick={() => openEdit(sound)}
              >
                <PencilSimpleIcon />
              </IconButton>
              <IconButton
                variant="ghost"
                size="small"
                label={i18n.t('soundboard.deleteSound', { name: sound.name })}
                disabled={busy}
                onclick={() => {
                  soundToRemove = sound;
                }}
              >
                <TrashIcon />
              </IconButton>
            {/if}
          </div>
        </div>
      {/each}
    {/if}
  </div>
</div>

<SoundboardUploadDialog
  open={dialogOpen}
  {spaceId}
  {soundboard}
  editing={editingSound}
  onOpenChange={(next) => {
    dialogOpen = next;
    if (!next) editingSound = null;
  }}
/>

<ConfirmDialog
  open={soundToRemove !== null}
  onOpenChange={(next: boolean) => {
    if (!next && !busy) soundToRemove = null;
  }}
  title={i18n.t('soundboard.deleteConfirm', { name: soundToRemove?.name ?? '' })}
  description={i18n.t('soundboard.deleteHint')}
  confirmLabel={i18n.t('common.remove')}
  {busy}
  onConfirm={() => void confirmRemove()}
/>

<style>
  .manage {
    display: grid;
    gap: var(--space-200);
    min-height: 0;
  }

  .manage-bar {
    align-items: center;
    display: flex;
    gap: var(--space-150);
  }

  .space-name {
    color: var(--surface-var-on-container);
    flex: 1;
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .perm-row {
    align-items: center;
    background: var(--surface-var-container);
    border-radius: var(--radii-300);
    cursor: pointer;
    display: flex;
    gap: var(--space-200);
    justify-content: space-between;
    padding: var(--space-150) var(--space-200);
  }

  .perm-text {
    display: grid;
    gap: var(--space-050);
    min-width: 0;
  }

  .perm-title {
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
  }

  .perm-hint {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
  }

  .manage-list {
    display: grid;
    gap: var(--space-100);
    max-block-size: 20rem;
    overflow-y: auto;
  }

  .manage-row {
    align-items: center;
    background: var(--surface-var-container);
    border-radius: var(--radii-300);
    display: flex;
    gap: var(--space-150);
    padding: var(--space-100) var(--space-150);
  }

  .row-emoji {
    align-items: center;
    display: inline-flex;
    flex: none;
    font-size: var(--font-size-heading);
    justify-content: center;
    min-height: 1.5rem;
    min-width: 1.5rem;
  }

  .row-emoji :global(svg) {
    color: var(--primary-main);
    height: 1.125rem;
    width: 1.125rem;
  }

  .row-meta {
    display: grid;
    flex: 1;
    min-width: 0;
  }

  .row-name {
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row-sub {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
  }

  .row-actions {
    align-items: center;
    display: flex;
    flex: none;
    gap: var(--space-050);
  }

  .status,
  .empty {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: 0;
    padding: var(--space-300);
    text-align: center;
  }
</style>

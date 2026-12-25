<script lang="ts">
  import MegaphoneSimpleIcon from 'phosphor-svelte/lib/MegaphoneSimpleIcon';
  import PencilSimpleIcon from 'phosphor-svelte/lib/PencilSimpleIcon';
  import PlayIcon from 'phosphor-svelte/lib/PlayIcon';
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';

  import type {
    RoomListItemView,
    RoomPermissionsView,
    RoomPowerLevelsView,
  } from '#src/generated/protocol';
  import { useCoreClient } from '#lib/core/context.js';
  import { maybeUseSoundboardSession } from '#lib/features/soundboard/soundboard-session.svelte.js';
  import SoundboardUploadDialog from '#lib/features/soundboard/SoundboardUploadDialog.svelte';
  import {
    formatSoundDuration,
    SOUNDBOARD_EVENT_TYPE,
    type SoundboardSound,
  } from '#lib/features/soundboard/types.js';
  import { i18n } from '#lib/i18n.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import ConfirmDialog from '#lib/ui/primitives/ConfirmDialog.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import SettingsRow from '#lib/ui/primitives/SettingsRow.svelte';
  import SettingsSection from '#lib/ui/primitives/SettingsSection.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';

  import { canSendState } from './permission-groups';

  import '#lib/ui/primitives/settings-row.css';

  const MEMBER_LEVEL = 0;
  const MODERATOR_LEVEL = 50;

  interface Props {
    room: RoomListItemView | null;
    permissions: RoomPermissionsView | null;
    levels: RoomPowerLevelsView | null;
  }

  let { room, permissions, levels }: Props = $props();
  const core = useCoreClient();
  const soundboard = maybeUseSoundboardSession();

  let currentLevels = $state.raw<RoomPowerLevelsView | null>(null);
  let effectiveLevels = $derived(currentLevels ?? levels);
  let roomId = $derived(room?.room_id ?? null);
  let ownLevel = $derived(permissions?.own_power_level ?? 0);
  let canEdit = $derived(canSendState(effectiveLevels, ownLevel, SOUNDBOARD_EVENT_TYPE));
  let canManagePermissions = $derived(permissions?.can_change_power_levels ?? false);
  let membersCanAdd = $derived(effectiveLevels?.events[SOUNDBOARD_EVENT_TYPE] === MEMBER_LEVEL);

  let sounds = $derived(roomId && soundboard ? soundboard.soundsForSpace(roomId) : []);
  let loading = $derived(roomId && soundboard ? soundboard.loadingSpaces.has(roomId) : false);

  let dialogOpen = $state(false);
  let editingSound = $state<SoundboardSound | null>(null);
  let soundToRemove = $state<SoundboardSound | null>(null);
  let busy = $state(false);
  let errorKey = $state<string | null>(null);

  $effect(() => {
    const target = roomId;
    if (!target || !soundboard) return;
    currentLevels = null;
    void soundboard.loadSpace(target, true);
    void soundboard
      .ensureOpenPermissions(target)
      .then((state) => {
        if (state.levels) currentLevels = state.levels;
      })
      .catch(() => {});
  });

  function openAdd(): void {
    editingSound = null;
    dialogOpen = true;
  }

  function openEdit(sound: SoundboardSound): void {
    editingSound = sound;
    dialogOpen = true;
  }

  async function toggleMembersCanAdd(allowed: boolean): Promise<void> {
    const target = roomId;
    const base = effectiveLevels;
    if (!target || !base || busy) return;
    busy = true;
    errorKey = null;
    try {
      currentLevels = await core.rpc.members.setPowerLevel({
        room_id: target,
        levels: $state.snapshot(base),
        location: { kind: 'state', event_type: SOUNDBOARD_EVENT_TYPE },
        level: allowed ? MEMBER_LEVEL : MODERATOR_LEVEL,
      });
    } catch (error) {
      console.warn('[sable soundboard] failed to update permission', error);
      errorKey = 'soundboard.errorSave';
    } finally {
      busy = false;
    }
  }

  async function confirmRemove(): Promise<void> {
    const target = roomId;
    const sound = soundToRemove;
    if (!target || !sound || !soundboard || busy) return;
    busy = true;
    errorKey = null;
    try {
      await soundboard.deleteSound(target, sound.id);
      soundToRemove = null;
    } catch (error) {
      console.warn('[sable soundboard] delete failed', error);
      errorKey = 'soundboard.errorDelete';
    } finally {
      busy = false;
    }
  }
</script>

<div class="section">
  {#if errorKey}
    <Alert variant="critical" role="alert">{i18n.t(errorKey)}</Alert>
  {/if}

  {#if canManagePermissions}
    <SettingsSection headingId="room-soundboard-perms" title={i18n.t('soundboard.title')}>
      <ul class="settings-rows">
        <SettingsRow
          title={i18n.t('soundboard.allowMembersTitle')}
          description={i18n.t('soundboard.allowMembersHint')}
        >
          <Switch
            label={i18n.t('soundboard.allowMembersTitle')}
            checked={membersCanAdd}
            disabled={busy || effectiveLevels === null}
            onCheckedChange={(checked) => {
              void toggleMembersCanAdd(checked);
            }}
          />
        </SettingsRow>
      </ul>
    </SettingsSection>
  {/if}

  <SettingsSection
    headingId="room-soundboard-list"
    title={i18n.t('soundboard.title')}
    description={i18n.t('soundboard.emptyServer')}
  >
    {#if canEdit && roomId && soundboard}
      <div class="settings-form add-bar">
        <Button variant="primary" size="small" onclick={openAdd}>
          <PlusIcon weight="bold" />
          {i18n.t('soundboard.addSound')}
        </Button>
      </div>
    {/if}

    {#if loading && sounds.length === 0}
      <p class="settings-status" role="status"><Spinner small /></p>
    {:else if sounds.length === 0}
      <p class="settings-status">
        {i18n.t(canEdit ? 'soundboard.emptyServer' : 'soundboard.emptyNoPermission')}
      </p>
    {:else}
      <ul class="settings-rows">
        {#each sounds as sound (sound.id)}
          <SettingsRow
            title={sound.name}
            description={`${formatSoundDuration(sound.trimEndMs - sound.trimStartMs)} · ${Math.round(sound.volume * 100)}%`}
          >
            {#snippet before()}
              <span class="sound-emoji" aria-hidden="true">
                {#if sound.emoji}
                  {sound.emoji}
                {:else}
                  <MegaphoneSimpleIcon weight="fill" />
                {/if}
              </span>
            {/snippet}
            <IconButton
              variant="subtle"
              size="small"
              label={i18n.t('soundboard.previewSound', { name: sound.name })}
              onclick={() => void soundboard?.previewSound(sound)}
            >
              <PlayIcon weight="fill" />
            </IconButton>
            {#if canEdit}
              <IconButton
                variant="subtle"
                size="small"
                label={i18n.t('soundboard.editSound')}
                disabled={busy}
                onclick={() => openEdit(sound)}
              >
                <PencilSimpleIcon />
              </IconButton>
              <IconButton
                variant="subtle"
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
          </SettingsRow>
        {/each}
      </ul>
    {/if}
  </SettingsSection>
</div>

{#if roomId && soundboard}
  <SoundboardUploadDialog
    open={dialogOpen}
    spaceId={roomId}
    {soundboard}
    editing={editingSound}
    onOpenChange={(next) => {
      dialogOpen = next;
      if (!next) editingSound = null;
    }}
  />
{/if}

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
  .section {
    display: grid;
    gap: var(--space-600);
  }

  .add-bar {
    display: flex;
    justify-content: flex-start;
  }

  .sound-emoji {
    align-items: center;
    display: inline-flex;
    font-size: var(--font-size-heading);
    justify-content: center;
    min-height: 1.5rem;
    min-width: 1.5rem;
  }
</style>

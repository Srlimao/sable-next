<script lang="ts">
  import MegaphoneSimpleIcon from 'phosphor-svelte/lib/MegaphoneSimpleIcon';
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
  import SpeakerHighIcon from 'phosphor-svelte/lib/SpeakerHighIcon';
  import SpeakerSlashIcon from 'phosphor-svelte/lib/SpeakerSlashIcon';
  import StopIcon from 'phosphor-svelte/lib/StopIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';

  import { useCoreClient } from '#lib/core/context.js';
  import { canSendState } from '#lib/features/room/settings/permission-groups.js';
  import { i18n } from '#lib/i18n.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import ResponsiveDialog from '#lib/ui/primitives/ResponsiveDialog.svelte';
  import Slider from '#lib/ui/primitives/Slider.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';

  import SoundboardTile from './SoundboardTile.svelte';
  import SoundboardUploadDialog from './SoundboardUploadDialog.svelte';
  import type { SoundboardSession } from './soundboard-session.svelte.js';
  import { SOUNDBOARD_EVENT_TYPE, type SoundboardSound } from './types.js';

  interface Props {
    soundboard: SoundboardSession;
  }

  let { soundboard }: Props = $props();
  const core = useCoreClient();
  const roomList = useRoomList();

  let search = $state('');
  let uploadOpen = $state(false);
  let canAdd = $state(false);
  let lastNonZeroVolume = 1;
  let permCheckRun = 0;

  $effect(() => {
    if (soundboard.drawerOpen) {
      void soundboard.loadAllJoinedSpaces();
    }
  });

  let needle = $derived(search.trim().toLowerCase());
  let manageSpaceId = $derived(soundboard.primaryManageSpaceId);
  let activeSoundIds = $derived(new Set(soundboard.activePlaybacks.map((item) => item.soundId)));

  $effect(() => {
    const target = manageSpaceId;
    if (!soundboard.drawerOpen || !target) {
      canAdd = false;
      return;
    }
    const current = ++permCheckRun;
    canAdd = false;
    void Promise.all([
      core.rpc.members.permissions({ room_id: target }),
      core.rpc.members.powerLevels({ room_id: target }),
    ])
      .then(([permissions, levels]) => {
        if (current !== permCheckRun) return;
        canAdd = canSendState(levels, permissions.own_power_level, SOUNDBOARD_EVENT_TYPE);
      })
      .catch(() => {
        if (current === permCheckRun) canAdd = false;
      });
  });

  function filterSounds(list: readonly SoundboardSound[]): readonly SoundboardSound[] {
    if (!needle) return list;
    return list.filter(
      (sound) =>
        sound.name.toLowerCase().includes(needle) ||
        (sound.emoji !== null && sound.emoji.includes(needle))
    );
  }

  let currentGroups = $derived(
    soundboard.currentSpaceIds.map((spaceId) => ({
      spaceId,
      label: roomList.labelFor(spaceId),
      sounds: filterSounds(soundboard.soundsForSpace(spaceId)),
      loading: soundboard.loadingSpaces.has(spaceId),
    }))
  );

  let otherGroups = $derived(
    soundboard.otherSpaceIds
      .map((spaceId) => ({
        spaceId,
        label: roomList.labelFor(spaceId),
        sounds: filterSounds(soundboard.soundsForSpace(spaceId)),
        loading: soundboard.loadingSpaces.has(spaceId),
      }))
      .filter((group) => group.sounds.length > 0)
  );

  function toggleMute(): void {
    const current = preferences.soundsSoundboardVolume;
    if (current > 0) {
      lastNonZeroVolume = current;
      setPreference('soundsSoundboardVolume', 0);
    } else {
      setPreference('soundsSoundboardVolume', lastNonZeroVolume || 1);
    }
  }
</script>

<ResponsiveDialog
  bind:open={soundboard.drawerOpen}
  label={i18n.t('soundboard.title')}
  closeLabel={i18n.t('common.dismiss')}
  expandable
>
  <div class="drawer">
    <header class="drawer-header">
      <div class="heading">
        <MegaphoneSimpleIcon weight="bold" />
        <h2>{i18n.t('soundboard.title')}</h2>
      </div>
      <div class="header-actions">
        {#if soundboard.activePlaybacks.length > 0}
          <Button variant="ghost" size="small" onclick={() => soundboard.stopAll()}>
            <StopIcon weight="fill" />
            {i18n.t('soundboard.stopAll')}
          </Button>
        {/if}
        {#if canAdd && manageSpaceId}
          <Button variant="secondary" size="small" onclick={() => (uploadOpen = true)}>
            <PlusIcon weight="bold" />
            {i18n.t('soundboard.addSound')}
          </Button>
        {/if}
        <IconButton
          variant="ghost"
          size="small"
          label={i18n.t('common.dismiss')}
          onclick={() => (soundboard.drawerOpen = false)}
        >
          <XIcon weight="bold" />
        </IconButton>
      </div>
    </header>

    <TextInput
      bind:value={search}
      placeholder={i18n.t('soundboard.searchPlaceholder')}
      aria-label={i18n.t('soundboard.searchPlaceholder')}
    />

    <div class="sections">
      {#if currentGroups.length > 0}
        <section class="group">
          <h3 class="group-title">{i18n.t('soundboard.thisServer')}</h3>
          {#each currentGroups as group (group.spaceId)}
            {#if currentGroups.length > 1}
              <p class="space-label">{group.label}</p>
            {/if}
            {#if group.loading && group.sounds.length === 0}
              <div class="status"><Spinner small /></div>
            {:else if group.sounds.length === 0}
              <div class="empty">
                <p>{i18n.t(canAdd ? 'soundboard.emptyServer' : 'soundboard.emptyNoPermission')}</p>
                {#if canAdd && manageSpaceId}
                  <Button variant="primary" size="small" onclick={() => (uploadOpen = true)}>
                    <PlusIcon weight="bold" />
                    {i18n.t('soundboard.addSound')}
                  </Button>
                {/if}
              </div>
            {:else}
              <div class="grid">
                {#each group.sounds as sound (sound.id)}
                  <SoundboardTile
                    {sound}
                    playing={activeSoundIds.has(sound.id)}
                    onPlay={(item) => void soundboard.playSound(item)}
                    onPreview={(item) => void soundboard.previewSound(item)}
                  />
                {/each}
              </div>
            {/if}
          {/each}
        </section>
      {/if}

      {#if otherGroups.length > 0}
        <section class="group">
          <h3 class="group-title">{i18n.t('soundboard.otherServers')}</h3>
          {#each otherGroups as group (group.spaceId)}
            <p class="space-label">{group.label}</p>
            <div class="grid">
              {#each group.sounds as sound (sound.id)}
                <SoundboardTile
                  {sound}
                  playing={activeSoundIds.has(sound.id)}
                  onPlay={(item) => void soundboard.playSound(item)}
                  onPreview={(item) => void soundboard.previewSound(item)}
                />
              {/each}
            </div>
          {/each}
        </section>
      {/if}
    </div>

    <footer class="volume-footer">
      <IconButton
        variant="ghost"
        size="small"
        label={i18n.t('sounds.soundboard')}
        aria-pressed={preferences.soundsSoundboardVolume === 0}
        onclick={toggleMute}
      >
        {#if preferences.soundsSoundboardVolume === 0}
          <SpeakerSlashIcon weight="bold" />
        {:else}
          <SpeakerHighIcon weight="bold" />
        {/if}
      </IconButton>
      <div class="volume-slider">
        <Slider
          min={0}
          max={2}
          step={0.05}
          label={i18n.t('sounds.soundboard')}
          value={preferences.soundsSoundboardVolume}
          oninput={(value) => {
            preferences.soundsSoundboardVolume = value;
          }}
          oncommit={(value) => {
            setPreference('soundsSoundboardVolume', value);
          }}
        />
      </div>
      <span class="volume-reading">{Math.round(preferences.soundsSoundboardVolume * 100)}%</span>
    </footer>
  </div>
</ResponsiveDialog>

{#if manageSpaceId}
  <SoundboardUploadDialog
    open={uploadOpen}
    spaceId={manageSpaceId}
    {soundboard}
    onOpenChange={(next) => (uploadOpen = next)}
  />
{/if}

<style>
  .drawer {
    display: grid;
    gap: var(--space-250);
    inline-size: min(32rem, calc(100vw - 2rem));
    max-block-size: min(40rem, calc(100vh - 4rem));
    padding: var(--space-300);
  }

  .drawer-header {
    align-items: center;
    display: flex;
    gap: var(--space-200);
    justify-content: space-between;
  }

  .heading {
    align-items: center;
    display: flex;
    gap: var(--space-150);
  }

  .heading h2 {
    font-size: var(--font-size-subheading);
    margin: 0;
  }

  .header-actions {
    align-items: center;
    display: flex;
    gap: var(--space-100);
  }

  .sections {
    display: grid;
    gap: var(--space-300);
    overflow-y: auto;
  }

  .group {
    display: grid;
    gap: var(--space-150);
  }

  .group-title {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-bold);
    letter-spacing: 0.04em;
    margin: 0;
    text-transform: uppercase;
  }

  .space-label {
    color: var(--surface-on-container);
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    margin: 0;
  }

  .grid {
    display: grid;
    gap: var(--space-150);
    grid-template-columns: repeat(auto-fill, minmax(7.25rem, 1fr));
  }

  .empty,
  .status {
    align-items: center;
    color: var(--surface-var-on-container);
    display: flex;
    flex-direction: column;
    font-size: var(--font-size-small);
    gap: var(--space-150);
    justify-content: center;
    padding: var(--space-300);
    text-align: center;
  }

  .empty p {
    margin: 0;
  }

  .volume-footer {
    align-items: center;
    border-top: var(--border-width) solid var(--surface-container-line);
    display: flex;
    gap: var(--space-150);
    padding-top: var(--space-200);
  }

  .volume-slider {
    flex: 1;
    min-width: 0;
  }

  .volume-reading {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    min-width: 2.5rem;
    text-align: end;
  }
</style>

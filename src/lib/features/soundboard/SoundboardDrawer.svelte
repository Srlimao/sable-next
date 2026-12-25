<script lang="ts">
  import GearSixIcon from 'phosphor-svelte/lib/GearSixIcon';
  import MegaphoneSimpleIcon from 'phosphor-svelte/lib/MegaphoneSimpleIcon';
  import SpeakerHighIcon from 'phosphor-svelte/lib/SpeakerHighIcon';
  import SpeakerSlashIcon from 'phosphor-svelte/lib/SpeakerSlashIcon';
  import StopIcon from 'phosphor-svelte/lib/StopIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';

  import { i18n } from '#lib/i18n.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import ResponsiveDialog from '#lib/ui/primitives/ResponsiveDialog.svelte';
  import Slider from '#lib/ui/primitives/Slider.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';

  import SoundboardManageView from './SoundboardManageView.svelte';
  import SoundboardTile from './SoundboardTile.svelte';
  import type { SoundboardSession } from './soundboard-session.svelte.js';
  import type { SoundboardSound } from './types.js';

  interface Props {
    soundboard: SoundboardSession;
  }

  let { soundboard }: Props = $props();
  const roomList = useRoomList();

  let search = $state('');
  let managing = $state(false);
  let lastNonZeroVolume = 1;

  $effect(() => {
    if (soundboard.drawerOpen) {
      void soundboard.loadAllJoinedSpaces();
    } else {
      managing = false;
      search = '';
    }
  });

  let needle = $derived(search.trim().toLowerCase());
  let manageSpaceId = $derived(soundboard.primaryManageSpaceId);
  let activeSoundIds = $derived(new Set(soundboard.activePlaybacks.map((item) => item.soundId)));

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
      rawCount: soundboard.soundsForSpace(spaceId).length,
      sounds: filterSounds(soundboard.soundsForSpace(spaceId)),
      loading: soundboard.loadingSpaces.has(spaceId),
    }))
  );

  let otherGroups = $derived(
    soundboard.otherSpaceIds
      .map((spaceId) => ({
        spaceId,
        label: roomList.labelFor(spaceId),
        rawCount: soundboard.soundsForSpace(spaceId).length,
        sounds: filterSounds(soundboard.soundsForSpace(spaceId)),
        loading: soundboard.loadingSpaces.has(spaceId),
      }))
      .filter((group) => group.sounds.length > 0)
  );

  let totalSounds = $derived(
    currentGroups.reduce((sum, group) => sum + group.rawCount, 0) +
      otherGroups.reduce((sum, group) => sum + group.rawCount, 0)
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
        {#if !managing && soundboard.activePlaybacks.length > 0}
          <Button variant="ghost" size="small" onclick={() => soundboard.stopAll()}>
            <StopIcon weight="fill" />
            {i18n.t('soundboard.stopAll')}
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

    {#if managing && manageSpaceId}
      <SoundboardManageView spaceId={manageSpaceId} {soundboard} onBack={() => (managing = false)} />
    {:else}
      {#if totalSounds > 6}
        <TextInput
          bind:value={search}
          placeholder={i18n.t('soundboard.searchPlaceholder')}
          aria-label={i18n.t('soundboard.searchPlaceholder')}
        />
      {/if}

      <div class="sections">
        {#if currentGroups.length > 0}
          <section class="group">
            {#if otherGroups.length > 0}
              <h3 class="group-title">{i18n.t('soundboard.thisServer')}</h3>
            {/if}
            {#each currentGroups as group (group.spaceId)}
              {#if currentGroups.length > 1}
                <p class="space-label">{group.label}</p>
              {/if}
              {#if group.loading && group.sounds.length === 0}
                <div class="status"><Spinner small /></div>
              {:else if group.sounds.length === 0}
                <div class="empty">
                  <p>{i18n.t('soundboard.emptyServer')}</p>
                  {#if manageSpaceId}
                    <Button variant="secondary" size="small" onclick={() => (managing = true)}>
                      <GearSixIcon weight="bold" />
                      {i18n.t('soundboard.manageSounds')}
                    </Button>
                  {/if}
                </div>
              {:else}
                <div class="list">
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
              <div class="list">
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

      <footer class="drawer-footer">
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
        {#if manageSpaceId}
          <IconButton
            variant="ghost"
            size="small"
            label={i18n.t('soundboard.manageSounds')}
            onclick={() => (managing = true)}
          >
            <GearSixIcon weight="bold" />
          </IconButton>
        {/if}
      </footer>
    {/if}
  </div>
</ResponsiveDialog>

<style>
  .drawer {
    display: grid;
    gap: var(--space-200);
    inline-size: min(26rem, calc(100vw - 2rem));
    max-block-size: min(36rem, calc(100vh - 4rem));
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
    gap: var(--space-250);
    overflow-y: auto;
  }

  .group {
    display: grid;
    gap: var(--space-100);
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

  .list {
    display: grid;
    gap: var(--space-100);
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

  .drawer-footer {
    align-items: center;
    border-top: var(--border-width) solid var(--surface-container-line);
    display: flex;
    gap: var(--space-100);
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

<script lang="ts">
  import LockSimpleIcon from 'phosphor-svelte/lib/LockSimpleIcon';
  import LockSimpleOpenIcon from 'phosphor-svelte/lib/LockSimpleOpenIcon';
  import MusicNotesSimpleIcon from 'phosphor-svelte/lib/MusicNotesSimpleIcon';
  import StopIcon from 'phosphor-svelte/lib/StopIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';

  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import ResponsiveDialog from '#lib/ui/primitives/ResponsiveDialog.svelte';

  import MusicNowPlaying from './MusicNowPlaying.svelte';
  import MusicQueueList from './MusicQueueList.svelte';
  import MusicSearchPanel from './MusicSearchPanel.svelte';
  import type { MusicSession } from './music-session.svelte.js';

  interface Props {
    music: MusicSession;
    roomName?: string;
    memberName?: (userId: string) => string;
  }

  let { music, roomName = '', memberName = (id) => id }: Props = $props();
</script>

<ResponsiveDialog
  bind:open={music.drawerOpen}
  label={i18n.t('music.title')}
  closeLabel={i18n.t('common.dismiss')}
  expandable
>
  <div class="drawer">
    <header class="drawer-header">
      <div class="heading">
        <MusicNotesSimpleIcon weight="bold" />
        <div>
          <h2>{i18n.t('music.title')}</h2>
          {#if roomName}
            <p class="room-name">{roomName}</p>
          {/if}
        </div>
      </div>

      <div class="header-actions">
        {#if music.canToggleLock}
          <IconButton
            variant={music.state.locked ? 'primary' : 'ghost'}
            size="small"
            label={i18n.t(music.state.locked ? 'music.unlock' : 'music.lock')}
            onclick={() => void music.setLocked(!music.state.locked)}
          >
            {#if music.state.locked}
              <LockSimpleIcon weight="bold" />
            {:else}
              <LockSimpleOpenIcon weight="bold" />
            {/if}
          </IconButton>
        {/if}

        {#if music.botPresent && music.canControl}
          <Button variant="ghost" size="small" onclick={() => void music.stop()}>
            <StopIcon weight="fill" />
            {i18n.t('music.stop')}
          </Button>
        {/if}

        <IconButton
          variant="ghost"
          size="small"
          label={i18n.t('common.dismiss')}
          onclick={() => (music.drawerOpen = false)}
        >
          <XIcon weight="bold" />
        </IconButton>
      </div>
    </header>

    <MusicNowPlaying {music} {memberName} />

    <MusicSearchPanel {music} />

    <MusicQueueList
      queue={music.state.queue}
      canControl={music.canControl}
      {memberName}
      onPlayItem={(id) => void music.playItem(id)}
      onMoveItem={(id, idx) => void music.moveItem(id, idx)}
      onRemoveItem={(id) => void music.removeItem(id)}
      onClearQueue={() => void music.clearQueue()}
    />
  </div>
</ResponsiveDialog>

<style>
  .drawer {
    display: grid;
    gap: var(--space-300);
    inline-size: min(34rem, calc(100vw - 2rem));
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
    font-size: var(--font-size-medium);
    margin: 0;
  }

  .room-name {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-xs);
    margin: 0;
  }

  .header-actions {
    align-items: center;
    display: flex;
    gap: var(--space-100);
  }
</style>

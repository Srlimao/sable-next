<script lang="ts">
  import ListBulletsIcon from 'phosphor-svelte/lib/ListBulletsIcon';
  import MusicNotesSimpleIcon from 'phosphor-svelte/lib/MusicNotesSimpleIcon';
  import PauseIcon from 'phosphor-svelte/lib/PauseIcon';
  import PlayIcon from 'phosphor-svelte/lib/PlayIcon';
  import SkipForwardIcon from 'phosphor-svelte/lib/SkipForwardIcon';
  import StopIcon from 'phosphor-svelte/lib/StopIcon';

  import { i18n } from '#lib/i18n.js';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';

  import MusicVolumeControl from './MusicVolumeControl.svelte';
  import type { MusicSession } from './music-session.svelte.js';

  interface Props {
    music: MusicSession;
    collapsed?: boolean;
  }

  let { music, collapsed = false }: Props = $props();

  let track = $derived(music.state.current);
  let loading = $derived(music.loading);
  let pending = $derived(music.pendingEnqueue);
  let paused = $derived(music.state.status === 'paused');
  let showSpinner = $derived(loading || (!track && pending));
  let collapsedLabel = $derived(
    loading
      ? i18n.t('music.loadingTrack')
      : track
        ? track.title
        : pending
          ? i18n.t('music.startingTrack')
          : i18n.t('music.openDrawer')
  );
  let progressPct = $derived.by(() => {
    const dur = track?.durationMs;
    if (!dur || dur <= 0) return 0;
    return Math.min(100, Math.max(0, (music.positionMs / dur) * 100));
  });
</script>

<section
  class={['music-bar', { collapsed }]}
  aria-label={i18n.t(track ? 'music.nowPlaying' : 'music.title')}
>
  {#if track || pending}
    <div class="progress-track" aria-hidden="true">
      <div
        class={['progress-fill', { loading: loading || (!track && pending) }]}
        style:inline-size={loading || (!track && pending) ? '40%' : `${progressPct}%`}
      ></div>
    </div>
  {/if}

  {#if collapsed}
    <Tooltip label={collapsedLabel}>
      {#snippet trigger({ props })}
        <IconButton
          {...props}
          variant="ghost"
          size="small"
          label={i18n.t('music.openDrawer')}
          onclick={() => (music.drawerOpen = true)}
        >
          {#if showSpinner}
            <Spinner small />
          {:else}
            <MusicNotesSimpleIcon weight="bold" />
          {/if}
        </IconButton>
      {/snippet}
    </Tooltip>
  {:else if track}
    <button
      class="track-btn"
      type="button"
      aria-label={i18n.t('music.openDrawer')}
      onclick={() => (music.drawerOpen = true)}
    >
      <img class="thumb" src={track.thumbnailUrl} alt="" />
      <span class="meta">
        <span class="title">{track.title}</span>
        {#if loading}
          <span class="loading-row">
            <Spinner small />
            <span>{i18n.t('music.loadingTrack')}</span>
          </span>
        {:else if track.author}
          <span class="author">{track.author}</span>
        {/if}
      </span>
    </button>

    <div class="actions">
      {#if loading}
        <IconButton variant="ghost" size="small" disabled label={i18n.t('music.loadingTrack')}>
          <Spinner small />
        </IconButton>
      {:else}
        <IconButton
          variant="ghost"
          size="small"
          disabled={!music.canControl || music.isTransportPending(paused ? 'play' : 'pause')}
          label={i18n.t(paused ? 'music.resume' : 'music.pause')}
          onclick={() => void (paused ? music.play() : music.pause())}
        >
          {#if paused}
            <PlayIcon weight="fill" />
          {:else}
            <PauseIcon weight="fill" />
          {/if}
        </IconButton>
      {/if}

      <IconButton
        variant="ghost"
        size="small"
        disabled={!music.canControl || music.isTransportPending('skip')}
        label={i18n.t('music.skip')}
        onclick={() => void music.skip()}
      >
        <SkipForwardIcon weight="fill" />
      </IconButton>

      <MusicVolumeControl {music} />

      {#if music.canControl}
        <IconButton
          variant="ghost"
          size="small"
          label={i18n.t('music.stop')}
          onclick={() => void music.stop()}
        >
          <StopIcon weight="fill" />
        </IconButton>
      {/if}

      <IconButton
        variant="ghost"
        size="small"
        label={i18n.t('music.openDrawer')}
        onclick={() => (music.drawerOpen = !music.drawerOpen)}
      >
        <ListBulletsIcon weight="bold" />
      </IconButton>
    </div>
  {:else}
    <button
      class="idle-bar"
      type="button"
      aria-label={i18n.t('music.openDrawer')}
      onclick={() => (music.drawerOpen = !music.drawerOpen)}
    >
      {#if pending}
        <Spinner small />
        <span class="idle-title">{i18n.t('music.startingTrack')}</span>
        {#if music.pendingEnqueueLabel}
          <span class="idle-prompt">{music.pendingEnqueueLabel}</span>
        {/if}
      {:else}
        <MusicNotesSimpleIcon weight="bold" />
        <span class="idle-title">{i18n.t('music.title')}</span>
        <span class="idle-prompt">{i18n.t('music.idlePrompt')}</span>
      {/if}
    </button>
  {/if}
</section>

<style>
  .music-bar {
    background: var(--surface-container);
    border-block-start: var(--border-width) solid var(--surface-container-line);
    border-inline-end: var(--border-width) solid var(--surface-container-line);
    box-sizing: border-box;
    color: var(--surface-on-container);
    display: grid;
    gap: var(--space-050);
    padding: var(--space-100);
    position: relative;
  }

  .music-bar.collapsed {
    background: var(--bg-container);
    border-block-start-color: var(--bg-container-line);
    border-inline-end-color: var(--bg-container-line);
    justify-items: center;
  }

  .progress-track {
    background: var(--surface-container-line);
    block-size: 2px;
    inline-size: 100%;
    inset-block-start: 0;
    inset-inline-start: 0;
    overflow: hidden;
    position: absolute;
  }

  .progress-fill {
    background: var(--accent-main);
    block-size: 100%;
  }

  @media (prefers-reduced-motion: no-preference) {
    .progress-fill {
      transition: inline-size 0.3s linear;
    }

    .progress-fill.loading {
      animation: music-loading-sweep 1.2s ease-in-out infinite;
    }
  }

  @keyframes music-loading-sweep {
    0% {
      transform: translateX(-100%);
    }

    100% {
      transform: translateX(250%);
    }
  }

  .track-btn,
  .idle-bar {
    align-items: center;
    background: transparent;
    border: 0;
    border-radius: var(--radius);
    color: inherit;
    cursor: pointer;
    display: flex;
    font: inherit;
    gap: var(--space-150);
    min-inline-size: 0;
    padding: var(--space-050);
    text-align: start;
    width: 100%;
  }

  .track-btn:hover,
  .track-btn:focus-visible,
  .idle-bar:hover,
  .idle-bar:focus-visible {
    background: var(--surface-container-hover);
  }

  .thumb { block-size: 2rem; border-radius: var(--radius-small); flex: none; inline-size: 2rem; object-fit: cover; }

  .meta { display: grid; min-inline-size: 0; }

  .title { font-size: var(--font-size-small); font-weight: var(--font-weight-bold); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .loading-row { align-items: center; display: flex; gap: var(--space-050); }

  .loading-row,
  .author,
  .idle-prompt { color: var(--surface-var-on-container); font-size: var(--font-size-xs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .idle-title { flex: none; font-size: var(--font-size-small); font-weight: var(--font-weight-medium); }

  .idle-prompt { margin-inline-start: auto; }

  .actions { align-items: center; display: flex; gap: var(--space-050); justify-content: space-between; }
</style>

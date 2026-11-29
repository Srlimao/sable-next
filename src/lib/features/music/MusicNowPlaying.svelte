<script lang="ts">
  import PauseIcon from 'phosphor-svelte/lib/PauseIcon';
  import PlayIcon from 'phosphor-svelte/lib/PlayIcon';
  import RadioIcon from 'phosphor-svelte/lib/RadioIcon';
  import RepeatIcon from 'phosphor-svelte/lib/RepeatIcon';
  import RepeatOnceIcon from 'phosphor-svelte/lib/RepeatOnceIcon';
  import ShuffleIcon from 'phosphor-svelte/lib/ShuffleIcon';
  import SkipForwardIcon from 'phosphor-svelte/lib/SkipForwardIcon';
  import SpeakerHighIcon from 'phosphor-svelte/lib/SpeakerHighIcon';

  import { MAX_PARTICIPANT_VOLUME } from '#lib/features/call/participant-volumes.svelte.js';
  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Slider from '#lib/ui/primitives/Slider.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';

  import { formatTrackDuration } from './music-protocol.js';
  import type { MusicSession } from './music-session.svelte.js';

  interface Props {
    music: MusicSession;
    memberName: (userId: string) => string;
  }

  let { music, memberName }: Props = $props();

  let track = $derived(music.state.current);
  let loading = $derived(music.loading);
  let paused = $derived(music.state.status === 'paused');
  let durationMs = $derived(track?.durationMs ?? 0);
  let loopLabel = $derived(
    music.state.loopMode === 'track'
      ? i18n.t('music.loopTrack')
      : music.state.loopMode === 'queue'
        ? i18n.t('music.loopQueue')
        : i18n.t('music.loopOff')
  );
</script>

{#if track}
  <div class="now-playing">
    <img class="cover" src={track.thumbnailUrl} alt="" />
    <div class="details">
      <p class="track-title">{track.title}</p>
      {#if loading}
        <p class="loading-status">
          <Spinner small />
          <span>{i18n.t('music.loadingTrack')}</span>
        </p>
      {:else if track.author}
        <p class="track-author">{track.author}</p>
      {/if}
      <p class="track-requester">{i18n.t('music.addedBy', { user: memberName(track.addedBy) })}</p>
    </div>
  </div>

  {#if !track.isLive && durationMs > 0}
    <div class="seek-row">
      <span class="time">{formatTrackDuration(music.positionMs)}</span>
      <Slider
        min={0}
        max={durationMs}
        step={1000}
        disabled={!music.canControl || loading}
        label={i18n.t('music.seek')}
        value={Math.min(music.positionMs, durationMs)}
        oncommit={(ms) => void music.seek(ms)}
      />
      <span class="time">{formatTrackDuration(durationMs)}</span>
    </div>
  {/if}

  <div class="transport">
    <div class="transport-buttons">
      <IconButton
        variant="secondary"
        size="small"
        disabled={!music.canControl}
        label={i18n.t('music.shuffle')}
        onclick={() => void music.shuffle()}
      >
        <ShuffleIcon weight="bold" />
      </IconButton>

      <Button
        variant="primary"
        size="small"
        loading={loading || music.isTransportPending(paused ? 'play' : 'pause')}
        disabled={!music.canControl}
        onclick={() => void (paused ? music.play() : music.pause())}
      >
        {#if loading}
          {i18n.t('music.loading')}
        {:else if paused}
          <PlayIcon weight="fill" />
          {i18n.t('music.resume')}
        {:else}
          <PauseIcon weight="fill" />
          {i18n.t('music.pause')}
        {/if}
      </Button>

      <IconButton
        variant="secondary"
        size="small"
        disabled={!music.canControl || music.isTransportPending('skip')}
        label={i18n.t('music.skip')}
        onclick={() => void music.skip()}
      >
        <SkipForwardIcon weight="fill" />
      </IconButton>

      <IconButton
        variant={music.state.loopMode === 'off' ? 'secondary' : 'primary'}
        size="small"
        disabled={!music.canControl}
        label={loopLabel}
        onclick={() => void music.cycleLoop()}
      >
        {#if music.state.loopMode === 'track'}
          <RepeatOnceIcon weight="bold" />
        {:else}
          <RepeatIcon weight="bold" />
        {/if}
      </IconButton>

      <IconButton
        variant={music.state.autoDj ? 'primary' : 'secondary'}
        size="small"
        disabled={!music.canControl}
        label={i18n.t(music.state.autoDj ? 'music.autoDjOff' : 'music.autoDjOn')}
        onclick={() => void music.toggleAutoDj()}
      >
        <RadioIcon weight="bold" />
      </IconButton>
    </div>

    <div class="local-volume">
      <SpeakerHighIcon weight="bold" />
      <Slider
        min={0}
        max={MAX_PARTICIPANT_VOLUME}
        step={0.01}
        label={i18n.t('music.localVolume')}
        value={music.localVolume}
        oninput={(v) => music.setLocalVolume(v)}
      />
      <span class="reading">{Math.round(music.localVolume * 100)}%</span>
    </div>
  </div>
{:else if music.pendingEnqueue}
  <div class="pending-now" role="status">
    <Spinner />
    <div class="details">
      <p class="track-title">{i18n.t('music.startingTrack')}</p>
      {#if music.pendingEnqueueLabel}
        <p class="track-author">{music.pendingEnqueueLabel}</p>
      {/if}
    </div>
  </div>
{:else}
  <p class="empty-now">{i18n.t('music.nothingPlaying')}</p>
{/if}

<style>
  .now-playing,
  .pending-now {
    align-items: center;
    background: var(--surface-container-high);
    border-radius: var(--radius);
    display: flex;
    gap: var(--space-200);
    padding: var(--space-200);
  }

  .cover {
    block-size: 4rem;
    border-radius: var(--radius);
    flex: none;
    inline-size: 4rem;
    object-fit: cover;
  }

  .details {
    display: grid;
    gap: var(--space-050);
    min-inline-size: 0;
  }

  .track-title {
    font-size: var(--font-size-medium);
    font-weight: var(--font-weight-bold);
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .loading-status {
    align-items: center;
    color: var(--surface-var-on-container);
    display: flex;
    font-size: var(--font-size-small);
    gap: var(--space-050);
    margin: 0;
  }

  .track-author,
  .track-requester,
  .empty-now {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: 0;
  }

  .seek-row,
  .local-volume {
    align-items: center;
    display: flex;
    gap: var(--space-150);
  }

  .seek-row :global(.slider),
  .local-volume :global(.slider) {
    flex: 1;
  }

  .time,
  .reading {
    color: var(--surface-var-on-container);
    flex: none;
    font-size: var(--font-size-xs);
    font-variant-numeric: tabular-nums;
  }

  .transport {
    display: grid;
    gap: var(--space-200);
  }

  .transport-buttons {
    align-items: center;
    display: flex;
    gap: var(--space-100);
    justify-content: center;
  }
</style>

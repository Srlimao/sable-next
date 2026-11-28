<script lang="ts">
  import SpeakerHighIcon from 'phosphor-svelte/lib/SpeakerHighIcon';
  import SpeakerSlashIcon from 'phosphor-svelte/lib/SpeakerSlashIcon';

  import { MAX_PARTICIPANT_VOLUME } from '#lib/features/call/participant-volumes.svelte.js';
  import { i18n } from '#lib/i18n.js';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import ResponsivePopover from '#lib/ui/primitives/ResponsivePopover.svelte';
  import Slider from '#lib/ui/primitives/Slider.svelte';

  import type { MusicSession } from './music-session.svelte.js';

  interface Props {
    music: MusicSession;
  }

  let { music }: Props = $props();

  let volumeOpen = $state(false);
  let volumeAnchor = $state<HTMLElement | null>(null);
</script>

<span bind:this={volumeAnchor}>
  <IconButton
    variant="ghost"
    size="small"
    label={i18n.t('music.localVolume')}
    onclick={() => (volumeOpen = !volumeOpen)}
  >
    {#if music.localVolume === 0}
      <SpeakerSlashIcon weight="bold" />
    {:else}
      <SpeakerHighIcon weight="bold" />
    {/if}
  </IconButton>
</span>

<ResponsivePopover
  bind:open={volumeOpen}
  anchor={volumeAnchor}
  side="right"
  align="center"
  class="music-volume-popover"
  label={i18n.t('music.localVolume')}
  closeLabel={i18n.t('common.dismiss')}
>
  <div class="volume-box">
    <p>{i18n.t('music.localVolume')}</p>
    <div class="volume-row">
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
</ResponsivePopover>

<style>
  :global(.responsive-popover.music-volume-popover) {
    background: var(--surface-container);
    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radius);
    color: var(--surface-on-container);
    inline-size: auto;
  }

  .volume-box {
    display: grid;
    gap: var(--space-150);
    inline-size: min(16rem, calc(100vw - 2rem));
    padding: var(--space-200) var(--space-300);
  }

  .volume-box p {
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    margin: 0;
  }

  .volume-row {
    align-items: center;
    display: flex;
    gap: var(--space-200);
  }

  .reading {
    flex: none;
    font-size: var(--font-size-small);
    font-variant-numeric: tabular-nums;
    inline-size: 2.5rem;
    text-align: end;
  }
</style>

<script lang="ts">
  import HeadphonesIcon from 'phosphor-svelte/lib/HeadphonesIcon';
  import MegaphoneSimpleIcon from 'phosphor-svelte/lib/MegaphoneSimpleIcon';

  import { i18n } from '#lib/i18n.js';
  import { formatSoundDuration, type SoundboardSound } from './types.js';

  interface Props {
    sound: SoundboardSound;
    playing?: boolean;
    disabled?: boolean;
    onPlay: (sound: SoundboardSound) => void;
    onPreview: (sound: SoundboardSound) => void;
  }

  let { sound, playing = false, disabled = false, onPlay, onPreview }: Props = $props();
  let durationLabel = $derived(formatSoundDuration(sound.trimEndMs - sound.trimStartMs));
</script>

<div class={['sound-row', { playing }]}>
  <button
    class="play-btn"
    type="button"
    {disabled}
    title={sound.name}
    onclick={() => onPlay(sound)}
  >
    <span class="emoji" aria-hidden="true">
      {#if sound.emoji}
        {sound.emoji}
      {:else}
        <MegaphoneSimpleIcon weight="fill" />
      {/if}
    </span>
    <span class="name">{sound.name}</span>
    <span class="duration">{durationLabel}</span>
  </button>
  <button
    class="preview-btn"
    type="button"
    aria-label={i18n.t('soundboard.previewSound', { name: sound.name })}
    title={i18n.t('soundboard.preview')}
    onclick={(event) => {
      event.stopPropagation();
      onPreview(sound);
    }}
  >
    <HeadphonesIcon aria-hidden="true" weight="bold" />
  </button>
</div>

<style>
  .sound-row {
    align-items: center;
    background: var(--surface-var-container);
    border: var(--border-width) solid transparent;
    border-radius: var(--radii-300);
    color: var(--surface-on-container);
    display: flex;
    gap: var(--space-050);
    min-width: 0;
    padding-inline-end: var(--space-100);
    transition:
      background var(--motion-fast) var(--motion-easing-standard),
      border-color var(--motion-fast) var(--motion-easing-standard);
  }

  .sound-row:hover {
    background: var(--surface-container-hover);
    border-color: var(--primary-main-line);
  }

  .sound-row.playing {
    border-color: var(--primary-main);
  }

  @media (prefers-reduced-motion: no-preference) {
    .sound-row.playing {
      animation: sound-pulse 0.8s var(--motion-easing-standard) infinite alternate;
    }
  }

  .play-btn {
    align-items: center;
    background: transparent;
    border: 0;
    color: inherit;
    cursor: pointer;
    display: flex;
    flex: 1;
    font: inherit;
    gap: var(--space-150);
    min-height: 2.5rem;
    min-width: 0;
    padding: var(--space-100) var(--space-150);
    text-align: start;
  }

  .play-btn:focus-visible {
    outline: 2px solid var(--primary-main);
    outline-offset: -2px;
  }

  .emoji {
    align-items: center;
    display: inline-flex;
    flex: none;
    font-size: var(--font-size-heading);
    justify-content: center;
    line-height: 1;
    min-height: 1.5rem;
    min-width: 1.5rem;
  }

  .emoji :global(svg) {
    color: var(--primary-main);
    height: 1.125rem;
    width: 1.125rem;
  }

  .name {
    flex: 1;
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .duration {
    color: var(--surface-var-on-container);
    flex: none;
    font-size: var(--font-size-small);
    font-variant-numeric: tabular-nums;
  }

  .preview-btn {
    align-items: center;
    background: transparent;
    border: 0;
    border-radius: var(--radii-pill);
    color: var(--surface-var-on-container);
    cursor: pointer;
    display: inline-flex;
    flex: none;
    height: 1.75rem;
    justify-content: center;
    opacity: 0.45;
    padding: 0;
    transition:
      background var(--motion-fast) var(--motion-easing-standard),
      color var(--motion-fast) var(--motion-easing-standard),
      opacity var(--motion-fast) var(--motion-easing-standard);
    width: 1.75rem;
  }

  .preview-btn :global(svg) {
    height: 0.95rem;
    width: 0.95rem;
  }

  .preview-btn:hover,
  .preview-btn:focus-visible {
    background: var(--primary-main);
    color: var(--primary-on-main);
    opacity: 1;
  }

  .sound-row:hover .preview-btn,
  .sound-row:focus-within .preview-btn {
    opacity: 1;
  }

  @keyframes sound-pulse {
    from {
      box-shadow: inset 0 0 0 0 var(--primary-main);
    }

    to {
      box-shadow: inset 0 0 0 2px var(--primary-main);
    }
  }
</style>

<script lang="ts">
  import HeadphonesIcon from 'phosphor-svelte/lib/HeadphonesIcon';
  import MegaphoneSimpleIcon from 'phosphor-svelte/lib/MegaphoneSimpleIcon';

  import { i18n } from '#lib/i18n.js';
  import type { SoundboardSound } from './types';

  interface Props {
    sound: SoundboardSound;
    playing?: boolean;
    disabled?: boolean;
    onPlay: (sound: SoundboardSound) => void;
    onPreview: (sound: SoundboardSound) => void;
  }

  let { sound, playing = false, disabled = false, onPlay, onPreview }: Props = $props();
</script>

<div class={['sound-tile', { playing }]}>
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
  .sound-tile {
    align-items: stretch;
    background: var(--surface-var-container);
    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radii-300);
    color: var(--surface-on-container);
    display: flex;
    min-width: 0;
    overflow: hidden;
    position: relative;
    transition:
      background var(--motion-fast) var(--motion-easing-standard),
      border-color var(--motion-fast) var(--motion-easing-standard);
  }

  .sound-tile:hover {
    background: var(--surface-container-hover);
    border-color: var(--primary-main-line);
  }

  .sound-tile.playing {
    border-color: var(--primary-main);
  }

  @media (prefers-reduced-motion: no-preference) {
    .sound-tile.playing {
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
    flex-direction: column;
    font: inherit;
    gap: var(--space-050);
    justify-content: center;
    min-height: 4.25rem;
    min-width: 0;
    padding: var(--space-150) var(--space-200);
    text-align: center;
  }

  .play-btn:focus-visible {
    outline: 2px solid var(--primary-main);
    outline-offset: -2px;
  }

  .emoji {
    align-items: center;
    display: inline-flex;
    font-size: var(--font-size-heading);
    justify-content: center;
    line-height: 1;
    min-height: 1.5rem;
  }

  .emoji :global(svg) {
    color: var(--primary-main);
    height: 1.25rem;
    width: 1.25rem;
  }

  .name {
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    max-inline-size: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .preview-btn {
    align-items: center;
    background: color-mix(in srgb, var(--bg-container) 88%, transparent);
    border: 0;
    border-radius: var(--radii-pill);
    color: var(--surface-var-on-container);
    cursor: pointer;
    display: inline-flex;
    height: 1.5rem;
    inset-block-start: 0.25rem;
    inset-inline-end: 0.25rem;
    justify-content: center;
    opacity: 0;
    padding: 0;
    position: absolute;
    transition: opacity var(--motion-fast) var(--motion-easing-standard);
    width: 1.5rem;
  }

  .preview-btn :global(svg) {
    height: 0.875rem;
    width: 0.875rem;
  }

  .preview-btn:hover,
  .preview-btn:focus-visible {
    background: var(--primary-main);
    color: var(--primary-on-main);
  }

  .sound-tile:hover .preview-btn,
  .sound-tile:focus-within .preview-btn {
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

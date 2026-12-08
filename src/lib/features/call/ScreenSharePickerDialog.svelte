<script lang="ts">
  import { Dialog, RadioGroup } from 'bits-ui';
  import AppWindowIcon from 'phosphor-svelte/lib/AppWindowIcon';
  import MonitorIcon from 'phosphor-svelte/lib/MonitorIcon';
  import { untrack } from 'svelte';

  import { i18n } from '#lib/i18n.js';
  import type { ScreenShareCandidate } from '#lib/platform/electron.js';
  import {
    lastScreenAudioEnabled,
    screenAudioSupported,
    screenAudioSystemSupported,
  } from '#lib/platform/screen-audio.js';
  import type { ScreenAudioChoice } from '#lib/platform/screen-audio-stream.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import DialogActions from '#lib/ui/primitives/DialogActions.svelte';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';
  import '#lib/ui/primitives/dialog-body.css';
  import { buildScreenAudioChoice, screenPickerAudioMeta } from './screen-picker-audio';

  interface Props {
    sources: readonly ScreenShareCandidate[];
    onShare: (selection: { id: string; audio: ScreenAudioChoice }) => void;
    onCancel: () => void;
  }

  let { sources, onShare, onCancel }: Props = $props();

  let choice = $state(untrack(() => sources[0]?.id ?? ''));
  let shareAudio = $state(untrack(() => lastScreenAudioEnabled()));

  const nativeAudio = screenAudioSupported();
  const systemAudio = screenAudioSystemSupported();

  const selected = $derived(sources.find((source) => source.id === choice) ?? sources[0]);
  const audioMeta = $derived(
    screenPickerAudioMeta(selected, shareAudio, nativeAudio, systemAudio)
  );

  const groups = $derived(
    [
      {
        name: i18n.t('call.screenPickerScreens'),
        sources: sources.filter((source) => source.id.startsWith('screen:')),
      },
      {
        name: i18n.t('call.screenPickerWindows'),
        sources: sources.filter((source) => !source.id.startsWith('screen:')),
      },
    ].filter((group) => group.sources.length > 0)
  );

  function share(targetId = choice): void {
    const target = sources.find((source) => source.id === targetId);
    if (!target) return;
    onShare({ id: target.id, audio: buildScreenAudioChoice(target, shareAudio, systemAudio) });
  }
</script>

<DialogFrame
  open
  onOpenChange={(next) => {
    if (!next) onCancel();
  }}
  variant="verification"
  label={i18n.t('call.screenSourcePicker')}
  onConfirm={() => share()}
>
  <div class="dialog-body screen-picker">
    <Dialog.Title>
      {#snippet child({ props })}
        <h2 {...props}>{i18n.t('call.screenSourcePicker')}</h2>
      {/snippet}
    </Dialog.Title>

    <RadioGroup.Root
      class="screen-picker-groups"
      value={choice}
      aria-label={i18n.t('call.screenSourcePicker')}
      onValueChange={(next) => {
        choice = next;
      }}
    >
      {#each groups as group (group.name)}
        <section>
          <h3>{group.name}</h3>
          <div class="screen-picker-grid">
            {#each group.sources as source (source.id)}
              <RadioGroup.Item
                value={source.id}
                class="screen-picker-source"
                data-selected={source.id === choice ? 'true' : undefined}
                ondblclick={() => {
                  choice = source.id;
                  share(source.id);
                }}
              >
                <div class="preview-frame">
                  {#if source.thumbnail}
                    <img class="preview" src={source.thumbnail} alt="" />
                    {#if source.appIcon && source.id.startsWith('window:')}
                      <img class="badge-icon" src={source.appIcon} alt="" />
                    {/if}
                  {:else}
                    <div class="preview-placeholder" aria-hidden="true">
                      {#if source.appIcon}
                        <img class="app-icon" src={source.appIcon} alt="" />
                      {:else if source.id.startsWith('screen:')}
                        <MonitorIcon size={28} />
                      {:else}
                        <AppWindowIcon size={28} />
                      {/if}
                    </div>
                  {/if}
                </div>
                <span class="source-title">{source.name}</span>
              </RadioGroup.Item>
            {/each}
          </div>
        </section>
      {/each}
    </RadioGroup.Root>

    <label class={['audio-toggle', { disabled: audioMeta.disabled }]}>
      <input type="checkbox" bind:checked={shareAudio} disabled={audioMeta.disabled} />
      <span class="audio-text">
        <span class="audio-title">{audioMeta.label}</span>
        <span class="audio-hint">{audioMeta.hint}</span>
      </span>
    </label>

    <DialogActions>
      <Button type="button" variant="ghost" onclick={onCancel}>
        {i18n.t('common.cancel')}
      </Button>
      <Button type="submit" disabled={!choice}>{i18n.t('common.share')}</Button>
    </DialogActions>
  </div>
</DialogFrame>

<style>
  .screen-picker {
    gap: var(--space-300);
    max-width: 100%;
    width: min(44rem, calc(100vw - 2rem));
  }

  h2 {
    font-size: var(--font-size-heading);
    margin: 0;
  }

  h3 {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: 0 0 var(--space-200);
  }

  :global(.screen-picker-groups) {
    display: grid;
    gap: var(--space-300);
    max-height: 28rem;
    overflow-y: auto;
  }

  .screen-picker-grid {
    display: grid;
    gap: var(--space-200);
    grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
  }

  :global(.screen-picker-source) {
    background: var(--surface-container);
    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radius-inner);
    color: var(--surface-on-container);
    cursor: pointer;
    display: grid;
    gap: var(--space-100);
    padding: var(--space-200);
    text-align: start;
  }

  :global(.screen-picker-source:hover) {
    background: var(--surface-container-hover);
  }

  :global(.screen-picker-source:focus-visible) {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: var(--focus-ring-offset);
  }

  :global(.screen-picker-source[data-selected='true']) {
    border-color: var(--primary-main);
  }

  .preview-frame {
    aspect-ratio: 16 / 9;
    background: var(--surface-container-active);
    border-radius: var(--radius-inner);
    overflow: hidden;
    position: relative;
    width: 100%;
  }

  .preview {
    height: 100%;
    object-fit: contain;
    width: 100%;
  }

  .badge-icon {
    bottom: var(--space-100);
    height: 1.25rem;
    inset-inline-end: var(--space-100);
    position: absolute;
    width: 1.25rem;
  }

  .preview-placeholder {
    align-items: center;
    color: var(--surface-var-on-container);
    display: flex;
    height: 100%;
    justify-content: center;
    width: 100%;
  }

  .app-icon {
    height: 2rem;
    object-fit: contain;
    width: 2rem;
  }

  .source-title {
    font-size: var(--font-size-small);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .audio-toggle {
    align-items: center;
    background: var(--surface-container);
    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radius-inner);
    cursor: pointer;
    display: flex;
    gap: var(--space-200);
    padding: var(--space-200) var(--space-300);
  }

  .audio-toggle.disabled {
    cursor: default;
    opacity: 0.7;
  }

  .audio-toggle input {
    accent-color: var(--primary-main);
    flex: none;
    margin: 0;
  }

  .audio-text {
    display: flex;
    flex-direction: column;
    gap: var(--space-100);
  }

  .audio-title {
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-600);
  }

  .audio-hint {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    line-height: var(--line-height-small);
  }
</style>

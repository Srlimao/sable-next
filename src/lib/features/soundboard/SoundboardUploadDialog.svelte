<script lang="ts">
  import PlayIcon from 'phosphor-svelte/lib/PlayIcon';
  import SmileyIcon from 'phosphor-svelte/lib/SmileyIcon';
  import StopIcon from 'phosphor-svelte/lib/StopIcon';
  import UploadSimpleIcon from 'phosphor-svelte/lib/UploadSimpleIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';

  import ReactionPicker from '#lib/features/room/messages/ReactionPicker.svelte';
  import { i18n } from '#lib/i18n.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import ResponsiveDialog from '#lib/ui/primitives/ResponsiveDialog.svelte';
  import Slider from '#lib/ui/primitives/Slider.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';

  import { decodeAudioFile, SoundClipError } from './audio-clip';
  import type { SoundPlaybackHandle } from './soundboard-player';
  import type { SoundboardSession } from './soundboard-session.svelte.js';
  import {
    DEFAULT_VOLUME,
    formatSoundDuration,
    MAX_SOUND_DURATION_MS,
    MAX_SOUND_NAME_LENGTH,
    MAX_VOLUME,
    MIN_VOLUME,
    suggestedSoundName,
    type SoundboardSound,
  } from './types';

  interface Props {
    open: boolean;
    spaceId: string;
    soundboard: SoundboardSession;
    editing?: SoundboardSound | null;
    onOpenChange: (open: boolean) => void;
    onSaved?: () => void;
  }

  let { open, spaceId, soundboard, editing = null, onOpenChange, onSaved }: Props = $props();

  let fileInput = $state<HTMLInputElement | null>(null);
  let pickedFile = $state<File | null>(null);
  let decodedBuffer = $state.raw<AudioBuffer | null>(null);
  let peaks = $state.raw<number[]>([]);
  let durationMs = $state(0);
  let trimStartMs = $state(0);
  let trimEndMs = $state(0);
  let name = $state('');
  let emoji = $state<string | null>(null);
  let volume = $state(DEFAULT_VOLUME);
  let emojiPickerOpen = $state(false);
  let decoding = $state(false);
  let saving = $state(false);
  let errorKey = $state<string | null>(null);
  let previewHandle = $state<SoundPlaybackHandle | null>(null);

  let isEdit = $derived(editing !== null);
  let windowDurationMs = $derived(Math.max(0, trimEndMs - trimStartMs));
  let canSave = $derived(
    !saving &&
      !decoding &&
      name.trim().length > 0 &&
      (isEdit || (pickedFile !== null && decodedBuffer !== null))
  );

  $effect(() => {
    if (!open) {
      stopPreview();
      return;
    }
    errorKey = null;
    pickedFile = null;
    decodedBuffer = null;
    peaks = [];
    if (editing) {
      name = editing.name;
      emoji = editing.emoji;
      volume = editing.volume;
      durationMs = editing.durationMs;
      trimStartMs = editing.trimStartMs;
      trimEndMs = editing.trimEndMs;
    } else {
      name = '';
      emoji = null;
      volume = DEFAULT_VOLUME;
      durationMs = 0;
      trimStartMs = 0;
      trimEndMs = 0;
    }
  });

  function stopPreview(): void {
    previewHandle?.stop();
    previewHandle = null;
  }

  async function handleFile(file: File | undefined): Promise<void> {
    if (!file) return;
    stopPreview();
    errorKey = null;
    decoding = true;
    try {
      const clip = await decodeAudioFile(file);
      pickedFile = file;
      decodedBuffer = clip.buffer;
      peaks = clip.peaks;
      durationMs = clip.durationMs;
      trimStartMs = 0;
      trimEndMs = Math.min(clip.durationMs, MAX_SOUND_DURATION_MS);
      if (name.trim() === '') name = suggestedSoundName(file.name);
    } catch (error) {
      pickedFile = null;
      decodedBuffer = null;
      peaks = [];
      errorKey =
        error instanceof SoundClipError && error.code === 'too_large'
          ? 'soundboard.errorTooLarge'
          : 'soundboard.errorDecode';
    } finally {
      decoding = false;
    }
  }

  function updateTrimStart(next: number): void {
    const maxStart = Math.max(0, durationMs - 100);
    trimStartMs = Math.max(0, Math.min(next, maxStart));
    if (trimEndMs <= trimStartMs + 100) {
      trimEndMs = Math.min(durationMs, trimStartMs + 100);
    }
    if (trimEndMs - trimStartMs > MAX_SOUND_DURATION_MS) {
      trimEndMs = Math.min(durationMs, trimStartMs + MAX_SOUND_DURATION_MS);
    }
  }

  function updateTrimEnd(next: number): void {
    const minEnd = Math.min(durationMs, trimStartMs + 100);
    trimEndMs = Math.max(minEnd, Math.min(next, durationMs));
    if (trimEndMs - trimStartMs > MAX_SOUND_DURATION_MS) {
      trimStartMs = Math.max(0, trimEndMs - MAX_SOUND_DURATION_MS);
    }
  }

  async function togglePreview(): Promise<void> {
    if (previewHandle) {
      stopPreview();
      return;
    }
    if (decodedBuffer) {
      previewHandle = soundboard.previewBuffer(decodedBuffer, trimStartMs, trimEndMs, volume);
      return;
    }
    if (editing) {
      await soundboard.previewSound({ ...editing, volume, trimStartMs, trimEndMs });
    }
  }

  async function submit(): Promise<void> {
    if (!canSave) return;
    stopPreview();
    saving = true;
    errorKey = null;
    try {
      if (editing) {
        await soundboard.updateSound(spaceId, editing, {
          name: name.trim(),
          emoji,
          volume,
          trimStartMs,
          trimEndMs,
        });
      } else if (pickedFile && decodedBuffer) {
        await soundboard.addSound(spaceId, {
          file: pickedFile,
          buffer: decodedBuffer,
          name: name.trim(),
          emoji,
          volume,
          trimStartMs,
          trimEndMs,
        });
      }
      onSaved?.();
      onOpenChange(false);
    } catch (error) {
      console.warn('[sable soundboard] save failed', error);
      errorKey = 'soundboard.errorSave';
    } finally {
      saving = false;
    }
  }
</script>

<ResponsiveDialog
  bind:open={() => open, onOpenChange}
  label={i18n.t(isEdit ? 'soundboard.editSound' : 'soundboard.addSound')}
  closeLabel={i18n.t('common.dismiss')}
>
  <form
    class="dialog-body"
    onsubmit={(event) => {
      event.preventDefault();
      void submit();
    }}
  >
    <header class="dialog-header">
      <h2>{i18n.t(isEdit ? 'soundboard.editSound' : 'soundboard.addSound')}</h2>
      <IconButton
        variant="ghost"
        size="small"
        label={i18n.t('common.dismiss')}
        onclick={() => onOpenChange(false)}
      >
        <XIcon weight="bold" />
      </IconButton>
    </header>

    {#if errorKey}
      <Alert variant="critical" role="alert">{i18n.t(errorKey)}</Alert>
    {/if}

    {#if !isEdit}
      <input
        bind:this={fileInput}
        class="hidden-input"
        type="file"
        accept="audio/*"
        onchange={(event) => {
          void handleFile(event.currentTarget.files?.[0]);
          event.currentTarget.value = '';
        }}
      />
      <Button variant="secondary" disabled={decoding || saving} onclick={() => fileInput?.click()}>
        {#if decoding}
          <Spinner small />
        {:else}
          <UploadSimpleIcon weight="bold" />
        {/if}
        {pickedFile ? pickedFile.name : i18n.t('soundboard.pickFile')}
      </Button>
    {/if}

    {#if peaks.length > 0 && durationMs > 0}
      <div class="trim-box">
        <div class="waveform" aria-hidden="true">
          {#each peaks as peak, index (index)}
            {@const posMs = (index / peaks.length) * durationMs}
            {@const inside = posMs >= trimStartMs && posMs <= trimEndMs}
            <span class={['bar', { inside }]} style:block-size={`${Math.round(peak * 100)}%`}></span>
          {/each}
        </div>
        <div class="trim-row">
          <span class="meta">
            {i18n.t('soundboard.trimRange', {
              start: formatSoundDuration(trimStartMs),
              end: formatSoundDuration(trimEndMs),
              duration: formatSoundDuration(windowDurationMs),
            })}
          </span>
          <IconButton
            variant="ghost"
            size="small"
            label={i18n.t(previewHandle ? 'soundboard.stopPreview' : 'soundboard.preview')}
            onclick={() => void togglePreview()}
          >
            {#if previewHandle}
              <StopIcon weight="fill" />
            {:else}
              <PlayIcon weight="fill" />
            {/if}
          </IconButton>
        </div>
        <Slider
          min={0}
          max={Math.max(100, durationMs)}
          step={50}
          label={i18n.t('soundboard.trimStart')}
          value={trimStartMs}
          oninput={updateTrimStart}
        />
        <Slider
          min={0}
          max={Math.max(100, durationMs)}
          step={50}
          label={i18n.t('soundboard.trimEnd')}
          value={trimEndMs}
          oninput={updateTrimEnd}
        />
      </div>
    {/if}

    <label class="field">
      <span>{i18n.t('soundboard.nameLabel')}</span>
      <TextInput
        bind:value={name}
        maxlength={MAX_SOUND_NAME_LENGTH}
        placeholder={i18n.t('soundboard.namePlaceholder')}
      />
    </label>

    <div class="emoji-row">
      <span class="field-label">{i18n.t('soundboard.emojiLabel')}</span>
      <div class="emoji-actions">
        <ReactionPicker
          bind:open={emojiPickerOpen}
          roomId={spaceId}
          label={i18n.t('soundboard.emojiLabel')}
          onPick={(picked) => {
            emoji = picked;
          }}
        >
          <span class="emoji-trigger">
            {#if emoji}
              <span>{emoji}</span>
            {:else}
              <SmileyIcon weight="bold" />
            {/if}
          </span>
        </ReactionPicker>
        {#if emoji}
          <Button variant="ghost" size="small" onclick={() => (emoji = null)}>
            {i18n.t('soundboard.clearEmoji')}
          </Button>
        {/if}
      </div>
    </div>

    <div class="field">
      <div class="volume-header">
        <span>{i18n.t('soundboard.volumeLabel')}</span>
        <div class="volume-meta">
          <span class="meta">{Math.round(volume * 100)}%</span>
          {#if isEdit}
            <IconButton
              variant="ghost"
              size="small"
              label={i18n.t(previewHandle ? 'soundboard.stopPreview' : 'soundboard.preview')}
              onclick={() => void togglePreview()}
            >
              {#if previewHandle}
                <StopIcon weight="fill" />
              {:else}
                <PlayIcon weight="fill" />
              {/if}
            </IconButton>
          {/if}
        </div>
      </div>
      <Slider
        min={MIN_VOLUME}
        max={MAX_VOLUME}
        step={0.05}
        label={i18n.t('soundboard.volumeLabel')}
        value={volume}
        oninput={(value) => (volume = value)}
      />
    </div>

    <div class="footer">
      <Button variant="ghost" disabled={saving} onclick={() => onOpenChange(false)}>
        {i18n.t('common.cancel')}
      </Button>
      <Button type="submit" variant="primary" disabled={!canSave}>
        {#if saving}
          <Spinner small />
          {i18n.t('soundboard.uploading')}
        {:else}
          {i18n.t('soundboard.save')}
        {/if}
      </Button>
    </div>
  </form>
</ResponsiveDialog>

<style>
  .dialog-body {
    display: grid;
    gap: var(--space-300);
    inline-size: min(26rem, calc(100vw - 2rem));
    padding: var(--space-300);
  }

  .dialog-header {
    align-items: center;
    display: flex;
    gap: var(--space-200);
    justify-content: space-between;
  }

  .dialog-header h2 {
    font-size: var(--font-size-subheading);
    margin: 0;
  }

  .hidden-input {
    display: none;
  }

  .trim-box {
    background: var(--surface-var-container);
    border-radius: var(--radii-300);
    display: grid;
    gap: var(--space-150);
    padding: var(--space-200);
  }

  .waveform {
    align-items: center;
    block-size: 3rem;
    display: flex;
    gap: var(--space-050);
    inline-size: 100%;
  }

  .bar {
    background: var(--surface-container-line);
    border-radius: 2px;
    flex: 1;
    min-height: 4px;
  }

  .bar.inside {
    background: var(--primary-main);
  }

  .trim-row,
  .volume-header {
    align-items: center;
    display: flex;
    justify-content: space-between;
  }

  .volume-meta {
    align-items: center;
    display: flex;
    gap: var(--space-100);
  }

  .field {
    display: grid;
    font-size: var(--font-size-small);
    gap: var(--space-100);
  }

  .field-label {
    font-size: var(--font-size-small);
  }

  .emoji-row {
    align-items: center;
    display: flex;
    justify-content: space-between;
  }

  .emoji-actions {
    align-items: center;
    display: flex;
    gap: var(--space-150);
  }

  .emoji-trigger {
    align-items: center;
    display: inline-flex;
    font-size: var(--font-size-heading);
    justify-content: center;
    min-height: 2rem;
    min-width: 2rem;
  }

  .meta {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
  }

  .footer {
    display: flex;
    gap: var(--space-200);
    justify-content: flex-end;
  }
</style>

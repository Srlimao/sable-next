<script lang="ts">
  import GameControllerIcon from 'phosphor-svelte/lib/GameControllerIcon';
  import SpeakerHighIcon from 'phosphor-svelte/lib/SpeakerHighIcon';
  import SpeakerSlashIcon from 'phosphor-svelte/lib/SpeakerSlashIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';

  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Select from '#lib/ui/primitives/Select.svelte';

  import type { PlayTogetherSession } from './play-together-session.svelte.js';

  interface Props {
    playTogether: PlayTogetherSession;
    hostIdentity: string;
  }

  let { playTogether, hostIdentity }: Props = $props();

  let advertised = $derived(playTogether.availableHosts[hostIdentity] !== undefined);
  let assignedHere = $derived(
    playTogether.assignedHostIdentity === hostIdentity && playTogether.assignedSlot !== null
  );
  let pendingHere = $derived(playTogether.requestPendingForHost === hostIdentity);
  let gamepadItems = $derived(
    playTogether.connectedGamepads.map((pad) => ({
      value: String(pad.index),
      label: pad.id || i18n.t('playTogether.gamepadNumber', { index: pad.index + 1 }),
    }))
  );
  let selectedValue = $derived(
    playTogether.selectedGamepadIndex !== null
      ? String(playTogether.selectedGamepadIndex)
      : gamepadItems[0]?.value ?? ''
  );
</script>

{#if advertised}
  <div class="guest-bar">
    {#if assignedHere && playTogether.assignedSlot !== null}
      <span class="slot-pill">
        <GameControllerIcon aria-hidden="true" weight="fill" />
        P{playTogether.assignedSlot + 1}
      </span>
      {#if playTogether.connectedGamepads.length === 0}
        <span class="hint">{i18n.t('playTogether.plugGamepad')}</span>
      {:else if playTogether.connectedGamepads.length > 1}
        <div class="pad-select">
          <Select
            items={gamepadItems}
            value={selectedValue}
            aria-label={i18n.t('playTogether.selectGamepad')}
            onValueChange={(next) => {
              const index = Number(next);
              if (Number.isInteger(index)) playTogether.selectGamepad(index);
            }}
          />
        </div>
      {/if}
      <IconButton
        variant="ghost"
        size="small"
        class="tile-action"
        label={i18n.t(
          playTogether.rumbleMuted ? 'playTogether.unmuteRumble' : 'playTogether.muteRumble'
        )}
        aria-pressed={playTogether.rumbleMuted}
        onclick={() => playTogether.setRumbleMuted(!playTogether.rumbleMuted)}
      >
        {#if playTogether.rumbleMuted}
          <SpeakerSlashIcon />
        {:else}
          <SpeakerHighIcon />
        {/if}
      </IconButton>
      <Button
        variant="ghost"
        size="small"
        class="tile-action"
        onclick={() => void playTogether.releaseController()}
      >
        <XIcon aria-hidden="true" />
        {i18n.t('playTogether.release')}
      </Button>
    {:else if pendingHere}
      <Button
        variant="ghost"
        size="small"
        class="tile-action"
        onclick={() => void playTogether.cancelRequest()}
      >
        <GameControllerIcon aria-hidden="true" />
        {i18n.t('playTogether.cancelRequest')}
      </Button>
    {:else}
      <Button
        variant="ghost"
        size="small"
        class="tile-action"
        onclick={() => void playTogether.requestController(hostIdentity)}
      >
        <GameControllerIcon aria-hidden="true" />
        {i18n.t('playTogether.requestController')}
      </Button>
    {/if}
  </div>
{/if}

<style>
  .guest-bar {
    align-items: center;
    backdrop-filter: blur(0.5rem);
    background: var(--tile-scrim);
    border-radius: var(--radii-300);
    bottom: var(--space-200);
    color: var(--picker-white);
    display: flex;
    gap: var(--space-100);
    inset-inline-end: var(--space-200);
    padding: var(--space-050) var(--space-100);
    position: absolute;
    z-index: 2;
  }

  .slot-pill {
    align-items: center;
    background: var(--primary-main);
    border-radius: var(--radii-200);
    color: var(--primary-on-main);
    display: inline-flex;
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-bold);
    gap: var(--space-050);
    padding: var(--space-050) var(--space-150);
  }

  .hint {
    font-size: var(--font-size-small);
    padding: 0 var(--space-100);
    white-space: nowrap;
  }

  .pad-select {
    max-width: 11rem;
  }
</style>

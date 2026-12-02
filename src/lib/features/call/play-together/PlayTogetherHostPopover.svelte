<script lang="ts">
  import GameControllerIcon from 'phosphor-svelte/lib/GameControllerIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';
  import { on } from 'svelte/events';

  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Select from '#lib/ui/primitives/Select.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';

  import type { PlayTogetherSession } from './play-together-session.svelte.js';
  import { PLAY_TOGETHER_SLOTS } from './protocol';

  interface Props {
    playTogether: PlayTogetherSession;
    remoteIdentities: readonly string[];
    nameFor: (identity: string) => string;
  }

  let { playTogether, remoteIdentities, nameFor }: Props = $props();
  let open = $state(false);
  let root = $state<HTMLElement>();

  let badgeCount = $derived(
    playTogether.activeHostCount + playTogether.pendingRequests.length
  );
  let participantItems = $derived([
    { value: '', label: i18n.t('playTogether.unassigned') },
    ...remoteIdentities.map((identity) => ({
      value: identity,
      label: nameFor(identity),
    })),
  ]);

  function dismiss(node: HTMLElement) {
    const offPointer = on(
      document,
      'pointerdown',
      (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (node.contains(target)) return;
        if (target.closest('[data-bits-select-content]')) return;
        open = false;
      },
      { capture: true }
    );
    const offKey = on(document, 'keydown', (event) => {
      if (event.key === 'Escape') open = false;
    });
    return () => {
      offPointer();
      offKey();
    };
  }
</script>

{#if playTogether.hostActive}
  <div class="host-control" bind:this={root}>
    <IconButton
      variant={playTogether.activeHostCount > 0 || open ? 'primary' : 'secondary'}
      size="large"
      label={i18n.t('playTogether.title')}
      aria-expanded={open}
      onclick={() => (open = !open)}
    >
      <GameControllerIcon weight={playTogether.activeHostCount > 0 ? 'fill' : 'regular'} />
    </IconButton>
    {#if badgeCount > 0}
      <span class="badge" aria-hidden="true">{badgeCount}</span>
    {/if}

    {#if open}
      <section
        class="popover"
        aria-label={i18n.t('playTogether.title')}
        {@attach dismiss}
      >
        <header class="header">
          <div class="title">
            <GameControllerIcon aria-hidden="true" weight="fill" />
            <span>{i18n.t('playTogether.title')}</span>
          </div>
          {#if playTogether.activeHostCount > 0}
            <Button
              variant="ghost"
              size="small"
              onclick={() => void playTogether.revokeAll()}
            >
              {i18n.t('playTogether.revokeAll')}
            </Button>
          {/if}
        </header>

        {#if playTogether.pendingRequests.length > 0}
          <div class="section">
            <p class="section-label">{i18n.t('playTogether.requests')}</p>
            <ul class="requests">
              {#each playTogether.pendingRequests as req (req.identity)}
                <li class="request-row">
                  <span class="request-name">{nameFor(req.identity)}</span>
                  <div class="request-actions">
                    <Button
                      variant="primary"
                      size="small"
                      onclick={() => void playTogether.acceptRequest(req.identity, req.preferredSlot)}
                    >
                      {i18n.t('playTogether.accept')}
                    </Button>
                    <IconButton
                      variant="ghost"
                      size="small"
                      label={i18n.t('playTogether.decline')}
                      onclick={() => void playTogether.denyRequest(req.identity)}
                    >
                      <XIcon />
                    </IconButton>
                  </div>
                </li>
              {/each}
            </ul>
          </div>
        {/if}

        <div class="section">
          <p class="section-label">{i18n.t('playTogether.controllers')}</p>
          <ul class="slots">
            {#each Array.from({ length: PLAY_TOGETHER_SLOTS }, (_, index) => index) as slot (slot)}
              {@const assignee = playTogether.slots[slot] ?? ''}
              <li class="slot-row">
                <span class="slot-tag">P{slot + 1}</span>
                <div class="slot-picker">
                  <Select
                    items={participantItems}
                    value={assignee}
                    aria-label={i18n.t('playTogether.slotLabel', { slot: slot + 1 })}
                    onValueChange={(next) =>
                      void playTogether.assignSlot(slot, next ? next : null)}
                  />
                </div>
                {#if assignee}
                  <IconButton
                    variant="ghost"
                    size="small"
                    label={i18n.t('playTogether.revokeSlot', { slot: slot + 1 })}
                    onclick={() => void playTogether.revokeSlot(slot)}
                  >
                    <XIcon />
                  </IconButton>
                {/if}
              </li>
            {/each}
          </ul>
        </div>

        <label class="auto-accept">
          <span>{i18n.t('playTogether.autoAccept')}</span>
          <Switch
            label={i18n.t('playTogether.autoAccept')}
            checked={playTogether.autoAccept}
            onCheckedChange={(checked) => void playTogether.setAutoAccept(checked)}
          />
        </label>
      </section>
    {/if}
  </div>
{/if}

<style>
  .host-control {
    position: relative;
  }

  .badge {
    align-items: center;
    background: var(--crit-main);
    border-radius: var(--radii-pill);
    color: var(--crit-on-main);
    display: inline-flex;
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-bold);
    height: 1.125rem;
    inset-inline-end: -0.25rem;
    justify-content: center;
    min-width: 1.125rem;
    padding: 0 var(--space-050);
    pointer-events: none;
    position: absolute;
    top: -0.25rem;
  }

  .popover {
    background: var(--bg-container);
    border: var(--border-width) solid var(--bg-container-line);
    border-radius: var(--radii-400);
    bottom: calc(100% + var(--space-200));
    box-shadow: var(--shadow-dialog);
    color: var(--bg-on-container);
    display: flex;
    flex-direction: column;
    gap: var(--space-250);
    inset-inline-start: 50%;
    min-width: 18rem;
    padding: var(--space-300);
    position: absolute;
    transform: translateX(-50%);
    z-index: var(--layer-float);
  }

  .header {
    align-items: center;
    display: flex;
    gap: var(--space-200);
    justify-content: space-between;
  }

  .title {
    align-items: center;
    display: flex;
    font-weight: var(--font-weight-bold);
    gap: var(--space-150);
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: var(--space-100);
  }

  .section-label {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    margin: 0;
  }

  .requests,
  .slots {
    display: flex;
    flex-direction: column;
    gap: var(--space-100);
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .request-row,
  .slot-row {
    align-items: center;
    display: flex;
    gap: var(--space-150);
  }

  .request-name {
    flex: 1;
    font-size: var(--font-size-small);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .request-actions {
    align-items: center;
    display: flex;
    gap: var(--space-050);
  }

  .slot-tag {
    background: var(--sec-container);
    border-radius: var(--radii-200);
    color: var(--sec-on-container);
    flex: none;
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-bold);
    padding: var(--space-050) var(--space-150);
  }

  .slot-picker {
    flex: 1;
    min-width: 0;
  }

  .auto-accept {
    align-items: center;
    border-top: var(--border-width) solid var(--bg-container-line);
    cursor: pointer;
    display: flex;
    font-size: var(--font-size-small);
    gap: var(--space-200);
    justify-content: space-between;
    padding-top: var(--space-200);
  }
</style>

<script lang="ts">
  import ArrowDownIcon from 'phosphor-svelte/lib/ArrowDownIcon';
  import ArrowUpIcon from 'phosphor-svelte/lib/ArrowUpIcon';
  import PlayIcon from 'phosphor-svelte/lib/PlayIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';

  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';

  import { formatTrackDuration, type MusicTrack } from './music-protocol.js';

  interface Props {
    queue: readonly MusicTrack[];
    canControl: boolean;
    memberName: (userId: string) => string;
    onPlayItem: (itemId: string) => void;
    onMoveItem: (itemId: string, targetIndex: number) => void;
    onRemoveItem: (itemId: string) => void;
    onClearQueue?: () => void;
  }

  let { queue, canControl, memberName, onPlayItem, onMoveItem, onRemoveItem, onClearQueue }: Props = $props();
</script>

<section class="queue-section" aria-label={i18n.t('music.upNext')}>
  <div class="queue-header">
    <div class="queue-title">
      <span>{i18n.t('music.upNext')}</span>
      <span class="queue-count">{queue.length}</span>
    </div>
    {#if canControl && queue.length > 0 && onClearQueue}
      <Button variant="ghost" size="small" onclick={onClearQueue}>
        <TrashIcon />
        {i18n.t('music.clearQueue')}
      </Button>
    {/if}
  </div>

  {#if queue.length === 0}
    <p class="queue-empty">{i18n.t('music.queueEmpty')}</p>
  {:else}
    <ul class="queue-list">
      {#each queue as item, index (item.id)}
        <li class="queue-item">
          <img class="thumb" src={item.thumbnailUrl} alt="" loading="lazy" />
          <div class="meta">
            <span class="title">{item.title}</span>
            <span class="sub">
              {#if item.author}{item.author} · {/if}
              {item.isLive ? i18n.t('music.live') : formatTrackDuration(item.durationMs)}
              · {i18n.t('music.addedBy', { user: memberName(item.addedBy) })}
            </span>
          </div>
          {#if canControl}
            <div class="actions">
              <IconButton
                variant="ghost"
                size="small"
                label={i18n.t('music.playNow')}
                onclick={() => onPlayItem(item.id)}
              >
                <PlayIcon weight="fill" />
              </IconButton>
              <IconButton
                variant="ghost"
                size="small"
                label={i18n.t('music.moveUp')}
                disabled={index === 0}
                onclick={() => onMoveItem(item.id, index - 1)}
              >
                <ArrowUpIcon />
              </IconButton>
              <IconButton
                variant="ghost"
                size="small"
                label={i18n.t('music.moveDown')}
                disabled={index === queue.length - 1}
                onclick={() => onMoveItem(item.id, index + 1)}
              >
                <ArrowDownIcon />
              </IconButton>
              <IconButton
                variant="ghost"
                size="small"
                label={i18n.t('music.remove')}
                onclick={() => onRemoveItem(item.id)}
              >
                <TrashIcon />
              </IconButton>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .queue-section {
    display: grid;
    gap: var(--space-150);
  }

  .queue-header {
    align-items: center;
    display: flex;
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-bold);
    gap: var(--space-100);
    justify-content: space-between;
  }

  .queue-title {
    align-items: center;
    display: flex;
    gap: var(--space-100);
  }

  .queue-count {
    background: var(--surface-container-high);
    border-radius: var(--radius-pill);
    color: var(--surface-var-on-container);
    font-size: var(--font-size-xs);
    padding-block: var(--space-050);
    padding-inline: var(--space-100);
  }

  .queue-empty {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: 0;
  }

  .queue-list {
    display: grid;
    gap: var(--space-100);
    list-style: none;
    margin: 0;
    max-block-size: 16rem;
    overflow-y: auto;
    padding: 0;
  }

  .queue-item {
    align-items: center;
    background: var(--surface-container-high);
    border-radius: var(--radius);
    display: flex;
    gap: var(--space-150);
    padding: var(--space-100);
  }

  .thumb {
    block-size: 2.25rem;
    border-radius: var(--radius-small);
    flex: none;
    inline-size: 3rem;
    object-fit: cover;
  }

  .meta {
    display: grid;
    flex: 1;
    min-inline-size: 0;
  }

  .title {
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-xs);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .actions {
    display: flex;
    flex: none;
    gap: var(--space-050);
  }
</style>

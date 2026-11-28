<script lang="ts">
  import MagnifyingGlassIcon from 'phosphor-svelte/lib/MagnifyingGlassIcon';
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon';

  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';

  import { formatTrackDuration } from './music-protocol.js';
  import type { MusicSession } from './music-session.svelte.js';

  interface Props {
    music: MusicSession;
  }

  let { music }: Props = $props();
  let query = $state('');

  function looksLikeUrl(input: string): boolean {
    return /^https?:\/\//i.test(input.trim());
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed || !music.canControl) return;

    if (looksLikeUrl(trimmed)) {
      const ok = await music.enqueue(trimmed);
      if (ok) query = '';
    } else {
      await music.search(trimmed);
    }
  }

  async function pickResult(videoId: string): Promise<void> {
    if (!music.canControl) return;
    await music.enqueueVideo(videoId);
  }
</script>

<section class="search-section" aria-label={i18n.t('music.addTrack')}>
  {#if music.canControl}
    <form class="search-form" onsubmit={handleSubmit}>
      <TextInput
        bind:value={query}
        placeholder={i18n.t('music.searchPlaceholder')}
        aria-label={i18n.t('music.searchPlaceholder')}
      />
      <Button
        type="submit"
        variant="primary"
        size="small"
        loading={music.searching || music.sending}
        disabled={!query.trim()}
      >
        {#if looksLikeUrl(query)}
          <PlusIcon />
          {i18n.t('music.add')}
        {:else}
          <MagnifyingGlassIcon />
          {i18n.t('music.search')}
        {/if}
      </Button>
    </form>
  {:else}
    <p class="locked-hint">{i18n.t('music.lockedHint')}</p>
  {/if}

  {#if music.searching}
    <div class="searching">
      <Spinner />
      <span>{i18n.t('music.searching')}</span>
    </div>
  {:else if music.searchError}
    <p class="error" role="alert">{i18n.t('music.searchFailed')}</p>
  {:else if music.searchResults.length > 0}
    <ul class="results">
      {#each music.searchResults as item (item.videoId)}
        <li class="result-row">
          <img class="thumb" src={item.thumbnailUrl} alt="" loading="lazy" />
          <div class="meta">
            <span class="title">{item.title}</span>
            <span class="sub">
              {#if item.author}{item.author} · {/if}
              {item.isLive ? i18n.t('music.live') : formatTrackDuration(item.durationMs)}
            </span>
          </div>
          <Button
            variant="secondary"
            size="small"
            disabled={!music.canControl}
            onclick={() => void pickResult(item.videoId)}
          >
            <PlusIcon />
            {i18n.t('music.queueButton')}
          </Button>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .search-section {
    display: grid;
    gap: var(--space-150);
  }

  .search-form {
    display: flex;
    gap: var(--space-100);
  }

  .search-form :global(:first-child) {
    flex: 1;
    min-inline-size: 0;
  }

  .locked-hint {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: 0;
  }

  .searching {
    align-items: center;
    color: var(--surface-var-on-container);
    display: flex;
    font-size: var(--font-size-small);
    gap: var(--space-100);
  }

  .error {
    color: var(--danger-main);
    font-size: var(--font-size-small);
    margin: 0;
  }

  .results {
    display: grid;
    gap: var(--space-100);
    list-style: none;
    margin: 0;
    max-block-size: 14rem;
    overflow-y: auto;
    padding: 0;
  }

  .result-row {
    align-items: center;
    background: var(--surface-container-high);
    border-radius: var(--radius);
    display: flex;
    gap: var(--space-150);
    padding: var(--space-100);
  }

  .thumb {
    block-size: 2.5rem;
    border-radius: var(--radius-small);
    flex: none;
    inline-size: 3.5rem;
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
</style>

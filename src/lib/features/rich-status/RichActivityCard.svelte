<script lang="ts">
  import SteamLogoIcon from 'phosphor-svelte/lib/SteamLogoIcon';

  import { i18n } from '#lib/i18n.js';
  import type { RichActivity } from '#lib/platform/rich-status-types.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';

  import { activityEyebrowKey, formatElapsedActivity } from '#lib/rooms/rich-activity.js';
  import { steamArtworkUrl } from '#lib/platform/known-games.js';
  import RichActivityIcon from './RichActivityIcon.svelte';

  interface Props {
    activity: RichActivity;
    compact?: boolean;
  }

  let { activity, compact = false }: Props = $props();

  let imgError = $state(false);
  let now = $state(Date.now());

  $effect(() => {
    void activity.steamAppId;
    imgError = false;
  });

  $effect(() => {
    if (!activity.startedAt) return;
    now = Date.now();
    const timer = setInterval(() => {
      now = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  let artworkUrl = $derived(
    preferences.richPresenceShowArtwork && activity.steamAppId && !imgError
      ? steamArtworkUrl(activity.steamAppId)
      : null
  );
  let elapsed = $derived(formatElapsedActivity(activity.startedAt, now));
  let isSteam = $derived(activity.source === 'steam' || Boolean(activity.steamAppId));
</script>

<div class={['rich-activity-card', { compact }]}>
  <div class="rich-activity-eyebrow">
    {#if isSteam}
      <SteamLogoIcon size={12} aria-hidden="true" />
    {/if}
    <span>{i18n.t(activityEyebrowKey(activity))}</span>
  </div>
  <div class="rich-activity-body">
    {#if artworkUrl}
      <img
        class="rich-activity-art"
        src={artworkUrl}
        alt={activity.name}
        loading="lazy"
        referrerpolicy="no-referrer"
        onerror={() => {
          imgError = true;
        }}
      />
    {:else}
      <span class="rich-activity-badge" aria-hidden="true">
        <RichActivityIcon kind={activity.kind} size={22} weight="fill" />
      </span>
    {/if}
    <div class="rich-activity-meta">
      <div class="rich-activity-name">{activity.name}</div>
      {#if activity.details}
        <div class="rich-activity-details">{activity.details}</div>
      {/if}
      {#if elapsed}
        <div class="rich-activity-elapsed">
          {i18n.t('richStatus.elapsed', { time: elapsed })}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .rich-activity-card {
    background: var(--profile-panel-ground, var(--surface-container-low));
    border: var(--border-width) solid var(--profile-line, var(--surface-container-line));
    border-radius: var(--radius-inner);
    color: var(--profile-ink, var(--surface-on-container));
    display: grid;
    gap: var(--space-150);
    padding: var(--space-250) var(--space-300);
  }

  .rich-activity-card.compact {
    padding: var(--space-200) var(--space-250);
  }

  .rich-activity-eyebrow {
    align-items: center;
    color: var(--profile-text-muted, var(--surface-var-on-container));
    display: flex;
    font-size: var(--font-size-xs, 0.7rem);
    font-weight: var(--font-weight-bold);
    gap: var(--space-100);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .rich-activity-body {
    align-items: center;
    display: flex;
    gap: var(--space-250);
    min-width: 0;
  }

  .rich-activity-art {
    aspect-ratio: 231 / 87;
    background: var(--profile-card-ground, var(--surface-container));
    border-radius: var(--radii-200);
    flex: none;
    height: 2.75rem;
    object-fit: cover;
    width: auto;
  }

  .rich-activity-badge {
    align-items: center;
    background: var(--profile-card-ground, var(--surface-container));
    border: var(--border-width) solid var(--profile-line, var(--surface-container-line));
    border-radius: var(--radii-300);
    color: var(--profile-icon, var(--primary-main));
    display: inline-flex;
    flex: none;
    height: 2.75rem;
    justify-content: center;
    width: 2.75rem;
  }

  .rich-activity-meta {
    display: grid;
    gap: var(--space-050);
    min-width: 0;
  }

  .rich-activity-name {
    font-size: var(--font-size-label);
    font-weight: var(--font-weight-bold);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rich-activity-details,
  .rich-activity-elapsed {
    color: var(--profile-text-muted, var(--surface-var-on-container));
    font-size: var(--font-size-small);
    line-height: var(--line-height-small);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rich-activity-elapsed {
    font-variant-numeric: tabular-nums;
  }
</style>

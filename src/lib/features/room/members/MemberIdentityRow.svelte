<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import type { MemberView } from '#src/generated/protocol';

  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import { UserProfile } from '#lib/profile/user-profile.svelte.js';
  import { usePresenceStore } from '#lib/rooms/presence.svelte.js';
  import { resolveUserStatus } from '#lib/rooms/user-status.js';
  import {
    activityVerbKey,
    formatElapsedActivity,
    resolveUserActivity,
  } from '#lib/rooms/rich-activity.js';
  import { richStatus } from '#lib/features/rich-status/rich-status.svelte.js';
  import RichActivityIcon from '#lib/features/rich-status/RichActivityIcon.svelte';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import PresenceDot from '#lib/ui/primitives/PresenceDot.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';

  import { findMember, useSenderColors } from './members.js';
  import SenderName from './SenderName.svelte';
  import type { PowerLevelTag } from '../settings/power-level-tags.js';

  interface Props {
    userId: string;
    members: readonly MemberView[];
    class?: ClassValue;
    onProfile?: (userId: string, anchor: HTMLElement) => void;
    showStatus?: boolean;
    powerTag?: PowerLevelTag | null;
    trailing?: Snippet;
    secondary?: Snippet;
  }

  let {
    userId,
    members,
    class: className = '',
    onProfile,
    showStatus = false,
    powerTag = null,
    trailing,
    secondary,
  }: Props = $props();
  const core = useCoreClient();
  const profileDescriptionId = $props.id();
  const presenceStore = usePresenceStore();
  const senderColors = useSenderColors();
  const profile = new UserProfile(core, () => userId);
  let member = $derived(findMember(members, userId));
  let shown = $derived(member ?? profile.current);
  let displayName = $derived(shown?.display_name ?? userId);
  let avatarUrl = $derived(shown?.avatar_url ?? null);
  let colors = $derived(senderColors(userId, profile.current, { roleColor: powerTag?.color }));
  let profileLabel = $derived(i18n.t('timeline.senderProfile', { name: displayName }));
  let presence = $derived(presenceStore.peek(userId));
  let userStatus = $derived(showStatus ? resolveUserStatus(profile.current, presence) : null);
  let userActivity = $derived(
    showStatus
      ? resolveUserActivity({
          userId,
          profile: profile.current,
          presence,
          selfUserId: core.session?.user_id,
          localActivity: richStatus.active,
        })
      : null
  );

  function openProfile(event: MouseEvent & { currentTarget: HTMLButtonElement }): void {
    onProfile?.(userId, event.currentTarget);
  }
</script>

{#snippet identity()}
  <span class="member-identity-avatar">
    <Avatar
      src={avatarUrl}
      name={displayName}
      id={userId}
      size="small"
      decorative
      initialsAsDecoration
    />
    {#if presence && presence.presence !== 'offline'}
      <PresenceDot
        presence={presence.presence}
        label={i18n.t(`presence.${presence.presence}`)}
        class="member-identity-presence"
        size="medium"
      />
    {/if}
  </span>
  <div class="member-identity-main">
    <span class="member-identity-text">
      <SenderName {displayName} {colors} nameClass="member-name" compact />
      {@render secondary?.()}
      {#if userActivity}
        {@const activityText = i18n.t(activityVerbKey(userActivity.kind), {
          name: userActivity.name,
        })}
        {@const elapsed = formatElapsedActivity(userActivity.startedAt, Date.now())}
        {@const statusPart = userStatus
          ? [userStatus.emoji, userStatus.text].filter(Boolean).join(' ')
          : null}
        {@const activityTooltip = [
          activityText,
          elapsed ? i18n.t('richStatus.elapsed', { time: elapsed }) : null,
          statusPart,
        ]
          .filter(Boolean)
          .join(' • ')}
        <Tooltip label={activityTooltip}>
          {#snippet trigger({ props })}
            <span {...props} class="member-identity-activity">
              <RichActivityIcon
                kind={userActivity.kind}
                size={12}
                weight="fill"
                class="member-identity-activity-icon"
              />
              <span class="member-identity-activity-text">{activityText}</span>
            </span>
          {/snippet}
        </Tooltip>
      {:else if userStatus}
        {@const statusLabel = [userStatus?.emoji, userStatus?.text].filter(Boolean).join(' ')}
        <Tooltip label={statusLabel}>
          {#snippet trigger({ props })}
            <span {...props} class="member-identity-status">
              {#if userStatus?.emoji}<span class="member-identity-status-emoji"
                  >{userStatus.emoji}</span
                >{/if}{userStatus?.text}
            </span>
          {/snippet}
        </Tooltip>
      {/if}
    </span>
    {#if trailing}
      <span class="member-identity-trailing">{@render trailing()}</span>
    {/if}
  </div>
{/snippet}

{#if onProfile}
  <button
    type="button"
    class={['member-identity-row', 'member-identity-button', className]}
    aria-label={displayName}
    aria-describedby={profileDescriptionId}
    onclick={openProfile}
  >
    {@render identity()}
    <span id={profileDescriptionId} class="screen-reader-only">{profileLabel}</span>
  </button>
{:else}
  <div class={['member-identity-row', className]}>
    {@render identity()}
  </div>
{/if}

<style>
  .member-identity-row {
    align-items: center;
    color: inherit;
    display: flex;
    font-size: var(--font-size-label);
    gap: var(--space-300);
    min-width: 0;
    text-align: start;
    width: 100%;
  }

  .member-identity-button {
    background: transparent;
    border: 0;
    border-radius: var(--radius);
    cursor: pointer;
    font: inherit;
    padding: 0;
  }

  .member-identity-button:hover {
    background: var(--surface-container);
    color: var(--surface-on-container);
  }

  .member-identity-button:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: var(--focus-ring-offset);
  }

  .member-identity-avatar {
    display: inline-flex;
    flex: none;
    position: relative;
  }

  .member-identity-avatar :global(.member-identity-presence) {
    inset-inline-end: -0.125rem;
    bottom: -0.125rem;
    position: absolute;
  }

  .member-identity-main {
    align-items: center;
    display: flex;
    flex: 1;
    gap: var(--space-200);
    min-width: 0;
  }

  .member-identity-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .member-identity-status {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .member-identity-activity {
    align-items: center;
    color: var(--surface-var-on-container);
    display: inline-flex;
    font-size: var(--font-size-small);
    gap: var(--space-050);
    max-width: 100%;
    min-width: 0;
  }

  .member-identity-activity-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :global(.member-identity-activity-icon) {
    color: var(--primary-main);
    flex: none;
  }

  .member-identity-status-emoji {
    margin-inline-end: var(--space-050);
  }

  .member-identity-trailing {
    align-items: center;
    color: var(--surface-var-on-container);
    display: inline-flex;
    flex: none;
    font-size: var(--font-size-small);
    gap: var(--space-200);
    margin-inline-start: auto;
  }
</style>

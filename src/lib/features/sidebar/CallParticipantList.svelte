<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import MicrophoneSlashIcon from 'phosphor-svelte/lib/MicrophoneSlashIcon';
  import SpeakerSlashIcon from 'phosphor-svelte/lib/SpeakerSlashIcon';
  import VideoCameraIcon from 'phosphor-svelte/lib/VideoCameraIcon';
  import { whenVisible } from '#lib/ui/when-visible.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';
  import type { CallVoiceState } from '#lib/features/call/call-session.svelte.js';
  import { byName, numberedName, participantKeys } from '#lib/features/call/participant-keys.js';
  import type { PeerProfiles } from './peer-profiles.svelte.js';

  interface Props {
    participants: readonly string[];
    screenSharers: readonly string[];
    collapsed: boolean;
    closed: boolean;
    voiceStates?: ReadonlyMap<string, CallVoiceState>;
    profiles: PeerProfiles;
    onVolume: (event: MouseEvent, userId: string, name: string) => void;
    onParticipant: (event: MouseEvent, userId: string) => void;
    canDragParticipant?: (userId: string) => boolean;
    isDraggedParticipant?: (userId: string) => boolean;
    dragAttachment?: (userId: string) => Attachment<HTMLElement> | undefined;
    dropAttachment?: Attachment<HTMLElement>;
    dropActive?: boolean;
  }

  let {
    participants: participantIds,
    screenSharers,
    collapsed,
    closed,
    voiceStates,
    profiles,
    onVolume,
    onParticipant,
    canDragParticipant,
    isDraggedParticipant,
    dragAttachment,
    dropAttachment,
    dropActive = false,
  }: Props = $props();

  const core = useCoreClient();
  let participants = $derived(
    byName(participantIds, (userId) => profiles.get(userId)?.display_name)
  );
  let rowKeys = $derived(participantKeys(participants));
</script>

<ul
  class={['call-participant-list', { collapsed, 'closed-row': closed, 'voice-drop-target': dropActive }]}
  aria-label={i18n.t('nav.voiceLive', { count: participants.length })}
  {@attach dropAttachment}
>
  {#each participants as userId, index (rowKeys[index])}
    {@const profile = profiles.get(userId)}
    {@const voice = voiceStates?.get(rowKeys[index] ?? userId)}
    {@const sharing = voice ? voice.screen : screenSharers.includes(userId)}
    {@const name = profile?.display_name ?? userId}
    {@const displayName = numberedName(name, rowKeys[index] ?? userId)}
    {@const draggable = canDragParticipant?.(userId) ?? false}
    {@const dragged = isDraggedParticipant?.(userId) ?? false}
    <li
      class={{ speaking: voice?.speaking && !voice.muted, dragged }}
      oncontextmenu={userId !== core.session?.user_id
        ? (event) => onVolume(event, userId, displayName)
        : undefined}
      {@attach draggable ? dragAttachment?.(userId) : undefined}
      {@attach whenVisible(() => {
        profiles.request(userId);
      })}
    >
      <button
        type="button"
        class={['call-participant', { draggable }]}
        onclick={(event) => {
          onParticipant(event, userId);
        }}
      >
        <Avatar
          src={profile?.avatar_url ?? null}
          {name}
          id={userId}
          size="small"
          alt={collapsed ? name : undefined}
        />
        {#if !collapsed}
          <span>{displayName}</span>
          {#if sharing || (voice && (voice.muted || voice.deafened || voice.camera))}
            <span class="voice-badges">
              {#if sharing}
                <span class="voice-stream">{i18n.t('call.live')}</span>
              {/if}
              {#if voice?.camera}
                {@const cameraLabel = i18n.t('call.cameraOnLabel')}
                <Tooltip label={cameraLabel}>
                  {#snippet trigger({ props })}
                    <span {...props}>
                      <VideoCameraIcon aria-hidden="true" weight="fill" />
                      <span class="screen-reader-only">{cameraLabel}</span>
                    </span>
                  {/snippet}
                </Tooltip>
              {/if}
              {#if voice?.deafened}
                {@const deafenLabel = i18n.t('call.deafened')}
                <Tooltip label={deafenLabel}>
                  {#snippet trigger({ props })}
                    <span {...props} class="voice-off">
                      <SpeakerSlashIcon aria-hidden="true" weight="fill" />
                      <span class="screen-reader-only">{deafenLabel}</span>
                    </span>
                  {/snippet}
                </Tooltip>
              {:else if voice?.muted}
                {@const muteLabel = i18n.t('call.muted')}
                <Tooltip label={muteLabel}>
                  {#snippet trigger({ props })}
                    <span {...props} class="voice-off">
                      <MicrophoneSlashIcon aria-hidden="true" weight="fill" />
                      <span class="screen-reader-only">{muteLabel}</span>
                    </span>
                  {/snippet}
                </Tooltip>
              {/if}
            </span>
          {/if}
        {/if}
      </button>
    </li>
  {/each}
</ul>

<style>
  .call-participant-list.closed-row {
    display: none;
  }

  .call-participant-list {
    display: grid;
    gap: var(--space-050);
    list-style: none;
    margin: 0;
    padding: 0 0 0 calc(var(--space-400) + var(--room-depth, 0) * var(--space-400));
  }

  .call-participant-list li {
    min-width: 0;
  }

  .call-participant {
    align-items: center;
    background: transparent;
    border: 0;
    border-radius: var(--radius);
    color: var(--surface-var-on-container);
    cursor: pointer;
    display: flex;
    font: inherit;
    gap: var(--space-200);
    min-width: 0;
    padding: var(--space-100) var(--space-200);
    text-align: start;
    width: 100%;
  }

  .call-participant:hover {
    background: var(--bg-container-hover);
  }

  .call-participant.draggable {
    cursor: grab;
  }

  .call-participant.draggable:active {
    cursor: grabbing;
  }

  .call-participant :global(img) {
    pointer-events: none;
  }

  .call-participant-list li.dragged {
    opacity: 0.4;
  }

  .call-participant-list.voice-drop-target {
    background: color-mix(in srgb, var(--primary-main) 10%, transparent);
    border-radius: var(--radius);
  }

  .call-participant-list :global(.avatar-root) {
    --avatar-size: var(--avatar-size-200);

    flex: none;
    transition: box-shadow var(--motion-normal) var(--motion-easing-emphasized);
  }

  .speaking .call-participant {
    color: var(--bg-on-container);
  }

  .call-participant-list li.speaking :global(.avatar-root) {
    box-shadow:
      0 0 0 var(--border-width-300) var(--bg-container),
      0 0 0 calc(var(--border-width-300) + var(--border-width-500)) var(--success-main);
  }

  .voice-badges {
    align-items: center;
    color: var(--surface-var-on-container);
    display: inline-flex;
    flex: none;
    gap: var(--space-100);
    margin-inline-start: auto;
  }

  .voice-badges > span {
    display: inline-flex;
  }

  .voice-badges :global(svg) {
    height: var(--size-x50);
    width: var(--size-x50);
  }

  .voice-off {
    color: var(--crit-main);
  }

  .voice-stream {
    background: var(--crit-main);
    border-radius: var(--radii-300);
    color: var(--crit-on-main);
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-bold);
    letter-spacing: 0.04em;
    padding: 0 var(--space-100);
    text-transform: uppercase;
  }

  .call-participant-list li span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .call-participant-list.collapsed {
    justify-items: center;
    padding: 0;
  }

  .call-participant-list.collapsed .call-participant {
    padding: var(--space-050) 0;
  }
</style>

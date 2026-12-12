<script lang="ts">
  import BroadcastIcon from 'phosphor-svelte/lib/BroadcastIcon';
  import GameControllerIcon from 'phosphor-svelte/lib/GameControllerIcon';
  import HeadphonesIcon from 'phosphor-svelte/lib/HeadphonesIcon';
  import TelevisionSimpleIcon from 'phosphor-svelte/lib/TelevisionSimpleIcon';
  import TrophyIcon from 'phosphor-svelte/lib/TrophyIcon';

  import type { ActivityKind } from '#lib/platform/rich-status-types.js';

  interface Props {
    kind: ActivityKind;
    size?: number;
    weight?: 'regular' | 'fill' | 'bold';
    class?: string;
  }

  let { kind, size = 16, weight = 'regular', class: className = '' }: Props = $props();
</script>

{#if kind === 'listening'}
  <HeadphonesIcon {size} {weight} class={className} aria-hidden="true" />
{:else if kind === 'watching'}
  <TelevisionSimpleIcon {size} {weight} class={className} aria-hidden="true" />
{:else if kind === 'streaming'}
  <BroadcastIcon {size} {weight} class={className} aria-hidden="true" />
{:else if kind === 'competing'}
  <TrophyIcon {size} {weight} class={className} aria-hidden="true" />
{:else}
  <GameControllerIcon {size} {weight} class={className} aria-hidden="true" />
{/if}

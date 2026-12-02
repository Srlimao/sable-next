<script lang="ts">
  import GameControllerIcon from 'phosphor-svelte/lib/GameControllerIcon';
  import { onMount } from 'svelte';

  import { i18n } from '#lib/i18n.js';
  import { electronBridge } from '#lib/platform/electron.js';
  import type {
    PlayTogetherDriverStatus,
    PlayTogetherInstallProgress,
  } from '#lib/platform/play-together-types.js';
  import {
    isLockedPreference,
    preferences,
    setPreference,
  } from '#lib/settings/preferences.svelte.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import SettingsRow from '#lib/ui/primitives/SettingsRow.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';
  import '#lib/ui/primitives/settings-row.css';

  import { refreshActivePlayTogetherDrivers } from './play-together-session.svelte.js';

  const bridge = electronBridge();
  const hostCapable = bridge?.playTogetherHostCapable === true;

  let driverStatus = $state<PlayTogetherDriverStatus>(hostCapable ? 'missing' : 'unsupported');
  let checking = $state(hostCapable);
  let progress = $state<PlayTogetherInstallProgress>({ state: 'idle' });

  let busy = $derived(
    progress.state === 'downloading' ||
      progress.state === 'verifying' ||
      progress.state === 'installing'
  );

  let statusLabel = $derived.by(() => {
    if (progress.state === 'downloading') {
      return i18n.t('settings.playTogetherDownloading', { percent: progress.percent ?? 0 });
    }
    if (progress.state === 'verifying') return i18n.t('settings.playTogetherVerifying');
    if (progress.state === 'installing') return i18n.t('settings.playTogetherInstalling');
    if (driverStatus === 'available') return i18n.t('settings.playTogetherReady');
    return i18n.t('settings.playTogetherInstallDriver');
  });

  async function refreshStatus(): Promise<void> {
    if (!hostCapable || !bridge?.getPlayTogetherStatus) return;
    checking = true;
    try {
      driverStatus = await bridge.getPlayTogetherStatus();
    } finally {
      checking = false;
    }
  }

  async function installDriver(): Promise<void> {
    if (!hostCapable || !bridge?.installPlayTogetherDriver || busy) return;
    try {
      driverStatus = await bridge.installPlayTogetherDriver();
      if (driverStatus === 'available') {
        refreshActivePlayTogetherDrivers();
      }
    } catch {
      await refreshStatus();
    }
  }

  onMount(() => {
    void refreshStatus();
    return bridge?.onPlayTogetherInstallProgress?.((next) => {
      progress = next;
    });
  });
</script>

<ul class="settings-list">
  {#if hostCapable}
    <SettingsRow
      id="call-play-together"
      title={i18n.t('settings.playTogetherTitle')}
      description={progress.state === 'error' && progress.error
        ? progress.error
        : i18n.t('settings.playTogetherHint')}
      badge={driverStatus === 'available' ? i18n.t('settings.playTogetherReady') : undefined}
    >
      {#snippet before()}
        <GameControllerIcon aria-hidden="true" />
      {/snippet}
      {#if driverStatus !== 'available'}
        <Button
          variant="secondary"
          size="small"
          disabled={checking || busy}
          onclick={() => void installDriver()}
        >
          {progress.state === 'error' ? i18n.t('common.tryAgain') : statusLabel}
        </Button>
      {/if}
    </SettingsRow>
  {/if}

  <SettingsRow
    id="call-play-together-rumble"
    title={i18n.t('settings.playTogetherRumble')}
    description={i18n.t('settings.playTogetherRumbleHint')}
    control="play-together-rumble-switch"
  >
    {#snippet before()}
      <GameControllerIcon aria-hidden="true" />
    {/snippet}
    <Switch
      id="play-together-rumble-switch"
      label={i18n.t('settings.playTogetherRumble')}
      checked={preferences.callPlayTogetherRumble}
      disabled={isLockedPreference('callPlayTogetherRumble')}
      onCheckedChange={(checked) => setPreference('callPlayTogetherRumble', checked)}
    />
  </SettingsRow>
</ul>

<style>
  .settings-list {
    display: flex;
    flex-direction: column;
    list-style: none;
    margin: 0;
    padding: 0;
  }
</style>

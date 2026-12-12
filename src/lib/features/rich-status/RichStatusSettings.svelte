<script lang="ts">
  import ArrowsClockwiseIcon from 'phosphor-svelte/lib/ArrowsClockwiseIcon';
  import EyeSlashIcon from 'phosphor-svelte/lib/EyeSlashIcon';
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
  import { onMount } from 'svelte';

  import { i18n } from '#lib/i18n.js';
  import { electronBridge } from '#lib/platform/electron.js';
  import {
    normalizeActivityExe,
    parseRichStatusCustomApps,
    parseRichStatusHiddenGames,
    type RichStatusCustomApp,
    type RichStatusRunningApp,
  } from '#lib/platform/rich-status-types.js';
  import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Select from '#lib/ui/primitives/Select.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';
  import '#lib/ui/primitives/settings-row.css';

  import RichActivityCard from './RichActivityCard.svelte';
  import { richStatus } from './rich-status.svelte.js';

  const bridge = electronBridge();
  let running = $state.raw<RichStatusRunningApp[]>([]);
  let selectedRunning = $state('');
  let manualExe = $state('');
  let manualLabel = $state('');
  let loadingApps = $state(false);

  let customApps = $derived(parseRichStatusCustomApps(preferences.richPresenceCustomApps));
  let hiddenGames = $derived(parseRichStatusHiddenGames(preferences.richPresenceHiddenGames));
  let registeredExes = $derived(new Set(customApps.map((app) => app.exe)));
  let availableRunning = $derived(running.filter((app) => !registeredExes.has(app.exe)));
  let runningOptions = $derived(
    availableRunning.map((app) => ({
      value: app.exe,
      label: `${app.title} (${app.exe})`,
    }))
  );

  $effect(() => {
    if (availableRunning.length === 0) {
      selectedRunning = '';
      return;
    }
    if (!availableRunning.some((app) => app.exe === selectedRunning)) {
      selectedRunning = availableRunning[0]?.exe ?? '';
    }
  });

  async function refreshRunning(): Promise<void> {
    if (!bridge?.listRichStatusApps) return;
    loadingApps = true;
    try {
      running = await bridge.listRichStatusApps();
    } finally {
      loadingApps = false;
    }
  }

  function saveCustomApps(next: RichStatusCustomApp[]): void {
    setPreference('richPresenceCustomApps', JSON.stringify(next));
  }

  function saveHiddenGames(next: string[]): void {
    setPreference('richPresenceHiddenGames', JSON.stringify(next));
  }

  function addCustomApp(exeRaw: string, labelRaw?: string): void {
    const exe = normalizeActivityExe(exeRaw);
    if (!exe || registeredExes.has(exe)) return;
    const label = labelRaw?.trim() || exe;
    saveCustomApps([...customApps, { exe, label, enabled: true }]);
  }

  function addSelectedRunning(): void {
    const match = availableRunning.find((app) => app.exe === selectedRunning);
    if (!match) return;
    addCustomApp(match.exe, match.title);
  }

  function addManual(): void {
    const exe = normalizeActivityExe(manualExe);
    if (!exe) return;
    addCustomApp(exe, manualLabel.trim() || exe);
    manualExe = '';
    manualLabel = '';
  }

  function toggleCustomApp(exe: string, enabled: boolean): void {
    saveCustomApps(customApps.map((app) => (app.exe === exe ? { ...app, enabled } : app)));
  }

  function removeCustomApp(exe: string): void {
    saveCustomApps(customApps.filter((app) => app.exe !== exe));
  }

  function hideDetectedGame(name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (hiddenGames.some((entry) => entry.toLowerCase() === trimmed.toLowerCase())) return;
    saveHiddenGames([...hiddenGames, trimmed]);
  }

  function unhideGame(name: string): void {
    saveHiddenGames(hiddenGames.filter((entry) => entry.toLowerCase() !== name.toLowerCase()));
  }

  onMount(() => {
    void refreshRunning();
  });
</script>

<div class="settings-form rich-status-panel">
  <div class="status-section" id="rich-status-current">
    <h3>{i18n.t('richStatus.currentTitle')}</h3>
    {#if richStatus.detected}
      <RichActivityCard activity={richStatus.detected} compact />
      {#if richStatus.detected.source !== 'custom'}
        <div class="detected-actions">
          <Button
            variant="secondary"
            size="small"
            onclick={() => {
              if (richStatus.detected) hideDetectedGame(richStatus.detected.name);
            }}
          >
            <EyeSlashIcon aria-hidden="true" />
            {i18n.t('richStatus.hideGame')}
          </Button>
        </div>
      {/if}
    {:else}
      <p class="hint">{i18n.t('richStatus.noneDetected')}</p>
    {/if}
  </div>

  <div class="apps-header" id="rich-status-custom-apps">
    <h3>{i18n.t('richStatus.customAppsTitle')}</h3>
    <p class="settings-description">{i18n.t('richStatus.customAppsHint')}</p>
  </div>

  <div class="picker-row">
    <div class="picker-select">
      {#if runningOptions.length > 0}
        <Select
          items={runningOptions}
          bind:value={selectedRunning}
          forceDropdown
          aria-label={i18n.t('richStatus.runningApps')}
        />
      {:else}
        <p class="hint">{i18n.t('richStatus.noRunningApps')}</p>
      {/if}
    </div>
    <IconButton
      variant="ghost"
      size="small"
      label={i18n.t('richStatus.refreshApps')}
      disabled={loadingApps}
      onclick={() => void refreshRunning()}
    >
      <ArrowsClockwiseIcon />
    </IconButton>
    <Button
      variant="secondary"
      size="small"
      disabled={!selectedRunning}
      onclick={addSelectedRunning}
    >
      <PlusIcon aria-hidden="true" />
      {i18n.t('common.add')}
    </Button>
  </div>

  <form
    class="manual-row"
    onsubmit={(event) => {
      event.preventDefault();
      addManual();
    }}
  >
    <TextInput
      bind:value={manualExe}
      placeholder={i18n.t('richStatus.addExePlaceholder')}
      aria-label={i18n.t('richStatus.addExeLabel')}
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
    />
    <TextInput
      bind:value={manualLabel}
      placeholder={i18n.t('richStatus.addNamePlaceholder')}
      aria-label={i18n.t('richStatus.addNameLabel')}
      autocomplete="off"
    />
    <Button
      type="submit"
      variant="secondary"
      size="small"
      disabled={!normalizeActivityExe(manualExe)}
    >
      <PlusIcon aria-hidden="true" />
      {i18n.t('common.add')}
    </Button>
  </form>

  {#if customApps.length === 0}
    <p class="hint">{i18n.t('richStatus.noCustomApps')}</p>
  {:else}
    <ul class="apps-list">
      {#each customApps as app (app.exe)}
        <li class="app-row">
          <div class="app-info">
            <span class="app-label">{app.label}</span>
            {#if app.label !== app.exe}
              <span class="app-exe">{app.exe}</span>
            {/if}
          </div>
          <div class="app-actions">
            <Switch
              checked={app.enabled}
              label={i18n.t('richStatus.toggleApp', { name: app.label })}
              onCheckedChange={(checked) => toggleCustomApp(app.exe, checked)}
            />
            <IconButton
              variant="ghost"
              size="small"
              label={i18n.t('richStatus.removeApp', { name: app.label })}
              onclick={() => removeCustomApp(app.exe)}
            >
              <TrashIcon />
            </IconButton>
          </div>
        </li>
      {/each}
    </ul>
  {/if}

  {#if hiddenGames.length > 0}
    <div class="apps-header" id="rich-status-hidden-games">
      <h3>{i18n.t('richStatus.hiddenGamesTitle')}</h3>
      <p class="settings-description">{i18n.t('richStatus.hiddenGamesHint')}</p>
    </div>
    <ul class="apps-list">
      {#each hiddenGames as name (name)}
        <li class="app-row">
          <div class="app-info">
            <span class="app-label">{name}</span>
          </div>
          <div class="app-actions">
            <IconButton
              variant="ghost"
              size="small"
              label={i18n.t('richStatus.unhideGame', { name })}
              onclick={() => unhideGame(name)}
            >
              <TrashIcon />
            </IconButton>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .rich-status-panel {
    padding: var(--space-150) var(--space-400) var(--space-300);
  }

  .status-section {
    display: grid;
    gap: var(--space-200);
  }

  .status-section h3,
  .apps-header h3 {
    font-size: var(--font-size-body);
    font-weight: var(--font-weight-600);
    margin: 0;
  }

  .detected-actions {
    display: flex;
    justify-content: flex-end;
  }

  .picker-row,
  .manual-row {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-200);
  }

  .picker-select {
    flex: 1 1 12rem;
    min-inline-size: 0;
  }

  .manual-row :global(.text-input-root),
  .manual-row :global(input) {
    flex: 1 1 9rem;
  }

  .apps-list {
    display: grid;
    gap: var(--space-100);
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .app-row {
    align-items: center;
    background: var(--surface-container-low);
    border: var(--border-width) solid var(--bg-container-line);
    border-radius: var(--radii-300);
    display: flex;
    gap: var(--space-200);
    justify-content: space-between;
    padding: var(--space-150) var(--space-200);
  }

  .app-info {
    display: grid;
    min-inline-size: 0;
  }

  .app-label {
    font-size: var(--font-size-body);
    font-weight: var(--font-weight-medium);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .app-exe {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .app-actions {
    align-items: center;
    display: flex;
    flex: none;
    gap: var(--space-150);
  }
</style>

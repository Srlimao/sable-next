<script lang="ts">
  import FadersHorizontalIcon from 'phosphor-svelte/lib/FadersHorizontalIcon';
  import MicrophoneIcon from 'phosphor-svelte/lib/MicrophoneIcon';
  import TimerIcon from 'phosphor-svelte/lib/TimerIcon';
  import WaveformIcon from 'phosphor-svelte/lib/WaveformIcon';
  import { i18n } from '#lib/i18n.js';
  import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import SettingsRow from '#lib/ui/primitives/SettingsRow.svelte';
  import Slider from '#lib/ui/primitives/Slider.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';
  import '#lib/ui/primitives/settings-row.css';

  import NoiseGateMeter from './NoiseGateMeter.svelte';
  import type { NoiseGateMeter as GateMeterReading } from './noise-gate-dsp';
  import { noiseGateSliderSpecs, resetNoiseGatePreferences } from './noise-gate.svelte';
  import { microphoneProcessing, supportsVoiceFilter } from './voice-filter';

  const IDLE_METER: GateMeterReading = {
    inputDb: -120,
    detectorDb: -120,
    gain: 1,
    state: 'closed',
  };

  const ICONS = {
    mic: MicrophoneIcon,
    wave: WaveformIcon,
    timer: TimerIcon,
    fader: FadersHorizontalIcon,
  } as const;

  const supported = supportsVoiceFilter();
  let monitoring = $state(false);
  let hearAudio = $state(false);
  let monitorDenied = $state(false);
  let meter = $state<GateMeterReading>(IDLE_METER);
  let disabled = $derived(!preferences.microphoneNoiseGate);
  let sliders = $derived(noiseGateSliderSpecs(i18n.t('settings.noiseGateRangeOff')));

  $effect(() => {
    if (!monitoring) return;
    const input = preferences.audioInputDevice;
    const outputDevice = preferences.audioOutputDevice;
    const processing = microphoneProcessing();
    const listen = hearAudio;
    let cancelled = false;
    let stop: (() => void) | null = null;
    void import('./input-meter')
      .then(({ startInputMeter }) =>
        cancelled
          ? null
          : startInputMeter(input, () => {}, {
              ...processing,
              outputDevice,
              hearAudio: listen,
              noiseGate: true,
              onGateMeter: (next) => {
                if (!cancelled) meter = next;
              },
            })
      )
      .then((dispose) => {
        if (cancelled) {
          dispose?.();
          return;
        }
        if (!dispose) {
          monitoring = false;
          monitorDenied = true;
          return;
        }
        monitorDenied = false;
        stop = dispose;
      });
    return () => {
      cancelled = true;
      stop?.();
      meter = IDLE_METER;
    };
  });
</script>

<div class="settings-form">
  {#if !supported}
    <Alert variant="info">{i18n.t('settings.noiseGateUnsupported')}</Alert>
  {:else}
    <ul class="settings-rows">
      <SettingsRow
        id="call-noise-gate"
        key="microphoneNoiseGate"
        title={i18n.t('settings.noiseGate')}
        description={i18n.t('settings.noiseGateHint')}
        control="call-noise-gate-switch"
      >
        {#snippet before()}<FadersHorizontalIcon aria-hidden="true" />{/snippet}
        <Switch
          id="call-noise-gate-switch"
          label={i18n.t('settings.noiseGate')}
          checked={preferences.microphoneNoiseGate}
          onCheckedChange={(checked) => setPreference('microphoneNoiseGate', checked)}
        />
      </SettingsRow>

      <li class="setting-row meter-panel">
        <NoiseGateMeter
          inputDb={meter.inputDb}
          detectorDb={meter.detectorDb}
          gain={meter.gain}
          gateState={meter.state}
          openDb={preferences.microphoneGateOpenDb}
          closeDb={preferences.microphoneGateCloseDb}
          active={monitoring}
          enabled={preferences.microphoneNoiseGate}
        />
        <div class="meter-actions">
          <Button
            variant={monitoring ? 'primary' : 'secondary'}
            size="small"
            aria-pressed={monitoring}
            onclick={() => (monitoring = !monitoring)}
          >
            {i18n.t(monitoring ? 'settings.noiseGateStopMonitor' : 'settings.noiseGateMonitor')}
          </Button>
          <Button
            variant={hearAudio ? 'primary' : 'ghost'}
            size="small"
            aria-pressed={hearAudio}
            onclick={() => (hearAudio = !hearAudio)}
          >
            {i18n.t('settings.noiseGateHearPlayback')}
          </Button>
          <Button variant="ghost" size="small" onclick={resetNoiseGatePreferences}>
            {i18n.t('settings.noiseGateReset')}
          </Button>
        </div>
        {#if monitorDenied}
          <p class="settings-description">{i18n.t('settings.noiseGateMonitorFailed')}</p>
        {/if}
      </li>

      {#each sliders as row (row.key)}
        {@const RowIcon = ICONS[row.icon]}
        <SettingsRow
          id={row.id}
          key={row.key}
          title={i18n.t(row.title)}
          description={row.description ? i18n.t(row.description) : undefined}
          {disabled}
          wide
        >
          {#snippet before()}<RowIcon aria-hidden="true" />{/snippet}
          <div class="range">
            <Slider
              {disabled}
              min={row.min}
              max={row.max}
              step={row.step}
              label={i18n.t(row.title)}
              value={row.value}
              oninput={row.oninput}
            />
            <span class="gate-reading">{row.reading}</span>
          </div>
        </SettingsRow>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .meter-panel {
    display: grid;
    gap: var(--space-200);
    padding: var(--space-200) var(--space-400);
  }

  .meter-actions {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-150);
  }

  .gate-reading {
    flex: none;
    font-size: var(--font-size-small);
    font-variant-numeric: tabular-nums;
    inline-size: 4.5rem;
    text-align: end;
  }
</style>

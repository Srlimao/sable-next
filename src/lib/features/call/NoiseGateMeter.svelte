<script lang="ts">
  import { untrack } from 'svelte';
  import { i18n } from '#lib/i18n.js';
  import StatusBadge from '#lib/ui/primitives/StatusBadge.svelte';
  import {
    NOISE_GATE_MIN_DB,
    dbToMeterPercent,
    formatGateDb,
    formatGateGainReduction,
  } from './noise-gate-dsp';

  interface Props {
    inputDb: number;
    detectorDb: number;
    gain: number;
    gateState: 'open' | 'hold' | 'closed';
    openDb: number;
    closeDb: number;
    active: boolean;
    enabled: boolean;
  }

  let { inputDb, detectorDb, gain, gateState, openDb, closeDb, active, enabled }: Props = $props();

  let peakDb = $state(NOISE_GATE_MIN_DB);
  let peakHeldAt = 0;

  $effect(() => {
    if (!active) {
      peakDb = NOISE_GATE_MIN_DB;
      peakHeldAt = 0;
      return;
    }
    const level = Math.max(inputDb, detectorDb);
    const now = performance.now();
    const currentPeak = untrack(() => peakDb);
    if (level >= currentPeak) {
      peakDb = level;
      peakHeldAt = now;
    } else if (now - peakHeldAt > 700) {
      peakDb = Math.max(level, currentPeak - 1.5);
    }
  });

  let signalPct = $derived(active ? dbToMeterPercent(inputDb) : 0);
  let detectorPct = $derived(active ? dbToMeterPercent(detectorDb) : 0);
  let peakPct = $derived(active ? dbToMeterPercent(peakDb) : 0);
  let openPct = $derived(dbToMeterPercent(openDb));
  let closePct = $derived(dbToMeterPercent(closeDb));
  let bandStart = $derived(Math.min(closePct, openPct));
  let bandWidth = $derived(Math.max(0, openPct - closePct));

  let badgeVariant = $derived<'neutral' | 'success' | 'warning'>(
    !active || !enabled
      ? 'neutral'
      : gateState === 'open'
        ? 'success'
        : gateState === 'hold'
          ? 'warning'
          : 'neutral'
  );
  let statusLabel = $derived(
    !active
      ? i18n.t('settings.noiseGateStateIdle')
      : !enabled
        ? i18n.t('settings.noiseGateStateBypass')
        : gateState === 'open'
          ? i18n.t('settings.noiseGateStateOpen')
          : gateState === 'hold'
            ? i18n.t('settings.noiseGateStateHold')
            : i18n.t('settings.noiseGateStateClosed')
  );
</script>

<div class="gate-meter-card">
  <div class="meter-header">
    <div class="status-group">
      <StatusBadge variant={badgeVariant} label={statusLabel} />
      <span class="readout">
        {i18n.t('settings.noiseGateInputLabel')}:
        <strong>{active ? formatGateDb(inputDb) : '—'}</strong>
      </span>
    </div>
    <span class="readout">
      {i18n.t('settings.noiseGateGainReduction')}:
      <strong>{active && enabled ? formatGateGainReduction(gain) : '0 dB'}</strong>
    </span>
  </div>

  <div
    class="meter-track"
    role="meter"
    aria-label={i18n.t('settings.noiseGateMeterLabel')}
    aria-valuemin={NOISE_GATE_MIN_DB}
    aria-valuemax={0}
    aria-valuenow={active ? Math.round(Math.max(NOISE_GATE_MIN_DB, detectorDb)) : NOISE_GATE_MIN_DB}
  >
    <div
      class="hysteresis-band"
      style:inset-inline-start="{bandStart}%"
      style:inline-size="{bandWidth}%"
    ></div>
    <div
      class={['signal-fill', enabled ? gateState : 'bypass']}
      style:inline-size="{signalPct}%"
    ></div>
    {#if active}
      <div class="detector-marker" style:inset-inline-start="{detectorPct}%"></div>
      <div class="peak-marker" style:inset-inline-start="{peakPct}%"></div>
    {/if}
    <div
      class="threshold-marker close"
      style:inset-inline-start="{closePct}%"
      title={i18n.t('settings.noiseGateCloseDb')}
    ></div>
    <div
      class="threshold-marker open"
      style:inset-inline-start="{openPct}%"
      title={i18n.t('settings.noiseGateOpenDb')}
    ></div>
  </div>

  <div class="scale" aria-hidden="true">
    <span>-80</span>
    <span>-60</span>
    <span>-40</span>
    <span>-20</span>
    <span>0 dB</span>
  </div>
</div>

<style>
  .gate-meter-card {
    background: var(--surface-container);
    border: var(--border-width) solid var(--bg-container-line);
    border-radius: var(--radius);
    display: grid;
    gap: var(--space-150);
    padding: var(--space-250) var(--space-300);
  }

  .meter-header {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-200);
    justify-content: space-between;
  }

  .status-group {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-200);
  }

  .readout {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    font-variant-numeric: tabular-nums;
  }

  .readout strong {
    color: var(--bg-on-container);
    font-weight: var(--font-weight-medium);
  }

  .meter-track {
    background: var(--bg-container);
    block-size: var(--space-400);
    border: var(--border-width) solid var(--bg-container-line);
    border-radius: var(--radii-300);
    overflow: hidden;
    position: relative;
  }

  .hysteresis-band {
    background: color-mix(in srgb, var(--primary-main) 18%, transparent);
    block-size: 100%;
    position: absolute;
  }

  .signal-fill {
    background: var(--surface-var-on-container);
    block-size: 100%;
    opacity: 0.72;
  }

  .signal-fill.open,
  .signal-fill.bypass {
    background: var(--success-main);
    opacity: 0.85;
  }

  .signal-fill.hold {
    background: var(--warn-main);
    opacity: 0.85;
  }

  .detector-marker {
    background: var(--bg-on-container);
    block-size: 100%;
    inline-size: 2px;
    opacity: 0.65;
    position: absolute;
    top: 0;
  }

  .peak-marker {
    background: var(--bg-on-container);
    block-size: 100%;
    inline-size: 2px;
    position: absolute;
    top: 0;
  }

  .threshold-marker {
    block-size: 100%;
    inline-size: 2px;
    position: absolute;
    top: 0;
  }

  .threshold-marker.close {
    background: var(--warn-main);
  }

  .threshold-marker.open {
    background: var(--primary-main);
  }

  .scale {
    color: var(--surface-var-on-container);
    display: flex;
    font-size: var(--font-size-small);
    font-variant-numeric: tabular-nums;
    justify-content: space-between;
  }
</style>

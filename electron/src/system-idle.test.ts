import { afterEach, describe, expect, it, vi } from 'vitest';

import { SystemIdleMonitor } from './system-idle';

describe('SystemIdleMonitor', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('tracks threshold crossings and deduplicates onChange emissions', () => {
    let idleSeconds = 299;
    const changes: boolean[] = [];
    const monitor = new SystemIdleMonitor({
      pollMs: 10_000,
      idleThresholdSeconds: 300,
      getIdleSeconds: () => idleSeconds,
      onChange: (idle) => changes.push(idle),
    });

    vi.useFakeTimers();
    monitor.start();
    expect(monitor.isIdle()).toBe(false);
    expect(changes).toEqual([]);

    idleSeconds = 300;
    vi.advanceTimersByTime(10_000);
    expect(monitor.isIdle()).toBe(true);
    expect(changes).toEqual([true]);

    idleSeconds = 400;
    vi.advanceTimersByTime(10_000);
    expect(changes).toEqual([true]);

    idleSeconds = 0;
    vi.advanceTimersByTime(10_000);
    expect(monitor.isIdle()).toBe(false);
    expect(changes).toEqual([true, false]);

    monitor.stop();
  });

  it('marks idle immediately on lock or suspend and clears on unlock/resume', () => {
    const changes: boolean[] = [];
    const monitor = new SystemIdleMonitor({
      idleThresholdSeconds: 300,
      getIdleSeconds: () => 5,
      onChange: (idle) => changes.push(idle),
    });

    monitor.setLocked(true);
    expect(monitor.isIdle()).toBe(true);
    monitor.setSuspended(true);
    expect(monitor.isIdle()).toBe(true);
    monitor.setLocked(false);
    expect(monitor.isIdle()).toBe(true);
    monitor.setSuspended(false);
    expect(monitor.isIdle()).toBe(false);
    expect(changes).toEqual([true, false]);
  });
});

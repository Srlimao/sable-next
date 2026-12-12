export const DEFAULT_IDLE_THRESHOLD_SECONDS = 300;
export const DEFAULT_IDLE_POLL_MS = 10_000;

export interface SystemIdleDeps {
  pollMs?: number;
  idleThresholdSeconds?: number;
  getIdleSeconds: () => number;
  onChange: (idle: boolean) => void;
}

export class SystemIdleMonitor {
  readonly #pollMs: number;
  readonly #idleThresholdSeconds: number;
  readonly #getIdleSeconds: () => number;
  readonly #onChange: (idle: boolean) => void;

  #locked = false;
  #suspended = false;
  #idle = false;
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(deps: SystemIdleDeps) {
    this.#pollMs = deps.pollMs ?? DEFAULT_IDLE_POLL_MS;
    this.#idleThresholdSeconds = deps.idleThresholdSeconds ?? DEFAULT_IDLE_THRESHOLD_SECONDS;
    this.#getIdleSeconds = deps.getIdleSeconds;
    this.#onChange = deps.onChange;
  }

  isIdle(): boolean {
    return this.#idle;
  }

  start(): void {
    this.tick();
    if (!this.#timer) {
      this.#timer = setInterval(() => {
        this.tick();
      }, this.#pollMs);
    }
  }

  stop(): void {
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
  }

  setLocked(locked: boolean): void {
    this.#locked = locked;
    this.tick();
  }

  setSuspended(suspended: boolean): void {
    this.#suspended = suspended;
    this.tick();
  }

  tick(): void {
    let idleSeconds = 0;
    try {
      idleSeconds = this.#getIdleSeconds();
    } catch {
      // Keep default 0 on query failure
    }
    const next = this.#locked || this.#suspended || idleSeconds >= this.#idleThresholdSeconds;
    if (next === this.#idle) return;
    this.#idle = next;
    this.#onChange(next);
  }
}

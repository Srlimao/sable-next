import { on } from 'svelte/events';
import { createSubscriber } from 'svelte/reactivity';

import { electronBridge } from './electron.js';

let pageShown = true;
let wasActive = true;
let inactiveSince = 0;
let resumedAt = Number.NEGATIVE_INFINITY;
const RESUME_GRACE_MS = 8000;
const MIN_INACTIVE_MS = 30000;

function isActive(): boolean {
  return pageShown && document.visibilityState === 'visible' && document.hasFocus();
}

function noteActivity(): void {
  const now = isActive();
  if (now === wasActive) return;
  const at = performance.now();
  if (now && at - inactiveSince >= MIN_INACTIVE_MS) resumedAt = at;
  else if (!now) inactiveSince = at;
  wasActive = now;
}

const subscribe = createSubscriber((notify) => {
  const update = (): void => {
    noteActivity();
    notify();
  };
  const hide = () => {
    pageShown = false;
    update();
  };
  const show = () => {
    pageShown = true;
    update();
  };
  const offs = [
    on(window, 'focus', update),
    on(window, 'blur', update),
    on(window, 'pagehide', hide),
    on(window, 'pageshow', show),
    on(document, 'visibilitychange', update),
    on(document, 'freeze', hide),
    on(document, 'resume', show),
  ];
  return () => {
    pageShown = true;
    for (const off of offs) off();
  };
});

const IDLE_AFTER_MS = 5 * 60_000;
let idle = false;
let lastInputAt = 0;

const subscribeIdle = createSubscriber((notify) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = (): void => {
    const quiet = performance.now() - lastInputAt;
    if (quiet < IDLE_AFTER_MS) {
      timer = setTimeout(check, IDLE_AFTER_MS - quiet);
      return;
    }
    idle = true;
    notify();
  };
  const input = (): void => {
    lastInputAt = performance.now();
    if (!idle) return;
    idle = false;
    notify();
    timer = setTimeout(check, IDLE_AFTER_MS);
  };
  lastInputAt = performance.now();
  timer = setTimeout(check, IDLE_AFTER_MS);
  const offs = [
    on(window, 'pointermove', input, { passive: true }),
    on(window, 'pointerdown', input, { passive: true }),
    on(window, 'keydown', input, { passive: true }),
    on(window, 'wheel', input, { passive: true }),
  ];
  return () => {
    clearTimeout(timer);
    idle = false;
    for (const off of offs) off();
  };
});

let away = false;

const subscribeAway = createSubscriber((notify) => {
  const bridge = electronBridge();
  if (bridge?.onSystemIdleChanged) {
    let active = true;
    const setAway = (next: boolean): void => {
      if (!active || next === away) return;
      away = next;
      notify();
    };
    const clearAway = (): void => {
      setAway(false);
    };
    const offIdle = bridge.onSystemIdleChanged(setAway);
    void bridge.getSystemIdle?.().then(setAway, () => {});
    const offs = [
      on(window, 'pointerdown', clearAway, { passive: true }),
      on(window, 'keydown', clearAway, { passive: true }),
    ];
    return () => {
      active = false;
      away = false;
      offIdle();
      for (const off of offs) off();
    };
  }

  let inputTimer: ReturnType<typeof setTimeout> | undefined;
  let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
  let inputIdle = false;
  let hiddenAway = false;
  let lastInputAt = performance.now();

  const recompute = (): void => {
    const next = inputIdle || hiddenAway;
    if (next === away) return;
    away = next;
    notify();
  };

  const checkInput = (): void => {
    const quiet = performance.now() - lastInputAt;
    if (quiet < IDLE_AFTER_MS) {
      inputTimer = setTimeout(checkInput, IDLE_AFTER_MS - quiet);
      return;
    }
    inputIdle = true;
    recompute();
  };

  const onInput = (): void => {
    lastInputAt = performance.now();
    if (!inputIdle && !hiddenAway) return;
    inputIdle = false;
    hiddenAway = false;
    clearTimeout(inputTimer);
    inputTimer = setTimeout(checkInput, IDLE_AFTER_MS);
    recompute();
  };

  const onVisibility = (): void => {
    clearTimeout(hiddenTimer);
    hiddenTimer = undefined;
    if (document.visibilityState === 'visible') {
      hiddenAway = false;
      recompute();
      return;
    }
    hiddenTimer = setTimeout(() => {
      hiddenAway = true;
      recompute();
    }, IDLE_AFTER_MS);
  };

  inputTimer = setTimeout(checkInput, IDLE_AFTER_MS);
  if (document.visibilityState !== 'visible') onVisibility();
  const offs = [
    on(window, 'pointermove', onInput, { passive: true }),
    on(window, 'pointerdown', onInput, { passive: true }),
    on(window, 'keydown', onInput, { passive: true }),
    on(window, 'wheel', onInput, { passive: true }),
    on(document, 'visibilitychange', onVisibility),
  ];
  return () => {
    clearTimeout(inputTimer);
    clearTimeout(hiddenTimer);
    away = false;
    for (const off of offs) off();
  };
});

export const windowActivity = {
  get visible(): boolean {
    subscribe();
    return pageShown && document.visibilityState === 'visible';
  },

  get active(): boolean {
    subscribe();
    return isActive();
  },

  get idle(): boolean {
    subscribeIdle();
    return idle;
  },

  get away(): boolean {
    subscribeAway();
    return away;
  },

  get recentlyResumed(): boolean {
    return performance.now() - resumedAt < RESUME_GRACE_MS;
  },
};

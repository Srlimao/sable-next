import type { CoreClient } from '#lib/core/client.svelte.js';
import { electronBridge } from '#lib/platform/electron.js';
import {
  parseRichStatusCustomApps,
  parseRichStatusHiddenGames,
  type RichActivity,
} from '#lib/platform/rich-status-types.js';
import { ACTIVITY_PROFILE_FIELD } from '#lib/profile/fields.js';
import { ownPresence } from '#lib/rooms/presence-override.svelte.js';
import { preferences } from '#lib/settings/preferences.svelte.js';

import { serializeActivityProfileField } from '#lib/rooms/rich-activity.js';

class RichStatusState {
  detected = $state.raw<RichActivity | null>(null);

  active = $derived.by(() => {
    if (!preferences.sendPresence || !preferences.richPresenceEnabled) return null;
    if (ownPresence() === 'offline') return null;
    return this.detected;
  });
}

export const richStatus = new RichStatusState();

export function registerDesktopRichStatus(core: CoreClient): () => void {
  const bridge = electronBridge();
  if (!bridge?.richStatusAvailable || !bridge.updateRichStatusConfig) {
    return () => {};
  }

  let hasWrittenProfileActivity = false;
  let lastSerializedKey = 'null';

  return $effect.root(() => {
    const offChanged = bridge.onRichStatusChanged?.((activity) => {
      richStatus.detected = activity;
    });

    void bridge.getRichStatus?.().then(
      (activity) => {
        richStatus.detected = activity;
      },
      (error: unknown) => {
        console.debug('[sable rich-status] initial status unavailable', error);
      }
    );

    $effect(() => {
      const enabled =
        preferences.sendPresence &&
        preferences.richPresenceEnabled &&
        ownPresence() !== 'offline';
      bridge.updateRichStatusConfig?.({
        enabled,
        customApps: parseRichStatusCustomApps(preferences.richPresenceCustomApps),
        hiddenGames: parseRichStatusHiddenGames(preferences.richPresenceHiddenGames),
      });
    });

    $effect(() => {
      void core.accountRevision;
      if (core.status !== 'ready') return;
      const payload = serializeActivityProfileField(richStatus.active);
      const nextKey = JSON.stringify(payload);
      if (nextKey === lastSerializedKey) return;
      if (payload === null && !hasWrittenProfileActivity) return;

      lastSerializedKey = nextKey;
      hasWrittenProfileActivity = true;
      void core.setProfileField(ACTIVITY_PROFILE_FIELD, payload).catch((error: unknown) => {
        console.debug('[sable rich-status] profile activity field not updated', error);
      });
    });

    return () => {
      offChanged?.();
      richStatus.detected = null;
    };
  });
}

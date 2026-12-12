import type { PresenceView } from '#src/generated/protocol';

export const PRESENCE_KEEPALIVE_MS = 120_000;

export interface OutgoingPresenceInput {
  sendPresence: boolean;
  revised: boolean;
  manualPresence: PresenceView;
  manualStatusMessage: string;
  activityStatusMessage: string | null;
  away: boolean;
  inCall: boolean;
}

export interface OutgoingPresence {
  presence: PresenceView;
  statusMessage: string | null;
  needsKeepalive: boolean;
}

export function resolveOutgoingPresence(input: OutgoingPresenceInput): OutgoingPresence {
  if (!input.sendPresence) {
    return {
      presence: 'offline',
      statusMessage: null,
      needsKeepalive: false,
    };
  }

  const picked = input.revised ? 'online' : input.manualPresence;
  const isAway =
    picked === 'online' && input.away && input.activityStatusMessage === null && !input.inCall;
  const presence: PresenceView = isAway ? 'unavailable' : picked;
  const trimmedManual = input.manualStatusMessage.trim();
  const statusMessage =
    picked === 'offline'
      ? null
      : (input.activityStatusMessage ?? (!input.revised && trimmedManual ? trimmedManual : null));

  return {
    presence,
    statusMessage,
    needsKeepalive: presence === 'online',
  };
}

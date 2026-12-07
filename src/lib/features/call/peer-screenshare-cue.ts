import type { CallParticipant } from './call-transport.js';

export class PeerScreenshareCue {
  #roomId: string | null = null;
  #knownTrackKeys: Set<string> | null = null;

  update(active: boolean, roomId: string | null, participants: readonly CallParticipant[]): boolean {
    if (!active || roomId === null) {
      this.#roomId = null;
      this.#knownTrackKeys = null;
      return false;
    }

    const current = new Set<string>();
    for (const participant of participants) {
      if (participant.local === true) continue;
      const share = participant.screenShare;
      if (share !== undefined && !share.muted) {
        current.add(`${participant.backendId ?? 'legacy'}:${participant.identity}:${share.id}`);
      }
    }

    if (this.#knownTrackKeys === null || this.#roomId !== roomId) {
      this.#roomId = roomId;
      this.#knownTrackKeys = current;
      return false;
    }

    let started = false;
    for (const key of current) {
      if (!this.#knownTrackKeys.has(key)) {
        started = true;
        break;
      }
    }
    this.#knownTrackKeys = current;
    return started;
  }
}

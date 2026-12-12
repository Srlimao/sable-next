import { describe, expect, it } from 'vitest';

import { ACTIVITY_PROFILE_FIELD } from '#lib/profile/fields.js';

import {
  activityEyebrowKey,
  activityVerbKey,
  formatActivityStatusMessage,
  formatElapsedActivity,
  parseActivityFromStatusMessage,
  parseActivityProfileField,
  resolveUserActivity,
  serializeActivityProfileField,
} from './rich-activity.js';

describe('activity-wire', () => {
  it('formats and parses status messages across activity kinds', () => {
    const status = formatActivityStatusMessage({
      kind: 'playing',
      name: 'Path of Exile 2',
      details: 'Act 3',
    });
    expect(status).toBe('Playing Path of Exile 2 — Act 3');
    expect(parseActivityFromStatusMessage(status)).toEqual({
      kind: 'playing',
      name: 'Path of Exile 2',
      details: 'Act 3',
      source: 'detected',
      steamAppId: 2694490,
      startedAt: null,
    });

    expect(parseActivityFromStatusMessage('Listening to Spotify')).toEqual(
      expect.objectContaining({ kind: 'listening', name: 'Spotify', details: null })
    );
    expect(parseActivityFromStatusMessage('Watching Twitch')).toEqual(
      expect.objectContaining({ kind: 'watching', name: 'Twitch' })
    );
    expect(parseActivityFromStatusMessage('Streaming VALORANT')).toEqual(
      expect.objectContaining({ kind: 'streaming', name: 'VALORANT' })
    );
    expect(parseActivityFromStatusMessage('Competing in Counter-Strike 2')).toEqual(
      expect.objectContaining({ kind: 'competing', name: 'Counter-Strike 2', steamAppId: 730 })
    );
    expect(parseActivityFromStatusMessage('In a meeting')).toBeNull();
  });

  it('serializes and parses moe.sable.app.activity profile payloads', () => {
    const payload = serializeActivityProfileField({
      kind: 'playing',
      name: 'ELDEN RING',
      source: 'steam',
      steamAppId: 1245620,
      startedAt: 1700000000123.9,
    });
    expect(payload).toEqual({
      type: 'playing',
      name: 'ELDEN RING',
      source: 'steam',
      steam_app_id: 1245620,
      started_at: 1700000000123,
    });

    const parsed = parseActivityProfileField([
      { key: ACTIVITY_PROFILE_FIELD, value: JSON.stringify(payload) },
    ]);
    expect(parsed).toEqual({
      kind: 'playing',
      name: 'ELDEN RING',
      details: null,
      source: 'steam',
      steamAppId: 1245620,
      startedAt: 1700000000123,
    });
    expect(parseActivityProfileField([{ key: ACTIVITY_PROFILE_FIELD, value: '{bad' }])).toBeNull();
  });

  it('guards against stale profile activity when offline or presence differs', () => {
    const profile = {
      extra: [
        {
          key: ACTIVITY_PROFILE_FIELD,
          value: JSON.stringify({
            type: 'playing',
            name: 'Counter-Strike 2',
            source: 'steam',
            steam_app_id: 730,
            started_at: 5000,
          }),
        },
      ],
    };

    expect(
      resolveUserActivity({
        userId: '@friend:example.org',
        profile,
        presence: {
          presence: 'offline',
          statusMessage: 'Playing Counter-Strike 2',
          activityStartedAt: 4000,
        },
      })
    ).toBeNull();

    expect(
      resolveUserActivity({
        userId: '@friend:example.org',
        profile,
        presence: {
          presence: 'online',
          statusMessage: 'Custom status',
          activityStartedAt: null,
        },
      })
    ).toBeNull();

    expect(
      resolveUserActivity({
        userId: '@friend:example.org',
        profile,
        presence: {
          presence: 'online',
          statusMessage: 'Playing Counter-Strike 2',
          activityStartedAt: 4000,
        },
      })
    ).toEqual({
      kind: 'playing',
      name: 'Counter-Strike 2',
      details: null,
      source: 'steam',
      steamAppId: 730,
      startedAt: 5000,
    });
  });

  it('prefers localActivity for self and formats elapsed time', () => {
    const local = { kind: 'playing' as const, name: 'Balatro', steamAppId: 2379780, startedAt: 1000 };
    expect(
      resolveUserActivity({
        userId: '@me:example.org',
        profile: null,
        presence: null,
        selfUserId: '@me:example.org',
        localActivity: local,
      })
    ).toEqual(local);

    expect(formatElapsedActivity(1000, 65_000)).toBe('01:04');
    expect(formatElapsedActivity(1000, 3_665_000)).toBe('1:01:04');
    expect(formatElapsedActivity(5000, 1000)).toBeNull();
    expect(activityVerbKey('playing')).toBe('richStatus.verb.playing');
    expect(activityEyebrowKey(local)).toBe('richStatus.eyebrow.playingSteam');
    expect(activityEyebrowKey({ kind: 'playing', name: 'VALORANT' })).toBe(
      'richStatus.eyebrow.playing'
    );
  });
});

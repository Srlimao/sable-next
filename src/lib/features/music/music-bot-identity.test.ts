import { afterEach, describe, expect, test } from 'vitest';

import {
  clearRememberedMusicBots,
  defaultMusicBotUserId,
  isMusicBotUserId,
  rememberMusicBotUserId,
} from './music-bot-identity.js';

describe('music-bot-identity', () => {
  afterEach(() => {
    clearRememberedMusicBots();
  });

  test('derives default @music:<server> user id from own Matrix ID', () => {
    expect(defaultMusicBotUserId('@alice:dunhas.com')).toBe('@music:dunhas.com');
    expect(defaultMusicBotUserId('@alice:matrix.org:8448')).toBe('@music:matrix.org:8448');
    expect(defaultMusicBotUserId('invalid')).toBeNull();
    expect(defaultMusicBotUserId(null)).toBeNull();
  });

  test('matches explicit, default, and remembered bot user IDs without matching humans', () => {
    expect(isMusicBotUserId('@music:dunhas.com', null, '@alice:dunhas.com')).toBe(true);
    expect(isMusicBotUserId('@alice:dunhas.com', null, '@alice:dunhas.com')).toBe(false);
    expect(isMusicBotUserId('@dj:dunhas.com', '@dj:dunhas.com', '@alice:dunhas.com')).toBe(true);

    rememberMusicBotUserId('@custom-bot:dunhas.com');
    expect(isMusicBotUserId('@custom-bot:dunhas.com')).toBe(true);
    expect(isMusicBotUserId('@bob:dunhas.com')).toBe(false);
  });
});

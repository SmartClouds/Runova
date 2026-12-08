import { describe, expect, it } from 'vitest';
import {
  checkSshSignInSettings,
  SSH_SIGN_IN_LIMITS,
  trustedFromText,
  trustedToText,
} from './sshSignInValidation';

/**
 * The SSH sign-in settings (T033), checked with the core's limits before anything is sent: when a
 * sign-in tells the owner, the trusted addresses and networks, and the days sign-ins are kept.
 */

describe('checkSshSignInSettings', () => {
  it('takes every policy, a short trusted list and the days in range', () => {
    for (const notify of ['newPlaces', 'every', 'never'] as const) {
      expect(
        checkSshSignInSettings({
          notify,
          trusted: ['203.0.113.0/24', '2001:db8::/32'],
          keepDays: 90,
        }),
      ).toEqual([]);
    }
  });

  it('refuses days kept outside 7 to 365', () => {
    expect(checkSshSignInSettings({ notify: 'every', trusted: [], keepDays: 6 })).toEqual([
      'Keep sign-ins for 7 to 365 days.',
    ]);
    expect(checkSshSignInSettings({ notify: 'every', trusted: [], keepDays: 365.5 })).toEqual([
      'Keep sign-ins for 7 to 365 days.',
    ]);
  });

  it('names each trusted entry that is not an address or a network', () => {
    expect(
      checkSshSignInSettings({ notify: 'never', trusted: ['office', '10.0.0.0/33'], keepDays: 30 }),
    ).toEqual([
      "'office' is not an address or a network like 203.0.113.0/24.",
      "'10.0.0.0/33' is not an address or a network like 203.0.113.0/24.",
    ]);
  });

  it('refuses more trusted entries than the core keeps', () => {
    const trusted = Array.from(
      { length: SSH_SIGN_IN_LIMITS.maxTrusted + 1 },
      (_, i) => `10.0.${i}.0/24`,
    );

    expect(checkSshSignInSettings({ notify: 'every', trusted, keepDays: 30 })).toEqual([
      'The trusted list holds at most 100 entries.',
    ]);
  });

  it('refuses a policy it does not know', () => {
    expect(
      checkSshSignInSettings({ notify: 'sometimes' as 'every', trusted: [], keepDays: 30 }),
    ).toHaveLength(1);
  });
});

describe('trusted list text', () => {
  it('reads one entry a line or comma separated, trimmed, without blanks or repeats', () => {
    expect(
      trustedFromText(' 203.0.113.0/24\n\n2001:DB8::/32, 192.0.2.7 ,203.0.113.0/24\r\n'),
    ).toEqual(['203.0.113.0/24', '2001:db8::/32', '192.0.2.7']);
  });

  it('writes one entry a line', () => {
    expect(trustedToText(['203.0.113.0/24', '192.0.2.7'])).toBe('203.0.113.0/24\n192.0.2.7');
  });
});

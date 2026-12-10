import { describe, expect, it } from 'vitest';
import type {
  AttackSettings,
  AutoBlockSettings,
  TrafficSettings,
} from './protocol/generated/Runova.ServerCore.Contracts';
import {
  ATTACK_KINDS,
  attackKindLabel,
  attackKindOf,
  checkAttackSettings,
  checkAutoBlock,
  checkNetwork,
  checkTrafficSettings,
  checkTrapPath,
  DEFAULT_THRESHOLDS,
  isTimeZone,
  TRAFFIC_LIMITS,
} from './trafficValidation';

const SETTINGS: TrafficSettings = {
  enabled: true,
  countries: true,
  excludedSites: ['blog'],
  hourlyRetentionDays: 90,
  dailyRetentionDays: 730,
  timeZone: 'Europe/Berlin',
  readExistingLogs: false,
};

const ATTACKS: AttackSettings = {
  enabled: true,
  thresholds: { ...DEFAULT_THRESHOLDS },
  allowlist: ['203.0.113.7', '10.0.0.0/8', '2001:db8::/32'],
  eventRetentionDays: 30,
};

const AUTO: AutoBlockSettings = { enabled: true, kinds: ['scan'], minutes: 60, maxBlocked: 1000 };

describe('checkNetwork', () => {
  it('takes an address or a range, trimmed', () => {
    expect(checkNetwork(' 203.0.113.7 ')).toEqual({ ok: true, value: '203.0.113.7' });
    expect(checkNetwork('10.0.0.0/8')).toEqual({ ok: true, value: '10.0.0.0/8' });
    expect(checkNetwork('2001:db8::1')).toEqual({ ok: true, value: '2001:db8::1' });
    expect(checkNetwork('2001:DB8::/32')).toEqual({ ok: true, value: '2001:db8::/32' });
    expect(checkNetwork('::1')).toEqual({ ok: true, value: '::1' });
  });

  it('refuses anything else, saying what it wants', () => {
    for (const bad of [
      '',
      'example.com',
      '300.1.1.1',
      '1.2.3',
      '10.0.0.0/33',
      '::1/129',
      '1::2::3',
      '1.2.3.4/',
    ]) {
      const result = checkNetwork(bad);
      expect(result.ok, bad).toBe(false);
      if (!result.ok) expect(result.reason).toMatch(/address/);
    }
  });
});

describe('isTimeZone', () => {
  it('knows IANA names and nothing else', () => {
    expect(isTimeZone('Europe/Berlin')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
    expect(isTimeZone('')).toBe(false);
  });
});

describe('checkTrafficSettings', () => {
  it('passes settings within the core limits', () => {
    expect(checkTrafficSettings(SETTINGS)).toEqual([]);
  });

  it('names each limit that is broken', () => {
    expect(
      checkTrafficSettings({
        ...SETTINGS,
        hourlyRetentionDays: 6,
        dailyRetentionDays: 2000,
        timeZone: 'Nowhere/Land',
      }),
    ).toEqual([
      'Keep hourly figures for 7 to 365 days.',
      'Keep daily figures for 30 to 1825 days.',
      'Pick a time zone from the list.',
    ]);
    expect(checkTrafficSettings({ ...SETTINGS, hourlyRetentionDays: 7.5 })).toEqual([
      'Keep hourly figures for 7 to 365 days.',
    ]);
  });

  it('refuses a site id that is not one and too many of them', () => {
    expect(checkTrafficSettings({ ...SETTINGS, excludedSites: ['Bad Id'] })).toEqual([
      'Bad Id is not a site.',
    ]);
    const many = Array.from({ length: TRAFFIC_LIMITS.maxExcludedSites + 1 }, (_, i) => `s${i}`);
    expect(checkTrafficSettings({ ...SETTINGS, excludedSites: many })).toEqual([
      `Leave out at most ${TRAFFIC_LIMITS.maxExcludedSites} sites.`,
    ]);
  });
});

describe('checkAttackSettings', () => {
  it('passes the defaults', () => {
    expect(checkAttackSettings(ATTACKS)).toEqual([]);
  });

  it('wants every threshold a positive whole number within reason', () => {
    expect(
      checkAttackSettings({
        ...ATTACKS,
        thresholds: { ...DEFAULT_THRESHOLDS, scanProbes: 0, floodRequestsPerMinute: -3 },
      }),
    ).toEqual([
      'Probe paths must be a whole number from 3 to 10000.',
      'Requests a minute must be a whole number from 60 to 1000000.',
    ]);
    expect(
      checkAttackSettings({
        ...ATTACKS,
        thresholds: { ...DEFAULT_THRESHOLDS, scanWindowMinutes: 61, injectionHits: 1 },
      }),
    ).toEqual(['The scan window must be a whole number from 1 to 60.']);
    expect(
      checkAttackSettings({
        ...ATTACKS,
        thresholds: { ...DEFAULT_THRESHOLDS, shellAttempts: 0, shellWindowMinutes: 61 },
      }),
    ).toEqual([
      'Web shell attempts must be a whole number from 1 to 10000.',
      'The web shell window must be a whole number from 1 to 60.',
    ]);
  });

  it('checks the allowlist and the event retention', () => {
    expect(
      checkAttackSettings({ ...ATTACKS, allowlist: ['nope'], eventRetentionDays: 400 }),
    ).toEqual([
      'nope: write an address such as 203.0.113.7 or a range such as 10.0.0.0/8.',
      'Keep attack events for 7 to 365 days.',
    ]);
    const many = Array.from(
      { length: TRAFFIC_LIMITS.maxAllowlist + 1 },
      (_, i) => `10.0.${i >> 8}.${i & 255}`,
    );
    expect(checkAttackSettings({ ...ATTACKS, allowlist: many })).toEqual([
      `The allowlist takes at most ${TRAFFIC_LIMITS.maxAllowlist} entries.`,
    ]);
  });
});

describe('checkAutoBlock', () => {
  it('checks the ladder too (T034)', () => {
    expect(checkAutoBlock({ ...AUTO, steps: [60, 1440, 0], lookbackDays: 30 })).toEqual([]);
    expect(checkAutoBlock({ ...AUTO, steps: [0, 60], lookbackDays: 30 })).toEqual([
      'Only the last step can block for good.',
    ]);
    expect(checkAutoBlock({ ...AUTO, steps: [60], lookbackDays: 0 })).toEqual([
      'Count earlier blocks over 1 to 365 days.',
    ]);
  });

  it('passes a sound setup, and anything when it is off', () => {
    expect(checkAutoBlock(AUTO)).toEqual([]);
    expect(checkAutoBlock({ ...AUTO, minutes: 0 })).toEqual([]);
    expect(checkAutoBlock({ enabled: false, kinds: [], minutes: 60, maxBlocked: 1000 })).toEqual(
      [],
    );
  });

  it('wants a kind, a sane length and a cap up to 1000', () => {
    expect(checkAutoBlock({ ...AUTO, kinds: [] })).toEqual([
      'Pick at least one kind of attack to block.',
    ]);
    expect(checkAutoBlock({ ...AUTO, maxBlocked: 100_000 })).toEqual([]);
    expect(checkAutoBlock({ ...AUTO, minutes: -1, maxBlocked: 100_001 })).toEqual([
      'Block for 0 (for good) to 525600 minutes.',
      'Cap blocked addresses at 1 to 100000.',
    ]);
    expect(checkAutoBlock({ ...AUTO, kinds: ['scan', 'nope' as never] })).toEqual([
      'nope is not a kind of attack.',
    ]);
  });
});

describe('ATTACK_KINDS', () => {
  it('names every kind the core knows', () => {
    expect(ATTACK_KINDS.map((kind) => kind.value)).toEqual([
      'scan',
      'bruteForce',
      'flood',
      'injection',
      'shell',
      'trap',
      'firewall',
    ]);
    expect(attackKindLabel('bruteForce')).toBe('Password guessing');
    expect(attackKindLabel('shell')).toBe('Shell upload attempts');
    expect(attackKindLabel('trap')).toBe('Trap paths');
    expect(attackKindOf('trap')).toBe('trap');
    expect(attackKindLabel('firewall')).toBe('Firewall for requests');
    expect(attackKindOf('firewall')).toBe('firewall');
  });

  it('reads an attack kind from an address, and nothing else (T030)', () => {
    expect(attackKindOf('shell')).toBe('shell');
    expect(attackKindOf('scan')).toBe('scan');
    expect(attackKindOf('toString')).toBeUndefined();
    expect(attackKindOf('')).toBeUndefined();
    expect(attackKindOf(null)).toBeUndefined();
  });

  it('starts web shell attempts at the core default of 5 in 10 minutes', () => {
    expect(DEFAULT_THRESHOLDS).toMatchObject({ shellAttempts: 5, shellWindowMinutes: 10 });
  });
});

describe('checkTrapPath (T035)', () => {
  it('stores a path the way the core matches it', () => {
    expect(checkTrapPath(' /Secret-Admin/ ')).toEqual({ ok: true, value: '/secret-admin' });
    expect(checkTrapPath('//a/./b/../c')).toEqual({ ok: true, value: '/a/c' });
    expect(checkTrapPath('/%77p-login.php')).toEqual({ ok: true, value: '/wp-login.php' });
    expect(checkTrapPath('/100%')).toEqual({ ok: true, value: '/100%' });
  });

  it('says what is wrong with a path that cannot be a trap, as the core does', () => {
    const problem = (path: string) => {
      const result = checkTrapPath(path);
      return result.ok ? null : result.reason;
    };
    expect(problem('')).toBe('Write a path that starts with /.');
    expect(problem('wp-login.php')).toBe('Write a path that starts with /.');
    expect(problem(`/${'a'.repeat(200)}`)).toBe('Keep the path to 200 characters.');
    expect(problem('/a?b=1')).toBe('Leave out the query (after ?). A trap matches the path only.');
    expect(problem('/a#top')).toBe('Leave out the part after #. Browsers never send it.');
    expect(problem('/a b')).toBe('A path cannot hold spaces or control characters.');
    expect(problem('/./')).toBe('A trap on / would catch every visitor. Name a path under it.');
  });
});

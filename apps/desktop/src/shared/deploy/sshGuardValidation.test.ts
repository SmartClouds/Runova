import { describe, expect, it } from 'vitest';
import { checkSshAddress, checkSshGuardSettings, SSH_GUARD_LIMITS } from './sshGuardValidation';

describe('checkSshAddress', () => {
  it.each(['198.51.100.24', ' 198.51.100.24 ', '2001:db8:1:2::99', '2001:DB8::1'])(
    'takes a single address: %s',
    (text) => {
      const result = checkSshAddress(text);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.value).toBe(text.trim().toLowerCase());
    },
  );

  it.each([
    '',
    '198.51.100.0/24',
    '198.51.100.24; reboot',
    '-198.51.100.24',
    '198.51.100.24 comment x',
    "'; DROP TABLE SshBlocks; --",
    'example.com',
    '256.1.1.1',
  ])('refuses anything but one address: %j', (text) => {
    expect(checkSshAddress(text).ok).toBe(false);
  });
});

describe('checkSshGuardSettings', () => {
  const good = { enabled: true, attempts: 10, windowMinutes: 10, blockMinutes: 60 };

  it('takes the defaults and the limits', () => {
    expect(checkSshGuardSettings(good)).toEqual([]);
    expect(
      checkSshGuardSettings({
        enabled: false,
        attempts: SSH_GUARD_LIMITS.attempts[1],
        windowMinutes: SSH_GUARD_LIMITS.windowMinutes[1],
        blockMinutes: SSH_GUARD_LIMITS.blockMinutes[1],
      }),
    ).toEqual([]);
  });

  it.each([
    [{ attempts: 2 }, 'Flag an address after 3 to 100 wrong passwords.'],
    [{ attempts: 10.5 }, 'Flag an address after 3 to 100 wrong passwords.'],
    [{ windowMinutes: 0 }, 'Count wrong passwords over 1 to 1440 minutes.'],
    [{ blockMinutes: 43_201 }, 'A block lasts 1 to 43200 minutes (30 days).'],
  ])('says what is out of range: %j', (change, problem) => {
    expect(checkSshGuardSettings({ ...good, ...change })).toEqual([problem]);
  });
});

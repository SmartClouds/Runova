import type { SaveSshGuardSettingsRequest } from './protocol/generated/Runova.ServerCore.Contracts';
import { IPV4, isIpv6, type NetworkCheck } from './trafficValidation';

/**
 * The SSH guard's settings and addresses (T031), checked with the core's own limits so the form
 * can say what is wrong before anything is sent. The core checks them again.
 */

export const SSH_GUARD_LIMITS = {
  attempts: [3, 100],
  windowMinutes: [1, 1440],
  blockMinutes: [1, 43_200],
} as const;

export const SSH_GUARD_DEFAULTS: SaveSshGuardSettingsRequest = {
  enabled: true,
  attempts: 10,
  windowMinutes: 10,
  blockMinutes: 60,
};

function whole(value: number, [min, max]: readonly [number, number]): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

/** One IPv4 or IPv6 address, trimmed and in lower case. An IPv6 address blocks its whole /64. */
export function checkSshAddress(text: string): NetworkCheck {
  const value = text.trim().toLowerCase();
  const ok =
    value.length > 0 &&
    value.length <= 45 &&
    (IPV4.test(value) || (value.includes(':') && isIpv6(value)));
  return ok
    ? { ok: true, value }
    : {
        ok: false,
        reason: 'That is not an address. Write one such as 203.0.113.7 or 2001:db8::7.',
      };
}

export function checkSshGuardSettings(settings: SaveSshGuardSettingsRequest): string[] {
  const problems: string[] = [];
  const { attempts, windowMinutes, blockMinutes } = SSH_GUARD_LIMITS;
  if (!whole(settings.attempts, attempts)) {
    problems.push(`Flag an address after ${attempts[0]} to ${attempts[1]} wrong passwords.`);
  }
  if (!whole(settings.windowMinutes, windowMinutes)) {
    problems.push(`Count wrong passwords over ${windowMinutes[0]} to ${windowMinutes[1]} minutes.`);
  }
  if (!whole(settings.blockMinutes, blockMinutes)) {
    problems.push(`A block lasts ${blockMinutes[0]} to ${blockMinutes[1]} minutes (30 days).`);
  }
  return problems;
}

import type {
  SaveSshSignInSettingsRequest,
  SshSignInNotify,
} from './protocol/generated/Runova.ServerCore.Contracts';
import { checkNetwork } from './trafficValidation';

/**
 * The SSH sign-in settings (T033), checked with the core's own limits so the form can say what is
 * wrong before anything is sent. The core checks them again.
 */

export const SSH_SIGN_IN_LIMITS = {
  keepDays: [7, 365],
  maxTrusted: 100,
} as const;

export const SSH_SIGN_IN_NOTIFY: ReadonlyArray<{
  value: SshSignInNotify;
  label: string;
  hint: string;
}> = [
  {
    value: 'newPlaces',
    label: 'Only from new places',
    hint: 'A warning when someone signs in from a country or network that user never used.',
  },
  {
    value: 'every',
    label: 'Every sign-in',
    hint: 'A warning from a new place, and a note for every other sign-in.',
  },
  {
    value: 'never',
    label: 'Never',
    hint: 'Sign-ins are still listed here, but nobody is told.',
  },
];

export function checkSshSignInSettings(settings: SaveSshSignInSettingsRequest): string[] {
  const problems: string[] = [];
  if (!SSH_SIGN_IN_NOTIFY.some((option) => option.value === settings.notify)) {
    problems.push('Choose when sign-ins tell you: every sign-in, only from new places, or never.');
  }
  const [min, max] = SSH_SIGN_IN_LIMITS.keepDays;
  if (!Number.isInteger(settings.keepDays) || settings.keepDays < min || settings.keepDays > max) {
    problems.push(`Keep sign-ins for ${min} to ${max} days.`);
  }
  if (settings.trusted.length > SSH_SIGN_IN_LIMITS.maxTrusted) {
    problems.push(`The trusted list holds at most ${SSH_SIGN_IN_LIMITS.maxTrusted} entries.`);
  } else {
    for (const entry of settings.trusted) {
      if (!checkNetwork(entry).ok) {
        problems.push(`'${entry}' is not an address or a network like 203.0.113.0/24.`);
      }
    }
  }
  return problems;
}

/** The trusted list as typed: one entry a line (commas work too), trimmed, in lower case, each once. */
export function trustedFromText(text: string): string[] {
  const entries = text
    .split(/[\n,]/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
  return [...new Set(entries)];
}

export function trustedToText(trusted: readonly string[]): string {
  return trusted.join('\n');
}

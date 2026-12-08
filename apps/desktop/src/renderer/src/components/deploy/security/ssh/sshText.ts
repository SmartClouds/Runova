/** Words the SSH guard's card and dialog share (T031). */

/** A length in minutes the way a person says it: 45 minutes, 2 hours, 1 day. */
export function minutesText(minutes: number): string {
  const unit = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;
  if (minutes >= 1440 && minutes % 1440 === 0) return unit(minutes / 1440, 'day');
  if (minutes >= 60 && minutes % 60 === 0) return unit(minutes / 60, 'hour');
  return unit(minutes, 'minute');
}

/** "port 22" or "ports 22 and 2222". */
export function portsText(ports: readonly number[]): string {
  if (ports.length === 0) return "sshd's ports";
  if (ports.length === 1) return `port ${ports[0]}`;
  return `ports ${ports.slice(0, -1).join(', ')} and ${ports[ports.length - 1]}`;
}

export const SSH_TEXT = {
  title: 'SSH sign-in attempts',
  description:
    'Wrong SSH passwords sshd turned away, and the addresses blocked at the firewall for them.',
  passwordsOn: (server: string) =>
    `sshd on ${server} still accepts passwords, so any of these guesses could get in. With password sign-in off only keys work, and guessing stops mattering.`,
  passwordsOnOthers: 'An Admin can turn password sign-in off from the security checklist.',
  turnOff: 'Turn off password sign-in',
  guardOff:
    'Watching for SSH password guessing is off, so wrong passwords are not counted and no alert is raised. Turn it on in Settings.',
  firewallNone:
    'Blocking needs a firewall, and neither ufw nor firewalld is installed. Attempts are still counted.',
  firewallOff:
    'The firewall is off, so blocking would do nothing. Turn it on under Firewall to block addresses.',
  noAttempts: 'No wrong SSH passwords in the last 7 days.',
  noBlocks: 'No address is blocked from SSH.',
  blockedTitle: 'Blocked from SSH',
  usersTitle: 'User names tried',
  addressesTitle: 'Addresses that guessed',
  blockTitle: (address: string) => `Block ${address} from SSH?`,
  blockBody: (address: string, minutes: number) =>
    `The firewall drops every connection from ${address.includes(':') ? `${address} (and the rest of its /64)` : address} to sshd for ${minutesText(minutes)}. It can still reach the websites and every other port. The block ends by itself.`,
  blocked: (address: string) => `${address} is blocked from SSH.`,
  unblockTitle: (address: string) => `Let ${address} back in?`,
  unblockBody:
    'Its SSH connections go through again right away. If it keeps guessing, the alert comes back, and auto-block (when on) blocks it again.',
  unblocked: (address: string) => `${address} can reach SSH again.`,
  blockedBy: (automatic: boolean, by: string | undefined) =>
    automatic ? 'by auto-block' : by ? `by ${by}` : 'by hand',
} as const;

export { methodText } from '@shared/deploy/sshSignInText';

/** Words the sign-ins card and its dialogs share (T033). */
export const SIGN_IN_TEXT = {
  title: 'Recent sign-ins',
  description:
    'Every SSH sign-in sshd accepted, with where it came from. A sign-in from a country or network that user never used is marked as a new place.',
  tableLabel: 'SSH sign-ins',
  empty: 'No SSH sign-ins yet. They show up here as sshd accepts them.',
  newPlace: 'New place',
  firstEver: 'First sign-in',
  thisApp: 'This app',
  trusted: 'Trusted',
  placeHint: {
    known: 'From a country and network this user signed in from before.',
    firstEver: 'The first sign-in the server has seen for this user.',
    newCountry: 'This user never signed in from this country before.',
    newNetwork: 'This user never signed in from this network before.',
  },
  notify: {
    newPlaces: 'Tells you about sign-ins from new places.',
    every: 'Tells you about every sign-in.',
    never: 'Tells nobody about sign-ins.',
  },
  noKey: 'sshd did not log which key was used.',
  noCountry: 'Country unknown',
  otherSignIns: 'Sign-ins from this address',
  notYou:
    'Not you? Block the address, then change the password of that user or replace the SSH keys it signs in with.',
  blockedUntil: (when: string) => `Blocked from SSH, ends ${when}`,
  signInsBy: (address: string) => `SSH sign-ins from ${address}`,
} as const;

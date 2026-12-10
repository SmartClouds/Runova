import type { SiteFirewallMode } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';

/** The words of the firewall for requests in a site's Security tab (T041). */
export const WAF_TEXT = {
  title: 'Firewall for requests',
  description:
    'Checks every request against the OWASP Core Rule Set before it reaches the app: SQL injection, script injection, path traversal, shell commands and more.',
  notInstalled:
    'The firewall is not installed on this server yet. Installing it adds the ModSecurity module and the Core Rule Set to nginx and changes no site; each site turns it on here.',
  install: 'Install the firewall',
  installing: 'Starting…',
  ruleSet: (version: string) => `Core Rule Set ${version}`,
  modeLabel: 'Firewall mode',
  modes: [
    {
      value: 'off',
      label: 'Off',
      description: 'Requests reach the app without the firewall looking at them.',
    },
    {
      value: 'detectOnly',
      label: 'Detect only',
      description:
        'Checks every request and notes what it would refuse, but lets everything through. Start here.',
    },
    {
      value: 'block',
      label: 'Block',
      description: 'Answers 403 to requests that match the rules, so they never reach the app.',
    },
  ] satisfies ReadonlyArray<{ value: SiteFirewallMode; label: string; description: string }>,
  blockFirst:
    'Save the site in Detect only first. Block opens once it has run for a while and what it finds looks right.',
  paranoiaLabel: 'Paranoia level',
  paranoia: [
    {
      value: '1',
      label: 'Standard',
      description: 'Catches the common attacks and rarely trips on real visitors.',
    },
    {
      value: '2',
      label: 'Strict',
      description:
        'Catches more, and trips on more normal requests too. Watch Detect only for a while after choosing it.',
    },
  ] as const,
  findingsTitle: 'Would have been blocked',
  findingsSummary: (detections: number, normal: number) =>
    `${detections} ${detections === 1 ? 'request' : 'requests'} in the last 7 days${
      normal > 0 ? `, ${normal} from visitors who look normal` : ''
    }.`,
  refused: (count: number) => `Block refused ${count} ${count === 1 ? 'request' : 'requests'}.`,
  noFindings: 'Nothing would have been blocked in the last 7 days.',
  findingsOff: 'Turn it on in Detect only and save the site to see what it would block.',
  findingsHint:
    'What the firewall finds is read with attack detection, so keep that on under Traffic.',
  findingsFailed: 'Could not read what the firewall found.',
  readAgain: 'Read again',
  groupCounts: (requests: number, addresses: number) =>
    `${requests} ${requests === 1 ? 'request' : 'requests'} from ${addresses} ${
      addresses === 1 ? 'address' : 'addresses'
    }`,
  normalLooking: (count: number) => `${count} look${count === 1 ? 's' : ''} normal`,
  normalLookingTip:
    'Requests from an address that did nothing else suspicious, got an ordinary answer and tripped only this rule. Often a false alarm.',
  example: 'Example:',
  allow: 'Allow this here',
  allowed: 'Allowed',
  allowedTip:
    'An exclusion below lets these requests through. It goes live when the site is saved and applied.',
  allowLabel: (ruleId: number, path: string) => `Allow this here: ${ruleId} on ${path}`,
  exclusionsTitle: 'Exclusions',
  exclusionsHint:
    'Rules this site skips. They go live with the rest of the site when you save and apply.',
  remove: (words: string) => `Remove: ${words}`,
  dialogBody:
    'The firewall keeps checking everything else. The narrower the exclusion, the less it opens up.',
  scopes: {
    rulePath: (ruleId: number) => ({
      label: `Rule ${ruleId} on this path`,
      hint: `Only rule ${ruleId}, only for requests under the path below. Usually the right one.`,
    }),
    rule: (ruleId: number) => ({
      label: `Rule ${ruleId} on the whole site`,
      hint: `Rule ${ruleId} checks nothing on this site, wherever the request goes.`,
    }),
    path: () => ({
      label: 'Every rule on this path',
      hint: 'Nothing under the path is checked at all. Only for a path that takes odd input by design, such as a webhook.',
    }),
  },
  path: 'Path',
  preview: 'What the site gets',
  duplicate: 'This exclusion is already on the site.',
  full: 'A site has at most 100 exclusions.',
  add: 'Add exclusion',
  added: 'Exclusion added. Save the site, then apply, to put it live.',
  blockTitle: 'Switch to Block?',
  blockBody: (normal: number, detections: number) =>
    `${normal} of the ${detections} requests it caught in the last 7 days came from visitors who look normal: nothing else suspicious from them, an ordinary answer, and only one rule tripped. In Block they get 403 too. Allow those first if they are real visitors.`,
  keepDetect: 'Keep Detect only',
  switchBlock: 'Switch to Block',
} as const;

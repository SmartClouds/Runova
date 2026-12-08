/** What a site's trap paths say (T035). */
export const TRAPS_TEXT = {
  title: 'Trap paths',
  description:
    'Paths no real visitor asks for. One request to a trap gives a scanner away, and auto-block with Trap paths ticked blocks it at once. Traps change nothing in nginx and work without Save.',
  detectionOff:
    'Attack detection is off, so traps catch nobody. Turn it on in the Traffic section under Settings.',
  none: 'No traps on this site yet.',
  traps: 'Traps',
  exact: 'Exact',
  prefix: 'and below',
  exactTip: 'Catches this path only.',
  prefixTip: 'Catches this path and everything under it.',
  caught: (count: number) => `Caught ${count.toLocaleString()}`,
  caughtTip: (count: number, when: string) =>
    `${count.toLocaleString()} ${count === 1 ? 'address' : 'addresses'}, the last ${when}.`,
  nothingYet: 'Nothing yet',
  addressesCaught: (count: number) =>
    `${count.toLocaleString()} ${count === 1 ? 'address' : 'addresses'} caught`,
  nothingCaught: 'Nothing caught yet',
  recent: 'Caught lately',
  blocked: 'Blocked',
  suggested: 'Suggested traps',
  suggestedHint: 'Paths scanners try on sites like this one.',
  addSuggested: 'Add suggested traps',
  add: 'Add trap',
  remove: (path: string) => `Remove trap ${path}`,
  removed: (path: string) => `Trap on ${path} removed.`,
  added: (count: number) => `Added ${count} ${count === 1 ? 'trap' : 'traps'}.`,
  addedNone: 'No suggested trap could be added.',
  skipped: (path: string, reason: string) => `Skipped ${path}: ${reason}`,
  limit: (max: number) => `A site can have at most ${max} traps.`,

  dialogTitle: 'Add a trap path',
  dialogBody:
    'Pick a path nobody has a reason to ask for, such as an old admin page or a file you never had. Runova checks it against the site’s real visitors of the last 7 days first.',
  path: 'Path',
  pathPlaceholder: '/secret-admin',
  match: 'What it catches',
  exactLabel: 'Exactly this path',
  prefixLabel: 'This path and everything under it',
  exactHint: 'Catches /old-admin.php, not /old-admin.php/x.',
  prefixHint: 'Catches /secret-admin, /secret-admin/ and /secret-admin/login.php.',
  storedAs: 'Kept as',
  checking: 'Checking the last 7 days of real visitors…',
  clear: 'No real visitor got an answer here in the last 7 days.',
  set: (path: string) => `Trap set on ${path}.`,
} as const;

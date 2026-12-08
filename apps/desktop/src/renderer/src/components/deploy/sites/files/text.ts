/**
 * The words of a website's Files tab (T032), in one place so the tests and the help read the same.
 */

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export const FILES_TEXT = {
  title: 'Changed files',
  description:
    'The files on disk and in the containers, compared with the release Runova deployed. A new script raises a critical alert.',
  checkNow: 'Check now',
  checking: 'Checking the files',
  matches: (release: number) => `Matches release ${release}`,
  changedSince: (count: number, release: number) =>
    `${plural(count, 'file', 'files')} changed since release ${release}`,
  notChecked: 'Not checked yet',
  nothingChanged: 'No file changed since the release.',
  notServed:
    'This website is not served by an app Runova deployed, so there is no release to compare its files with.',
  noManifest:
    'No manifest for this release, so only the changes inside its containers are checked. The next deploy keeps one.',
  otherRelease: (checked: number, release: number) =>
    `The last check was of release ${checked}. Release ${release} is live now, so check again.`,
  newScript: 'New script',
  script: 'Script',
  inContainer: (name: string) => `In container ${name}`,
  renamedFrom: (path: string) => `Renamed from ${path}`,
  linkOutside: (target: string) => `Link to ${target}, outside the site`,
  link: (target: string) => `Link to ${target}`,
  groups: { added: 'Added', changed: 'Changed', deleted: 'Deleted' } as const,
  expected: 'Expected',
  expectButton: (count: number) => `This is expected (${count})`,
  expectTitle: (count: number) =>
    count === 1 ? 'Mark 1 file as expected' : `Mark ${count} files as expected`,
  expectBody:
    'An expected path stops showing here and no longer raises an alert. If an expected file changes again, it shows again.',
  expectReason: 'Why are they expected?',
  expectFolders: (count: number) =>
    count === 1
      ? 'Also expect anything new in its folder (a new script still shows)'
      : 'Also expect anything new in their folders (a new script still shows)',
  expectConfirm: 'Mark as expected',
  marked: (count: number) => `Marked ${plural(count, 'path', 'paths')} as expected.`,
  stopExpecting: (path: string) => `Stop expecting ${path}`,
  show: (path: string) => `Show ${path}`,
  showTip: 'Show the file',
  openTip: 'Open its folder in Files',
  stopTip: 'Show it again',
  inContainers: 'in the containers',
  openInFiles: (path: string) => `Open ${path} in Files`,
  truncated: 'Only the first 64 KB are shown.',
  binary: 'This file is binary, so there is no text to show.',
  noOriginal: 'The release did not keep a copy of this file, so only how it is now is shown.',
  tooLongToCompare: 'The file is too long to compare line by line, so it is shown whole.',
  whole: 'Whole file',
  diff: 'Changes',
} as const;

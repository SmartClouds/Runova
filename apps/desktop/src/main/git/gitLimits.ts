/** Enough for a command that only reads the repository or changes a ref. */
export const GIT_READ_TIMEOUT_MS = 30_000;
/** Talking to a remote: a big transfer can take a while on a slow line. */
export const GIT_NETWORK_TIMEOUT_MS = 180_000;
/**
 * Commands that write files into the working tree. Stopping one halfway leaves the files it already
 * wrote looking like the user's own changes, with HEAD still on the old commit, so the limit is only
 * there for a git that is truly stuck. An external or exFAT disk needs minutes for a big pull.
 */
export const GIT_TREE_TIMEOUT_MS = 10 * 60_000;

const TREE_COMMANDS = new Set([
  'add',
  'am',
  'apply',
  'checkout',
  'cherry-pick',
  'clean',
  'clone',
  'commit',
  'merge',
  'pull',
  'rebase',
  'reset',
  'restore',
  'revert',
  'stash',
  'switch',
  'worktree',
]);
const NETWORK_COMMANDS = new Set(['fetch', 'push']);
/** Global options whose value is the next argument, so it is not mistaken for the command. */
const OPTIONS_WITH_VALUE = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace']);

/** The git command in an argument list, past global options such as `-c key=value`. */
export function gitCommandOf(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    if (OPTIONS_WITH_VALUE.has(args[i])) i += 1;
    else if (!args[i].startsWith('-')) return args[i];
  }
  return undefined;
}

/** How long a git command may run when the caller does not say. */
export function gitTimeoutFor(args: readonly string[]): number {
  const command = gitCommandOf(args) ?? '';
  if (TREE_COMMANDS.has(command)) return GIT_TREE_TIMEOUT_MS;
  return NETWORK_COMMANDS.has(command) ? GIT_NETWORK_TIMEOUT_MS : GIT_READ_TIMEOUT_MS;
}

/** What to tell the user when git ran past its limit. git's own stderr is only progress by then. */
export function gitTimedOutMessage(args: readonly string[], timeoutMs: number): string {
  const command = gitCommandOf(args) ?? '';
  const stopped = `git ${command} was stopped because it did not finish in ${Math.round(timeoutMs / 1000)} seconds.`;
  return TREE_COMMANDS.has(command)
    ? `${stopped} Some files may already be updated, so check the changes before you try again.`
    : stopped;
}

/**
 * On a disk without extended attributes (exFAT, some network shares) macOS keeps them in a `._name`
 * file beside each file, also inside `.git/objects/pack`. git takes those for broken pack indexes
 * and complains on every command, though nothing is wrong. Dropped so the real reason is readable.
 */
export function withoutAppleDoubleNoise(stderr: string): string {
  return stderr.replace(/^error: .*[\\/]\._pack-[^\\/\n]*(?:\n|$)/gm, '');
}

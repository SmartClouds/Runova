/**
 * Where git commands that use the network get a sign-in from. plumbing.ts knows nothing about
 * the hosts behind it: whoever holds a token registers here, and gets asked only for commands
 * that could need it.
 */

export interface NetworkCredentials {
  /** `-c name=value` options that go ahead of the command. Never a secret. */
  config: string[];
  /** Added to the environment of this one process, which is where a secret belongs. */
  env: Record<string, string>;
}

export type NetworkCredentialsProvider = (
  cwd: string,
  args: readonly string[],
) => Promise<NetworkCredentials>;

const NETWORK_COMMANDS = new Set(['clone', 'fetch', 'pull', 'push', 'ls-remote']);

let provider: NetworkCredentialsProvider | null = null;

export function setNetworkCredentials(next: NetworkCredentialsProvider | null): void {
  provider = next;
}

/** The command in git's arguments, past any `-c name=value` in front of it. */
export function gitSubcommand(args: readonly string[]): string | null {
  let index = 0;
  while (args[index] === '-c') index += 2;
  return args[index] ?? null;
}

/** The arguments and extra environment to run git with. */
export async function withCredentials(
  cwd: string,
  args: string[],
): Promise<{ args: string[]; env: Record<string, string> }> {
  if (!provider || !NETWORK_COMMANDS.has(gitSubcommand(args) ?? '')) return { args, env: {} };
  try {
    const { config, env } = await provider(cwd, args);
    return { args: [...config, ...args], env };
  } catch {
    // A public repository or a credential manager may still do, and git says so if they don't.
    return { args, env: {} };
  }
}

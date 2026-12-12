import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { classifyRemote, type ForgeServer, parseRemoteAddress } from '@runova/core';
import type { NetworkCredentialsProvider } from './networkCredentials';

const execFileAsync = promisify(execFile);

const NONE = { config: [], env: {} };

export interface GitlabCredentialSources {
  servers: () => Promise<ForgeServer[]>;
  /** The saved token, or null when there is none or it is locked. */
  tokenFor: (baseUrl: string) => Promise<string | null>;
}

/** The addresses a command may talk to: the one it names, or else every remote of the repository. */
async function addressesOf(cwd: string, args: readonly string[]): Promise<string[]> {
  const named = args.filter((arg) => /^https?:\/\//i.test(arg));
  if (named.length > 0 || args.includes('clone')) return named;
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-C', cwd, 'config', '--get-regexp', '^remote\\..*\\.(push)?url$'],
      { timeout: 8000, windowsHide: true },
    );
    return stdout
      .split('\n')
      .map((line) => line.slice(line.indexOf(' ') + 1).trim())
      .filter(Boolean);
  } catch {
    // No remotes, or not a repository.
    return [];
  }
}

/**
 * Lets git sign in to a connected GitLab server with the saved token. For each server the command
 * talks to over HTTPS, git gets a credential helper scoped to that server's address, which prints
 * the token out of the process's environment. The arguments only hold the variable's name, so the
 * token can't be read from the process list, and nothing is written to a config file.
 */
export function gitlabGitCredentials(sources: GitlabCredentialSources): NetworkCredentialsProvider {
  return async (cwd, args) => {
    const servers = await sources.servers();
    if (servers.length === 0) return NONE;
    const wanted = new Set<string>();
    for (const address of await addressesOf(cwd, args)) {
      const scheme = parseRemoteAddress(address)?.scheme;
      const home = classifyRemote(address, servers);
      if (home.kind !== 'gitlab' || !home.connected) continue;
      // The scheme has to match too: a token saved for https never goes out over plain http.
      if (home.repo.baseUrl.startsWith(`${scheme}://`)) wanted.add(home.repo.baseUrl);
    }
    const config: string[] = [];
    const env: Record<string, string> = {};
    for (const baseUrl of wanted) {
      const token = await sources.tokenFor(baseUrl);
      if (!token) continue;
      const name = `RUNOVA_GITLAB_TOKEN_${Object.keys(env).length}`;
      env[name] = token;
      const key = `credential.${baseUrl}.helper`;
      // The empty value drops helpers configured before this one, which could answer with an old
      // password or open a window nobody sees.
      config.push('-c', `${key}=`);
      config.push(
        '-c',
        `${key}=!f() { test "$1" = get && echo username=oauth2 && echo "password=$${name}"; }; f`,
      );
    }
    return { config, env };
  };
}

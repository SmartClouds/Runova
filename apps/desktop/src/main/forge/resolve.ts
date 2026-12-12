import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { classifyRemote, type ForgeServer, type RemoteHome, repoKey } from '@runova/core';
import { gitlabServers } from '../gitlab/store';
import { forgetGithubRepo, githubRepoForFolder } from '../pipelines/githubActions';

const execFileAsync = promisify(execFile);

/**
 * Which host a project folder belongs to (E137). Only the remote decides, and the remote's
 * address is cached the way GitHub's lookup always was, since the watcher asks for every project
 * on every tick. The connected servers are read each time, so connecting one shows at once.
 */

const TTL_MS = 10 * 60_000;
/** A project without a remote is usually about to get one, maybe from a terminal. */
const NO_REMOTE_TTL_MS = 30_000;
const addresses = new Map<string, { address: string | null; at: number }>();

let servers: () => Promise<ForgeServer[]> = gitlabServers;

/** For tests: where the connected GitLab servers come from. */
export function setForgeServers(next: () => Promise<ForgeServer[]>): void {
  servers = next;
}

export function connectedServers(): Promise<ForgeServer[]> {
  return servers();
}

async function originOf(folder: string): Promise<string | null> {
  const known = addresses.get(folder);
  if (known && Date.now() - known.at < (known.address ? TTL_MS : NO_REMOTE_TTL_MS)) {
    return known.address;
  }
  let address: string | null = null;
  try {
    const { stdout } = await execFileAsync('git', ['-C', folder, 'remote', 'get-url', 'origin'], {
      timeout: 8000,
      windowsHide: true,
    });
    address = stdout.trim() || null;
  } catch {
    // No origin, or not a repository.
  }
  addresses.set(folder, { address, at: Date.now() });
  return address;
}

export async function whereIs(folder: string): Promise<RemoteHome> {
  const github = await githubRepoForFolder(folder);
  if (github) return { kind: 'github', repo: { kind: 'github', ...github } };
  const address = await originOf(folder);
  if (!address) return { kind: 'none' };
  const home = classifyRemote(address, await servers());
  // GitHub's own lookup still remembers the folder from before it had this remote.
  if (home.kind === 'github') forgetGithubRepo(folder);
  return home;
}

/** The folder's repository as one string (see `repoKey` in core), or null without a known host. */
export async function repoKeyOfFolder(folder: string): Promise<string | null> {
  const home = await whereIs(folder);
  return home.kind === 'github' || home.kind === 'gitlab' ? repoKey(home.repo) : null;
}

/** Reads the folder's remote again next time, for when the app itself just changed it. */
export function forgetForge(folder: string): void {
  addresses.delete(folder);
  forgetGithubRepo(folder);
}

import { type GitlabRepoId, gitlabRepoFromKey, type RemoteHome } from '@runova/core';
import { getGitlabService } from '../gitlab/service';
import { createGithubForge } from './github';
import { type GitlabContext, openGitlabContext } from './gitlab/context';
import { createGitlabForge, GitlabNotConnectedError } from './gitlab/forge';
import { connectedServers, whereIs } from './resolve';
import type { Forge } from './types';

export { createGithubForge } from './github';
export { explainGitlab } from './gitlab/forge';
export { classifyAddress, connectedServers, forgetForge, knownServers, whereIs } from './resolve';
export { type Forge, type ForgeUnavailable, LineRefusedError } from './types';

function gitlabForge(repo: GitlabRepoId): Forge {
  return createGitlabForge({
    repo,
    servers: connectedServers,
    clientFor: (baseUrl) => getGitlabService().clientFor(baseUrl),
  });
}

/**
 * The host a folder's remote is on, and where that is. `forge` is null when the remote points at
 * neither GitHub nor a GitLab the app can tell is one.
 */
export async function forgeForFolder(
  folder: string,
): Promise<{ home: RemoteHome; forge: Forge | null }> {
  const home = await whereIs(folder);
  if (home.kind === 'github') {
    const { owner, repo } = home.repo;
    return { home, forge: createGithubForge(folder, { owner, repo }) };
  }
  return { home, forge: home.kind === 'gitlab' ? gitlabForge(home.repo) : null };
}

/** A client for one project on a connected server. Throws when it can't be asked. */
export async function gitlabAt(repo: GitlabRepoId): Promise<GitlabContext> {
  const client = await getGitlabService().clientFor(repo.baseUrl);
  if (!client) throw new GitlabNotConnectedError(repo.baseUrl);
  return openGitlabContext(client, repo);
}

/** The project a GitLab key names. Throws for one on a server that is not connected. */
export async function gitlabForKey(key: string): Promise<GitlabContext> {
  const repo = gitlabRepoFromKey(key, await connectedServers());
  if (!repo) throw new Error('That is not a project on a connected GitLab server.');
  return gitlabAt(repo);
}

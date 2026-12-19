import { gitlabProblemWithPath } from '@runova/core';
import type { GithubRepoInfo, GithubRepoLookup } from '../../shared/apiTypes';
import type {
  GitlabCreateProjectInput,
  GitlabNamespace,
  GitlabProjectLookupInput,
  GitlabVisibility,
} from '../../shared/gitlabTypes';
import { apiPath, GitlabApiError, type GitlabClient } from './client';
import { findGitlabProjectId } from './projectId';

/** Publishing a folder to GitLab (E137): where a project can go, whether it is there, making it. */

const DEVELOPER = 30;

interface GitlabGroup {
  id: number;
  full_path: string;
  full_name: string;
  visibility?: GitlabVisibility;
}

interface GitlabProject {
  path_with_namespace: string;
  web_url: string;
  http_url_to_repo: string;
  ssh_url_to_repo: string;
  default_branch: string | null;
  visibility?: GitlabVisibility;
}

function groupsOf(client: GitlabClient): Promise<GitlabGroup[]> {
  // GitLab lets a developer create projects unless the group says otherwise, and it has the last
  // word anyway, so the list is not narrowed further than that.
  return client.list<GitlabGroup>('groups', {
    min_access_level: DEVELOPER,
    order_by: 'path',
  });
}

/** The user's own space first, then every group they can create projects in. */
export async function listGitlabNamespaces(client: GitlabClient): Promise<GitlabNamespace[]> {
  const [user, groups] = await Promise.all([
    client.get<{ username: string; name?: string | null }>('user'),
    groupsOf(client),
  ]);
  return [
    { path: user.username, name: user.name || user.username, kind: 'user', visibility: 'public' },
    ...groups.map(
      (group): GitlabNamespace => ({
        path: group.full_path,
        name: group.full_name,
        kind: 'group',
        visibility: group.visibility ?? 'public',
      }),
    ),
  ];
}

function toRepoInfo(project: GitlabProject): GithubRepoInfo {
  return {
    fullName: project.path_with_namespace,
    htmlUrl: project.web_url,
    cloneUrl: project.http_url_to_repo,
    sshUrl: project.ssh_url_to_repo,
    defaultBranch: project.default_branch ?? '',
    isPrivate: project.visibility !== 'public',
  };
}

function checkName(name: string): string {
  const clean = name.trim();
  const problem = gitlabProblemWithPath(clean);
  if (problem) throw new Error(problem);
  return clean;
}

export async function lookupGitlabProject(
  client: GitlabClient,
  input: GitlabProjectLookupInput,
): Promise<GithubRepoLookup> {
  const name = checkName(input.name);
  try {
    // By id, since the path in the address would need encoded slashes (see projectId.ts).
    const id = await findGitlabProjectId(client, `${input.namespace}/${name}`);
    if (id === null) return { ok: true, exists: false };
    const project = await client.get<GitlabProject>(apiPath`projects/${id}`);
    return { ok: true, exists: true, repo: toRepoInfo(project) };
  } catch (error) {
    // "Not found" is the answer that was asked for, not a failure.
    if (error instanceof GitlabApiError && error.kind === 'notFound') {
      return { ok: true, exists: false };
    }
    throw error;
  }
}

export async function createGitlabProject(
  client: GitlabClient,
  input: GitlabCreateProjectInput,
): Promise<GithubRepoInfo> {
  const name = checkName(input.name);
  const [user, groups] = await Promise.all([
    client.get<{ username: string }>('user'),
    groupsOf(client),
  ]);
  const own = input.namespace === user.username;
  const group = groups.find((one) => one.full_path === input.namespace);
  if (!own && !group) {
    throw new Error(`Your account can not create projects in ${input.namespace}.`);
  }
  const description = input.description?.trim();
  const project = await client.send<GitlabProject>('POST', 'projects', {
    name,
    path: name,
    // Left out, GitLab puts the project under the user.
    ...(own || !group ? {} : { namespace_id: group.id }),
    visibility: input.visibility,
    ...(description ? { description } : {}),
    // A first commit made there would stand in the way of the push that follows.
    initialize_with_readme: false,
  });
  if (!project) throw new Error('GitLab did not say which project it created.');
  return toRepoInfo(project);
}

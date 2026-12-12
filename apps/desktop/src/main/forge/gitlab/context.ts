import { type ForgeRef, forgeRefOf, type GitlabRepoId } from '@runova/core';
import { apiPath, GitlabApiError, type GitlabClient } from '../../gitlab/client';

/** One GitLab project and the client that may read it: what every module here works on. */
export interface GitlabContext {
  client: GitlabClient;
  repo: GitlabRepoId;
  ref: ForgeRef;
  /** The project's path in the API, encoded: `projects/team%2Fapp`. */
  at: string;
  sleep: (ms: number) => Promise<void>;
}

export function gitlabContext(
  client: GitlabClient,
  repo: GitlabRepoId,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): GitlabContext {
  return { client, repo, ref: forgeRefOf(repo), at: apiPath`projects/${repo.path}`, sleep };
}

/** Null when GitLab has no such thing. Any other failure still throws. */
export async function orNull<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof GitlabApiError && error.kind === 'notFound') return null;
    throw error;
  }
}

/**
 * For parts of an answer that are only nice to have: a project can switch off its merge requests
 * or repository, and an older server lacks some lists. A dead token still throws.
 */
export async function orElse<T>(work: Promise<T>, fallback: T): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof GitlabApiError && error.kind === 'unauthorized') throw error;
    return fallback;
  }
}

/** The fields of a project the app reads. */
export interface GitlabProjectInfo {
  id: number;
  path_with_namespace: string;
  web_url: string;
  http_url_to_repo: string;
  ssh_url_to_repo: string;
  description: string | null;
  default_branch: string | null;
  visibility?: 'private' | 'internal' | 'public';
  archived?: boolean;
  star_count?: number;
  forks_count?: number;
  open_issues_count?: number;
  topics?: string[];
  last_activity_at?: string | null;
  license?: { name?: string; key?: string } | null;
  forked_from_project?: unknown;
  merge_method?: string;
  squash_option?: string;
  builds_access_level?: string;
  ci_config_path?: string | null;
}

export function readProject(
  ctx: GitlabContext,
  params?: Record<string, boolean>,
): Promise<GitlabProjectInfo> {
  return ctx.client.get<GitlabProjectInfo>(ctx.at, params);
}

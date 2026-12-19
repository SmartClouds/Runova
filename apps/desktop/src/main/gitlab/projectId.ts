import { apiPath, GitlabApiError, type GitlabClient } from './client';

/**
 * A GitLab project's numeric id, found from its path without ever putting the path in a URL.
 *
 * The REST API names a project as `projects/team%2Fsub%2Fapp`, with the slashes encoded. A lot
 * of self-hosted GitLab servers sit behind Apache, whose `AllowEncodedSlashes` is off unless
 * somebody turned it on, and then every such address gets Apache's own 404 page before GitLab
 * sees it. So the path goes in a GraphQL body instead, and everything after that uses
 * `projects/<id>`, which no proxy can get wrong. Where GraphQL is off or can not see the project
 * (it does not follow a project that was moved, the REST API does), the encoded path is tried as
 * well, which still works on any server that takes it.
 */

const PROJECT_QUERY = 'query ($fullPath: ID!) { project(fullPath: $fullPath) { id } }';
const GID = /^gid:\/\/gitlab\/Project\/(\d+)$/;

/** An id is kept this long, so a project deleted and made again under its old path is found. */
const TTL_MS = 30 * 60_000;
const CACHE_CAP = 500;
const known = new Map<string, { id: number; at: number }>();

const keyOf = (client: GitlabClient, path: string) => `${client.baseUrl}\n${path.toLowerCase()}`;

/** Failures that say nothing about the project, so asking another way would not help. */
function isFinal(error: unknown): boolean {
  return (
    error instanceof GitlabApiError &&
    ['unauthorized', 'scope', 'rateLimited', 'timeout', 'network'].includes(error.kind)
  );
}

async function fromGraphql(client: GitlabClient, path: string): Promise<number | null> {
  const data = await client.graphql<{ project: { id?: string } | null }>(PROJECT_QUERY, {
    fullPath: path,
  });
  const match = GID.exec(data.project?.id ?? '');
  return match ? Number(match[1]) : null;
}

async function fromRest(client: GitlabClient, path: string): Promise<number | null> {
  try {
    const project = await client.get<{ id?: unknown }>(apiPath`projects/${path}`);
    return typeof project.id === 'number' && Number.isSafeInteger(project.id) ? project.id : null;
  } catch (error) {
    if (error instanceof GitlabApiError && error.kind === 'notFound') return null;
    throw error;
  }
}

async function lookUp(client: GitlabClient, path: string): Promise<number | null> {
  let graphqlError: unknown = null;
  try {
    const id = await fromGraphql(client, path);
    if (id !== null) return id;
  } catch (error) {
    if (isFinal(error)) throw error;
    graphqlError = error;
  }
  try {
    return await fromRest(client, path);
  } catch (error) {
    // The REST answer is the less telling one when GraphQL failed for a reason of its own.
    throw graphqlError ?? error;
  }
}

/** The project's id, or null when the account can not see a project at that path. */
export async function findGitlabProjectId(
  client: GitlabClient,
  path: string,
  now: number = Date.now(),
): Promise<number | null> {
  const key = keyOf(client, path);
  const cached = known.get(key);
  if (cached && now - cached.at < TTL_MS) return cached.id;
  const id = await lookUp(client, path);
  if (id === null) {
    known.delete(key);
    return null;
  }
  if (known.size >= CACHE_CAP) known.clear();
  known.set(key, { id, at: now });
  return id;
}

/** The project's id. Throws a sentence that names the project when there is none to see. */
export async function gitlabProjectId(client: GitlabClient, path: string): Promise<number> {
  const id = await findGitlabProjectId(client, path);
  if (id === null) {
    throw new GitlabApiError(
      'notFound',
      `GitLab could not find the project ${path}. It may have been moved or deleted, or your account can not see it.`,
      404,
    );
  }
  return id;
}

/** For tests: forget every id found so far. */
export function forgetGitlabProjectIds(): void {
  known.clear();
}

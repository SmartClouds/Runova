import type {
  GithubIssueListItem,
  GithubIssueListState,
  GithubNotificationItem,
  GithubReleaseDetails,
  GithubReleaseItem,
  GithubRepoOverview,
} from '../../../shared/apiTypes';
import { apiPath } from '../../gitlab/client';
import { type GitlabContext, orElse, orNull, readProject } from './context';
import { type GitlabUser, labelsOf } from './map';

/** The project itself, its issues, releases and the user's to-do list, for the GitLab view. */

const LIST_LIMIT = 50;
const CONTRIBUTOR_LIMIT = 8;
const LANGUAGE_LIMIT = 6;
const RELEASE_LIMIT = 30;
const RELEASE_SEARCH_LIMIT = 500;

interface GitlabRelease {
  name: string | null;
  tag_name: string;
  description?: string | null;
  author?: GitlabUser | null;
  created_at: string;
  released_at?: string | null;
  upcoming_release?: boolean;
  assets?: {
    links?: { name: string; url: string; direct_asset_url?: string }[];
    sources?: { format: string; url: string }[];
  };
  _links?: { self?: string };
}

function releaseUrl(ctx: GitlabContext, release: GitlabRelease): string {
  return (
    release._links?.self ?? `${ctx.ref.url}/-/releases/${encodeURIComponent(release.tag_name)}`
  );
}

export async function readOverview(ctx: GitlabContext): Promise<GithubRepoOverview> {
  const { client, at } = ctx;
  const [project, languages, contributors, releases, openChanges] = await Promise.all([
    readProject(ctx, { license: true }),
    orElse(client.get<Record<string, number>>(`${at}/languages`), {}),
    orElse(
      client.list<{ name: string; commits: number }>(
        `${at}/repository/contributors`,
        { order_by: 'commits', sort: 'desc' },
        CONTRIBUTOR_LIMIT,
      ),
      [],
    ),
    orElse(client.list<GitlabRelease>(`${at}/releases`, {}, 1), []),
    orElse(client.count(`${at}/merge_requests`, { state: 'opened' }), null),
  ]);
  const [latest] = releases;
  return {
    fullName: project.path_with_namespace,
    url: project.web_url,
    description: project.description || null,
    homepageUrl: null,
    isPrivate: project.visibility !== 'public',
    isFork: Boolean(project.forked_from_project),
    isArchived: project.archived === true,
    defaultBranch: project.default_branch,
    stars: project.star_count ?? 0,
    forks: project.forks_count ?? 0,
    watchers: null,
    openIssues: project.open_issues_count ?? 0,
    openPullRequests: openChanges ?? 0,
    license: project.license?.name ?? null,
    topics: project.topics ?? [],
    languages: Object.entries(languages)
      .sort(([, a], [, b]) => b - a)
      .slice(0, LANGUAGE_LIMIT)
      .map(([name, percent]) => ({ name, color: null, percent: Math.round(percent * 10) / 10 })),
    latestRelease: latest
      ? {
          name: latest.name || latest.tag_name,
          tagName: latest.tag_name,
          publishedAt: latest.released_at ?? latest.created_at,
          url: releaseUrl(ctx, latest),
        }
      : null,
    pushedAt: project.last_activity_at ?? null,
    contributors: contributors.map((one) => ({ login: one.name, contributions: one.commits })),
  };
}

interface GitlabIssue {
  iid: number;
  title: string;
  web_url: string;
  state: string;
  author: GitlabUser | null;
  user_notes_count?: number;
  labels?: (string | { name: string; color?: string })[];
  assignees?: GitlabUser[];
  updated_at: string;
}

export async function listIssues(
  { client, at }: GitlabContext,
  state: GithubIssueListState,
  search?: string,
): Promise<GithubIssueListItem[]> {
  const issues = await client.list<GitlabIssue>(
    `${at}/issues`,
    {
      state: state === 'open' ? 'opened' : 'closed',
      search: search?.trim() || undefined,
      order_by: 'updated_at',
      with_labels_details: true,
    },
    LIST_LIMIT,
  );
  return issues.map((issue) => ({
    number: issue.iid,
    title: issue.title,
    url: issue.web_url,
    state: issue.state === 'opened' ? 'OPEN' : 'CLOSED',
    author: issue.author?.username ?? null,
    comments: issue.user_notes_count ?? 0,
    labels: labelsOf(issue.labels),
    assignees: (issue.assignees ?? []).map((one) => one.username),
    updatedAt: issue.updated_at,
  }));
}

export async function createIssue(
  { client, at }: GitlabContext,
  title: string,
  body: string,
): Promise<{ number: number; url: string }> {
  const issue = await client.send<GitlabIssue>('POST', `${at}/issues`, {
    title,
    description: body,
  });
  if (!issue) throw new Error('GitLab did not say which issue it created.');
  return { number: issue.iid, url: issue.web_url };
}

export async function setIssueState(
  { client, at, ref }: GitlabContext,
  number: number,
  state: GithubIssueListState,
): Promise<{ number: number; url: string }> {
  const issue = await client.send<GitlabIssue>('PUT', `${at}/${apiPath`issues/${number}`}`, {
    state_event: state === 'closed' ? 'close' : 'reopen',
  });
  return { number, url: issue?.web_url ?? `${ref.url}/-/issues/${number}` };
}

export async function listReleases(ctx: GitlabContext): Promise<GithubReleaseItem[]> {
  const releases = await ctx.client.list<GitlabRelease>(`${ctx.at}/releases`, {}, RELEASE_LIMIT);
  // GitLab lists the newest first and has no "latest" of its own.
  const latest = releases.find((release) => !release.upcoming_release);
  return releases.map((release) => ({
    name: release.name || release.tag_name,
    tagName: release.tag_name,
    url: releaseUrl(ctx, release),
    isLatest: release === latest,
    isDraft: false,
    isPrerelease: release.upcoming_release === true,
    publishedAt: release.released_at ?? null,
    createdAt: release.created_at,
  }));
}

export async function readRelease(
  ctx: GitlabContext,
  tagName: string,
): Promise<GithubReleaseDetails | null> {
  // A tag with a slash in it would need an encoded slash in the address, which a proxy may turn
  // away, so that one is looked for in the list instead.
  const release = tagName.includes('/')
    ? ((await ctx.client.list<GitlabRelease>(`${ctx.at}/releases`, {}, RELEASE_SEARCH_LIMIT)).find(
        (one) => one.tag_name === tagName,
      ) ?? null)
    : await orNull(ctx.client.get<GitlabRelease>(`${ctx.at}/${apiPath`releases/${tagName}`}`));
  if (!release) return null;
  const asset = (name: string, url: string) => ({ name, url, size: null, downloadCount: null });
  return {
    name: release.name || release.tag_name,
    tagName: release.tag_name,
    url: releaseUrl(ctx, release),
    author: release.author?.username ?? null,
    body: release.description ?? '',
    isDraft: false,
    isPrerelease: release.upcoming_release === true,
    publishedAt: release.released_at ?? null,
    assets: [
      ...(release.assets?.links ?? []).map((link) =>
        asset(link.name, link.direct_asset_url ?? link.url),
      ),
      ...(release.assets?.sources ?? []).map((source) =>
        asset(`Source code (${source.format})`, source.url),
      ),
    ],
  };
}

interface GitlabTodo {
  id: number;
  action_name: string;
  target_type: string;
  target?: { title?: string } | null;
  target_url: string | null;
  project?: { path_with_namespace?: string } | null;
  body?: string;
  state: string;
  created_at: string;
  updated_at?: string;
}

/** The notification icons know GitHub's names for these. */
const TODO_TYPES: Record<string, string> = { MergeRequest: 'PullRequest' };

export async function listTodos({ client }: GitlabContext): Promise<GithubNotificationItem[]> {
  const todos = await client.list<GitlabTodo>('todos', { state: 'pending' }, LIST_LIMIT);
  return todos.map((todo) => ({
    id: String(todo.id),
    unread: todo.state === 'pending',
    reason: todo.action_name,
    title: todo.target?.title || todo.body || 'To do',
    type: TODO_TYPES[todo.target_type] ?? todo.target_type,
    repo: todo.project?.path_with_namespace ?? '',
    updatedAt: todo.updated_at ?? todo.created_at,
    url: todo.target_url,
  }));
}

export async function markTodoDone({ client }: GitlabContext, id: string): Promise<void> {
  if (!/^\d{1,18}$/.test(id)) throw new Error('That to-do id is not valid.');
  await client.send('POST', apiPath`todos/${id}/mark_as_done`);
}

export async function markTodosDone({ client }: GitlabContext): Promise<void> {
  await client.send('POST', 'todos/mark_as_done');
}

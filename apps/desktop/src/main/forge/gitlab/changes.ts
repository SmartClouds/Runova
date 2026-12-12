import type { MergeMethod, PrCheck, PrReviewThread, PullRequestInfo } from '@runova/core';
import type { GithubPrListItem, GithubPrListState } from '../../../shared/apiTypes';
import { apiPath } from '../../gitlab/client';
import type { NewChange } from '../types';
import { type GitlabContext, orElse, orNull, readProject } from './context';
import { diffFiles, type GitlabDiffEntry, joinDiffs } from './diff';
import {
  type GitlabApprovals,
  type GitlabMergeFields,
  type GitlabUser,
  jobState,
  labelsOf,
  mergeMethodsOf,
  mergeState,
  reviewDecisionOf,
} from './map';

/** Merge requests: the lists, the one behind a branch, and everything done to it. */

const LIST_LIMIT = 50;
const NOTE_LIMIT = 300;

export interface GitlabMergeRequest extends GitlabMergeFields {
  iid: number;
  project_id: number;
  source_project_id?: number;
  title: string;
  description: string | null;
  state: string;
  draft?: boolean;
  author: GitlabUser | null;
  source_branch: string;
  target_branch: string;
  sha: string | null;
  diff_refs?: { base_sha: string; head_sha: string; start_sha: string } | null;
  user_notes_count?: number;
  labels?: (string | { name: string; color?: string })[];
  reviewers?: GitlabUser[];
  web_url: string;
  created_at: string;
  updated_at: string;
  head_pipeline?: { id: number; status?: string } | null;
  references?: { full?: string };
  rebase_in_progress?: boolean;
  merge_error?: string | null;
}

export interface GitlabJob {
  id: number;
  name: string;
  stage: string;
  status: string;
  allow_failure?: boolean;
  failure_reason?: string | null;
  web_url: string;
  started_at: string | null;
  finished_at: string | null;
  runner?: { description?: string } | null;
}

interface GitlabNote {
  id: number;
  body: string;
  author: GitlabUser | null;
  created_at: string;
  system?: boolean;
  resolvable?: boolean;
  resolved?: boolean;
  position?: { new_path?: string; old_path?: string; new_line?: number | null; head_sha?: string };
}

interface GitlabDiscussion {
  id: string;
  notes: GitlabNote[];
}

export function changeState(state: string): GithubPrListItem['state'] {
  if (state === 'merged') return 'MERGED';
  return state === 'closed' ? 'CLOSED' : 'OPEN';
}

export function toListItem(mr: GitlabMergeRequest): GithubPrListItem {
  return {
    number: mr.iid,
    title: mr.title,
    url: mr.web_url,
    state: changeState(mr.state),
    isDraft: mr.draft === true,
    author: mr.author?.username ?? null,
    headRefName: mr.source_branch,
    baseRefName: mr.target_branch,
    reviewDecision: reviewDecisionOf(mr, null),
    additions: null,
    deletions: null,
    comments: mr.user_notes_count ?? 0,
    labels: labelsOf(mr.labels),
    updatedAt: mr.updated_at,
  };
}

const LIST_STATE: Record<GithubPrListState, string> = {
  open: 'opened',
  closed: 'closed',
  merged: 'merged',
};

export async function listChanges(
  { client, at }: GitlabContext,
  state: GithubPrListState,
  search?: string,
): Promise<GithubPrListItem[]> {
  const mrs = await client.list<GitlabMergeRequest>(
    `${at}/merge_requests`,
    {
      state: LIST_STATE[state],
      search: search?.trim() || undefined,
      order_by: 'updated_at',
      with_labels_details: true,
    },
    LIST_LIMIT,
  );
  return mrs.map(toListItem);
}

export function changeAt({ at }: GitlabContext, number: number): string {
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new Error('The merge request number is not valid.');
  }
  return `${at}/${apiPath`merge_requests/${number}`}`;
}

export function readChange(ctx: GitlabContext, number: number): Promise<GitlabMergeRequest> {
  return ctx.client.get<GitlabMergeRequest>(changeAt(ctx, number));
}

/** The unified diff, from the raw endpoint or, on a server without it, put together from the list. */
export async function readDiff(ctx: GitlabContext, number: number): Promise<string> {
  const path = changeAt(ctx, number);
  const raw = await orNull(ctx.client.text(`${path}/raw_diffs`));
  if (raw !== null) return raw;
  return joinDiffs(await ctx.client.list<GitlabDiffEntry>(`${path}/diffs`));
}

/** GitLab leaves the counts out of a merge request, so they come from the diff, once per commit. */
const sizes = new Map<string, { additions: number; deletions: number }>();
const SIZE_CACHE_CAP = 200;

async function sizeOf(
  ctx: GitlabContext,
  mr: GitlabMergeRequest,
): Promise<{ additions: number; deletions: number }> {
  const key = `${ctx.ref.key}!${mr.iid}@${mr.sha ?? ''}`;
  const known = sizes.get(key);
  if (known) return known;
  const files = diffFiles(await readDiff(ctx, mr.iid));
  const size = {
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
  };
  if (sizes.size >= SIZE_CACHE_CAP) sizes.clear();
  sizes.set(key, size);
  return size;
}

export async function readJobs(ctx: GitlabContext, pipelineId: number): Promise<GitlabJob[]> {
  const jobs = await ctx.client.list<GitlabJob>(
    `${ctx.at}/${apiPath`pipelines/${pipelineId}/jobs`}`,
  );
  // Newest first from GitLab; by id they are in the order the stages were laid out.
  return jobs.sort((a, b) => a.id - b.id);
}

function toCheck(job: GitlabJob, runId: number): PrCheck {
  const { status, conclusion } = jobState(job.status);
  // Neither a job somebody has to start nor one that may fail stands in the way of a merge.
  const harmless =
    conclusion === 'action_required' || (conclusion === 'failure' && job.allow_failure === true);
  return {
    name: job.name,
    workflow: job.stage,
    status,
    conclusion: harmless ? 'neutral' : conclusion,
    detailsUrl: job.web_url,
    runId,
  };
}

/** A thread's id names its merge request too, since GitLab needs both to answer it. */
function threadAt(ctx: GitlabContext, threadId: string): string {
  const match = /^(\d+):([0-9a-z]+)$/i.exec(threadId);
  if (!match) throw new Error('That review thread is not valid.');
  return `${changeAt(ctx, Number(match[1]))}/${apiPath`discussions/${match[2]}`}`;
}

async function readThreads(ctx: GitlabContext, mr: GitlabMergeRequest): Promise<PrReviewThread[]> {
  const discussions = await ctx.client.list<GitlabDiscussion>(
    `${changeAt(ctx, mr.iid)}/discussions`,
    {},
    NOTE_LIMIT,
  );
  return discussions.flatMap((discussion): PrReviewThread[] => {
    const notes = discussion.notes.filter((note) => !note.system);
    const [first] = notes;
    if (!first?.resolvable) return [];
    const { position } = first;
    return [
      {
        id: `${mr.iid}:${discussion.id}`,
        isResolved: notes.every((note) => !note.resolvable || note.resolved === true),
        isOutdated: Boolean(position?.head_sha && mr.sha && position.head_sha !== mr.sha),
        // A thread on the merge request as a whole has no file, but still has to be resolved.
        path: position?.new_path ?? position?.old_path ?? 'General comment',
        line: position?.new_line ?? null,
        comments: notes.map((note) => ({
          author: note.author?.username ?? 'ghost',
          body: note.body,
          createdAt: note.created_at,
          url: `${mr.web_url}#note_${note.id}`,
        })),
      },
    ];
  });
}

/** The merge request of a branch: the open one, or else the one that moved last. */
export async function readBranchChange(
  ctx: GitlabContext,
  branch: string,
): Promise<PullRequestInfo | null> {
  const found = await ctx.client.list<GitlabMergeRequest>(
    `${ctx.at}/merge_requests`,
    { source_branch: branch, state: 'all', order_by: 'updated_at' },
    20,
  );
  // A fork can have a branch of the same name, and its merge request is not this branch's.
  const own = found.filter(
    (mr) => mr.source_project_id === undefined || mr.source_project_id === mr.project_id,
  );
  const newest = own.find((mr) => mr.state === 'opened') ?? own[0];
  if (!newest) return null;

  const mr = await readChange(ctx, newest.iid);
  const pipelineId = mr.head_pipeline?.id;
  // Each of these adds to the picture, and none is worth losing the merge request over.
  const [project, approvals, jobs, threads, size] = await Promise.all([
    orElse(readProject(ctx), null),
    orElse(ctx.client.get<GitlabApprovals>(`${changeAt(ctx, mr.iid)}/approvals`), null),
    pipelineId ? orElse(readJobs(ctx, pipelineId), []) : [],
    orElse(readThreads(ctx, mr), []),
    orElse(sizeOf(ctx, mr), { additions: 0, deletions: 0 }),
  ]);
  return {
    number: mr.iid,
    title: mr.title,
    url: mr.web_url,
    state: changeState(mr.state),
    isDraft: mr.draft === true,
    base: mr.target_branch,
    head: mr.source_branch,
    ...mergeState(mr),
    reviewDecision: reviewDecisionOf(mr, approvals),
    ...size,
    checks: jobs.map((job) => toCheck(job, pipelineId ?? 0)),
    threads,
    ...(project ? { mergeMethods: mergeMethodsOf(project) } : {}),
  };
}

const DRAFT_PREFIX = /^\s*(?:draft:|\[draft\]|\(draft\)|wip:|\[wip\])\s*/i;

export async function createChange(
  { client, at }: GitlabContext,
  change: NewChange,
): Promise<{ url: string }> {
  const title = change.title.trim();
  const mr = await client.send<GitlabMergeRequest>('POST', `${at}/merge_requests`, {
    source_branch: change.head,
    target_branch: change.base,
    title: change.draft && !DRAFT_PREFIX.test(title) ? `Draft: ${title}` : title,
    description: change.body,
  });
  if (!mr) throw new Error('GitLab did not say which merge request it created.');
  return { url: mr.web_url };
}

export async function commentOnChange(
  ctx: GitlabContext,
  number: number,
  body: string,
): Promise<void> {
  if (!body.trim()) throw new Error('The comment is empty.');
  await ctx.client.send('POST', `${changeAt(ctx, number)}/notes`, { body });
}

export async function replyToThread(
  ctx: GitlabContext,
  threadId: string,
  body: string,
): Promise<void> {
  if (!body.trim()) throw new Error('The reply is empty.');
  await ctx.client.send('POST', `${threadAt(ctx, threadId)}/notes`, { body });
}

export async function resolveThread(
  ctx: GitlabContext,
  threadId: string,
  resolved: boolean,
): Promise<void> {
  await ctx.client.send('PUT', threadAt(ctx, threadId), { resolved });
}

export async function markChangeReady(ctx: GitlabContext, number: number): Promise<void> {
  const { title } = await readChange(ctx, number);
  await ctx.client.send('PUT', changeAt(ctx, number), { title: title.replace(DRAFT_PREFIX, '') });
}

/** What GitLab means by each reason it won't merge. */
const MERGE_REFUSED: Record<string, string> = {
  conflict: 'It has conflicts with the target branch.',
  draft_status: 'It is still a draft. Mark it ready first.',
  ci_must_pass: 'The project only merges after its pipeline passed, and it has not.',
  ci_still_running: 'The pipeline is still running. Try again when it is done.',
  discussions_not_resolved: 'The project wants every thread resolved first. Some threads are open.',
  not_approved: 'It still needs an approval.',
  requested_changes: 'A reviewer requested changes.',
  not_open: 'It is not open any more.',
  need_rebase: 'It has to be rebased onto the target branch first.',
  blocked_status: 'Another merge request has to be merged first.',
  merge_request_blocked: 'Another merge request has to be merged first.',
  status_checks_must_pass: 'An external status check has not passed.',
  policies_denied: 'A security policy of the project stands in the way.',
  jira_association_missing: 'The project wants a Jira issue named in the title or description.',
  commits_status: 'The source branch is gone or has no commits.',
};

const SETTLING = new Set(['checking', 'unchecked', 'preparing', 'approvals_syncing']);
const POLL_MS = 1500;
const POLLS = 40;

/** Reads the merge request until GitLab has made up its mind about it. */
async function settled(ctx: GitlabContext, number: number): Promise<GitlabMergeRequest> {
  for (let attempt = 0; ; attempt += 1) {
    const mr = await ctx.client.get<GitlabMergeRequest>(changeAt(ctx, number), {
      include_rebase_in_progress: true,
    });
    const busy = mr.rebase_in_progress || SETTLING.has(mr.detailed_merge_status ?? '');
    if (!busy || attempt >= POLLS) return mr;
    await ctx.sleep(POLL_MS);
  }
}

/**
 * Merges the commit that is there now, and only that one: somebody pushing in between makes
 * GitLab refuse rather than merge what nobody looked at. A project that only fast-forwards gets
 * its rebase first.
 */
export async function mergeChange(
  ctx: GitlabContext,
  number: number,
  method: MergeMethod,
): Promise<void> {
  const path = changeAt(ctx, number);
  let mr = await settled(ctx, number);
  if (mr.detailed_merge_status === 'need_rebase') {
    await ctx.client.send('PUT', `${path}/rebase`);
    mr = await settled(ctx, number);
    if (mr.merge_error) throw new Error(`GitLab could not rebase it: ${mr.merge_error}`);
  }
  const reason = MERGE_REFUSED[mr.detailed_merge_status ?? ''];
  if (reason) throw new Error(reason);
  await ctx.client.send('PUT', `${path}/merge`, {
    ...(mr.sha ? { sha: mr.sha } : {}),
    squash: method === 'squash',
  });
}

import type {
  GithubReviewFilter,
  GithubReviewPullRequest,
  GithubReviewRequestItem,
} from '../../../shared/apiTypes';
import type { PullRequestReviewPayload } from '../../git/pullRequests';
import { apiPath, GitlabApiError } from '../../gitlab/client';
import { LineRefusedError } from '../types';
import {
  changeAt,
  changeState,
  type GitlabMergeRequest,
  readChange,
  readDiff,
  toListItem,
} from './changes';
import { type GitlabContext, orElse, orNull } from './context';
import { diffFiles, linePositions } from './diff';
import { type GitlabApprovals, type GitlabUser, jobState, reviewDecisionOf } from './map';

/** Merge requests somebody asked the user to review, and the review that comes out of it. */

/** Each one costs a request of its own to see whether the user already reviewed it. */
const REVIEW_LIMIT = 30;

interface GitlabReviewer {
  user: GitlabUser;
  state: string;
}

const PENDING_STATES = new Set(['unreviewed', 'review_started', 'unapproved']);

async function reviewersOf(ctx: GitlabContext, number: number): Promise<GitlabReviewer[]> {
  return orElse(ctx.client.list<GitlabReviewer>(`${changeAt(ctx, number)}/reviewers`), []);
}

export async function listReviewRequests(
  { client, at }: GitlabContext,
  /** A context per project, since with `everywhere` each one may be another's. */
  contextFor: (path: string, projectId: number) => GitlabContext,
  everywhere: boolean,
  filter: GithubReviewFilter,
  search?: string,
): Promise<GithubReviewRequestItem[]> {
  const me = await client.get<GitlabUser>('user');
  const mrs = await client.list<GitlabMergeRequest>(
    everywhere ? 'merge_requests' : `${at}/merge_requests`,
    {
      state: 'opened',
      reviewer_username: me.username,
      search: search?.trim() || undefined,
      order_by: 'updated_at',
      with_labels_details: true,
      ...(everywhere ? { scope: 'all' } : {}),
    },
    REVIEW_LIMIT,
  );
  const items = await Promise.all(
    mrs.map(async (mr): Promise<GithubReviewRequestItem | null> => {
      const path = mr.references?.full?.replace(/!\d+$/, '');
      if (!path) return null;
      const ctx = contextFor(path, mr.project_id);
      const reviewers = await reviewersOf(ctx, mr.iid);
      const mine = reviewers.find((one) => one.user.username === me.username);
      const waiting = !mine || PENDING_STATES.has(mine.state);
      if (waiting !== (filter === 'waiting')) return null;
      return {
        ...toListItem(mr),
        repo: ctx.ref.key,
        createdAt: mr.created_at,
        requestedFromYou: true,
        teams: [],
      };
    }),
  );
  return items.filter((item): item is GithubReviewRequestItem => item !== null);
}

function checksOf(status: string | undefined): GithubReviewPullRequest['checks'] {
  if (!status) return null;
  const { status: state, conclusion } = jobState(status);
  if (state !== 'completed') return 'pending';
  if (conclusion === 'success') return 'passing';
  return conclusion === 'failure' ? 'failing' : null;
}

const REVIEW_STATE: Record<string, string> = {
  approved: 'APPROVED',
  requested_changes: 'CHANGES_REQUESTED',
  reviewed: 'COMMENTED',
};

export async function readReviewChange(
  ctx: GitlabContext,
  number: number,
): Promise<GithubReviewPullRequest | null> {
  const mr = await orNull(readChange(ctx, number));
  if (!mr) return null;
  const path = changeAt(ctx, number);
  const [diff, approvals, commits, reviewers, me] = await Promise.all([
    readDiff(ctx, number),
    orElse(ctx.client.get<GitlabApprovals>(`${path}/approvals`), null),
    orElse(ctx.client.count(`${path}/commits`), null),
    reviewersOf(ctx, number),
    ctx.client.get<GitlabUser>('user'),
  ]);
  const files = diffFiles(diff);
  const own = reviewers.find((one) => one.user.username === me.username)?.state ?? '';
  const mine = REVIEW_STATE[own];
  return {
    repo: ctx.ref.key,
    number: mr.iid,
    title: mr.title,
    url: mr.web_url,
    body: mr.description ?? '',
    author: mr.author?.username ?? null,
    isDraft: mr.draft === true,
    state: changeState(mr.state),
    headRefName: mr.source_branch,
    baseRefName: mr.target_branch,
    headRefOid: mr.diff_refs?.head_sha ?? mr.sha ?? '',
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    changedFiles: files.length,
    commits: commits ?? 0,
    checks: checksOf(mr.head_pipeline?.status),
    reviewDecision: reviewDecisionOf(mr, approvals),
    viewerReview: mine ? { state: mine, submittedAt: null } : null,
    files,
    createdAt: mr.created_at,
    updatedAt: mr.updated_at,
  };
}

/** Saves every line comment as a draft first, so a refused one leaves nothing behind. */
async function postLineComments(
  ctx: GitlabContext,
  number: number,
  mr: GitlabMergeRequest,
  review: PullRequestReviewPayload,
): Promise<void> {
  const refs = mr.diff_refs;
  if (!refs || refs.head_sha !== review.commitId) {
    throw new LineRefusedError('The branch moved since the review, so its lines no longer match.');
  }
  const path = changeAt(ctx, number);
  const positions = linePositions(await readDiff(ctx, number));
  const drafts: number[] = [];
  try {
    for (const comment of review.comments) {
      const file = positions.get(comment.path);
      const oldLine = file?.lines.get(comment.line) ?? null;
      const draft = await ctx.client.send<{ id: number }>('POST', `${path}/draft_notes`, {
        note: comment.body,
        position: {
          position_type: 'text',
          ...refs,
          old_path: file?.oldPath ?? comment.path,
          new_path: comment.path,
          new_line: comment.line,
          // GitLab finds an unchanged line only when it gets both of its numbers.
          ...(oldLine === null ? {} : { old_line: oldLine }),
        },
      });
      if (draft) drafts.push(draft.id);
    }
  } catch (error) {
    for (const id of drafts) {
      await ctx.client
        .send('DELETE', `${path}/${apiPath`draft_notes/${id}`}`)
        .catch(() => undefined);
    }
    if (error instanceof GitlabApiError && (error.status === 400 || error.status === 422)) {
      throw new LineRefusedError(error.message);
    }
    throw error;
  }
  // One at a time: publishing in bulk would also send drafts the user left on GitLab.
  for (const id of drafts) {
    await ctx.client.send('PUT', `${path}/${apiPath`draft_notes/${id}`}/publish`);
  }
}

const CHANGES_NOT_MARKED =
  'The review is posted, but this GitLab server did not mark it as changes requested.';

/**
 * Asks for changes with GitLab's quick action, since its REST API has no call for it. A server
 * that does not know the command takes it for a comment, so that comment is removed again.
 */
async function requestChanges(ctx: GitlabContext, number: number): Promise<string | undefined> {
  const command = '/request_changes';
  const path = `${changeAt(ctx, number)}/notes`;
  try {
    const note = await ctx.client.send<{ id?: number; body?: string }>('POST', path, {
      body: command,
    });
    if (!note?.id || note.body !== command) return undefined;
    await ctx.client.send('DELETE', `${path}/${note.id}`).catch(() => undefined);
    return CHANGES_NOT_MARKED;
  } catch (error) {
    if (error instanceof GitlabApiError && error.kind === 'unauthorized') throw error;
    return CHANGES_NOT_MARKED;
  }
}

export async function submitReview(
  ctx: GitlabContext,
  number: number,
  review: PullRequestReviewPayload,
): Promise<{ url: string; note?: string }> {
  const mr = await readChange(ctx, number);
  if (review.comments.length > 0) await postLineComments(ctx, number, mr, review);
  if (review.body.trim()) {
    await ctx.client.send('POST', `${changeAt(ctx, number)}/notes`, { body: review.body });
  }
  if (review.event === 'APPROVE') {
    await ctx.client.send('POST', `${changeAt(ctx, number)}/approve`, { sha: review.commitId });
  }
  const note = review.event === 'REQUEST_CHANGES' ? await requestChanges(ctx, number) : undefined;
  return { url: mr.web_url, ...(note ? { note } : {}) };
}

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type MergeMethod,
  type PrReviewThread,
  type PullRequestInfo,
  parsePrView,
  parseReviewThreads,
} from '@runova/core';
import type { MergeStep, MergeStepResult } from '../../shared/apiTypes';
import { githubRepoForFolder } from '../pipelines/githubActions';
import { assertRepoName, ghErrorMessage, ghGraphql, runGh } from './githubCli';
import { checkoutBranch, deleteBranch, git, primaryRemote, worktreeHolding } from './plumbing';

/** What `gh pr view` is asked for; everything the Pull request tab shows comes from this. */
const PR_FIELDS = [
  'number',
  'title',
  'url',
  'state',
  'isDraft',
  'baseRefName',
  'headRefName',
  'mergeable',
  'mergeStateStatus',
  'reviewDecision',
  'additions',
  'deletions',
  'statusCheckRollup',
].join(',');

const THREADS_QUERY = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      reviewThreads(first: 100) {
        nodes {
          id isResolved isOutdated path line
          comments(first: 50) { nodes { author { login } body createdAt url } }
        }
      }
    }
  }
}`;

const REPLY_MUTATION = `mutation($threadId: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $threadId, body: $body }) {
    comment { id }
  }
}`;

const RESOLVE_MUTATION = `mutation($threadId: ID!) {
  resolveReviewThread(input: { threadId: $threadId }) { thread { id isResolved } }
}`;

const UNRESOLVE_MUTATION = `mutation($threadId: ID!) {
  unresolveReviewThread(input: { threadId: $threadId }) { thread { id isResolved } }
}`;

/** Merging, checking out and pulling can each wait on the network. */
const PR_WRITE_TIMEOUT_MS = 120_000;

/** The newest PR for the branch (open, merged or closed), or null when it never had one. */
export async function readBranchPullRequest(
  cwd: string,
  branch: string,
): Promise<PullRequestInfo | null> {
  let stdout: string;
  try {
    ({ stdout } = await runGh(['pr', 'view', branch, '--json', PR_FIELDS], {
      cwd,
      readOnly: true,
    }));
  } catch (error) {
    if (/no (open )?pull requests? found/i.test(ghErrorMessage(error))) return null;
    throw error;
  }
  const pr = parsePrView(JSON.parse(stdout));
  // Threads come from a second call; a PR whose threads can't be read is still worth showing.
  pr.threads = await readReviewThreads(cwd, pr.number).catch(() => []);
  return pr;
}

export async function readReviewThreads(cwd: string, number: number): Promise<PrReviewThread[]> {
  const repo = await githubRepoForFolder(cwd);
  if (!repo) return [];
  const data = await ghGraphql<unknown>(THREADS_QUERY, { ...repo, number });
  return parseReviewThreads({ data });
}

export async function commentOnPullRequest(
  cwd: string,
  number: number,
  body: string,
): Promise<void> {
  if (!body.trim()) throw new Error('The comment is empty.');
  await runGh(['pr', 'comment', String(number), '--body', body], { cwd });
}

export async function replyToReviewThread(threadId: string, body: string): Promise<void> {
  if (!body.trim()) throw new Error('The reply is empty.');
  await ghGraphql(REPLY_MUTATION, { threadId, body });
}

export async function setReviewThreadResolved(threadId: string, resolved: boolean): Promise<void> {
  await ghGraphql(resolved ? RESOLVE_MUTATION : UNRESOLVE_MUTATION, { threadId });
}

function assertPrNumber(number: number): void {
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new Error('The pull request number is not valid.');
  }
}

/** The diff of a pull request, in the project's repository or, with `repo`, in another one. */
export async function readPullRequestDiff(
  cwd: string,
  number: number,
  repo?: string,
): Promise<string> {
  if (repo !== undefined) assertRepoName(repo);
  const args = ['pr', 'diff', String(number), '--color', 'never'];
  if (repo !== undefined) args.push('-R', repo);
  const { stdout } = await runGh(args, { cwd, readOnly: true });
  return stdout;
}

export interface PullRequestReviewPayload {
  commitId: string;
  event: 'COMMENT' | 'REQUEST_CHANGES' | 'APPROVE';
  body: string;
  comments: { path: string; line: number; side: 'RIGHT'; body: string }[];
}

/**
 * Posts one review with its line comments. The payload goes through a file (`--input`), so a long
 * review never hits the command line's length limit and no text is read as a flag or an @file.
 */
export async function submitPullRequestReview(
  repo: string,
  number: number,
  review: PullRequestReviewPayload,
): Promise<{ url: string }> {
  assertRepoName(repo);
  assertPrNumber(number);
  const dir = await mkdtemp(join(tmpdir(), 'runova-review-'));
  const file = join(dir, 'review.json');
  try {
    await writeFile(
      file,
      JSON.stringify({
        commit_id: review.commitId,
        event: review.event,
        body: review.body,
        comments: review.comments,
      }),
      'utf8',
    );
    const { stdout } = await runGh([
      'api',
      '-H',
      'Accept: application/vnd.github+json',
      '-X',
      'POST',
      `repos/${repo}/pulls/${number}/reviews`,
      '--input',
      file,
    ]);
    const answer = JSON.parse(stdout) as { html_url?: string };
    return { url: answer.html_url ?? `https://github.com/${repo}/pull/${number}` };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function markPullRequestReady(cwd: string, number: number): Promise<void> {
  await runGh(['pr', 'ready', String(number)], { cwd });
}

function failure(step: MergeStep, error: unknown): MergeStepResult {
  return { step, ok: false, message: ghErrorMessage(error) };
}

/**
 * After a merge: switch to the base branch, bring it up to date, and delete the merged branch
 * here and on GitHub. Stops at the first step that fails, since each needs the one before it.
 *
 * In a linked worktree the base is often checked out in another worktree (the main checkout,
 * usually), and git refuses to check one branch out twice. Then this worktree is parked on the
 * base's latest commit instead, and the base is pulled where it is open.
 */
export async function cleanupAfterMerge(
  cwd: string,
  { base, head }: { base: string; head: string },
): Promise<MergeStepResult[]> {
  const holder = await worktreeHolding(cwd, base);
  if (holder) return cleanupBesideWorktree(cwd, { base, head, holder });

  const steps: MergeStepResult[] = [];
  try {
    await checkoutBranch(cwd, base);
    steps.push({ step: 'checkout', ok: true, message: `Switched to ${base}.` });
  } catch (error) {
    steps.push(failure('checkout', error));
    return steps;
  }

  try {
    // --prune drops the remote-tracking ref GitHub may have deleted on merge.
    await git(cwd, ['pull', '--ff-only', '--prune'], PR_WRITE_TIMEOUT_MS);
    steps.push({ step: 'pull', ok: true, message: `${base} is up to date.` });
  } catch (error) {
    steps.push(failure('pull', error));
    return steps;
  }

  steps.push(await deleteMergedBranch(cwd, base, head));
  return steps;
}

/**
 * Cleanup for when `base` is open in the worktree at `holder`: detach this one at the remote's
 * `base`, delete `head`, then pull `base` over in `holder`. The pull goes last because that
 * checkout is one the user is not looking at (it may have changes of its own or no upstream),
 * and a failure there should not stop the branch from being deleted.
 */
async function cleanupBesideWorktree(
  cwd: string,
  { base, head, holder }: { base: string; head: string; holder: string },
): Promise<MergeStepResult[]> {
  const steps: MergeStepResult[] = [];
  try {
    const remote = await primaryRemote(cwd);
    if (remote) await git(cwd, ['fetch', '--prune', remote], PR_WRITE_TIMEOUT_MS);
    await git(cwd, ['checkout', '--detach', remote ? `${remote}/${base}` : base]);
    steps.push({
      step: 'checkout',
      ok: true,
      message: `${base} is open in the worktree at ${holder}, so this worktree now sits on its latest commit (detached). Remove the worktree once you are done with it.`,
    });
  } catch (error) {
    steps.push(failure('checkout', error));
    return steps;
  }

  const deleted = await deleteMergedBranch(cwd, base, head);
  steps.push(deleted);
  if (!deleted.ok) return steps;

  try {
    await git(holder, ['pull', '--ff-only', '--prune'], PR_WRITE_TIMEOUT_MS);
    steps.push({ step: 'pull', ok: true, message: `${base} is up to date in ${holder}.` });
  } catch (error) {
    steps.push({
      step: 'pull',
      ok: false,
      message: `Could not update ${base} in ${holder}: ${ghErrorMessage(error)}`,
    });
  }
  return steps;
}

async function deleteMergedBranch(
  cwd: string,
  base: string,
  head: string,
): Promise<MergeStepResult> {
  if (head === base) {
    return { step: 'delete', ok: false, message: `Not deleting ${head}, it is the base branch.` };
  }
  try {
    // Forced: a squash or rebase merge leaves the branch looking unmerged to git.
    const message = await deleteBranch(cwd, head, { deleteRemote: true, force: true });
    return { step: 'delete', ok: true, message };
  } catch (error) {
    const reason = ghErrorMessage(error);
    if (/remote ref does not exist|was not found/i.test(reason)) {
      return { step: 'delete', ok: true, message: `${head} was already deleted.` };
    }
    return { step: 'delete', ok: false, message: reason };
  }
}

export interface MergePullRequestInput {
  number: number;
  base: string;
  head: string;
  method: MergeMethod;
  /** Switch to the base, pull, and delete the branch locally and on GitHub afterwards. */
  cleanup: boolean;
}

export async function ghMerge(cwd: string, number: number, method: MergeMethod): Promise<void> {
  await runGh(['pr', 'merge', String(number), `--${method}`], {
    cwd,
    timeout: PR_WRITE_TIMEOUT_MS,
  });
}

/** Merges through `merge`, which is gh unless the project is on another host, then cleans up. */
export async function mergePullRequest(
  cwd: string,
  input: MergePullRequestInput,
  merge: { run: () => Promise<void>; sigil: string } = {
    run: () => ghMerge(cwd, input.number, input.method),
    sigil: '#',
  },
): Promise<{ ok: boolean; merged: boolean; steps: MergeStepResult[] }> {
  // Checked first: merging and then failing to switch branches would leave the user on a
  // branch that no longer exists on GitHub, with their changes in the way.
  if (input.cleanup) {
    const dirty = (await git(cwd, ['status', '--porcelain'])).trim();
    if (dirty) {
      return {
        ok: false,
        merged: false,
        steps: [
          {
            step: 'merge',
            ok: false,
            message:
              'You have uncommitted changes. Commit or discard them first, so switching branches after the merge cannot lose them.',
          },
        ],
      };
    }
  }

  try {
    await merge.run();
  } catch (error) {
    return { ok: false, merged: false, steps: [failure('merge', error)] };
  }
  const merged: MergeStepResult = {
    step: 'merge',
    ok: true,
    message: `Merged ${merge.sigil}${input.number} into ${input.base}.`,
  };
  if (!input.cleanup) return { ok: true, merged: true, steps: [merged] };

  const cleanup = await cleanupAfterMerge(cwd, input);
  return {
    ok: cleanup.every((step) => step.ok),
    merged: true,
    steps: [merged, ...cleanup],
  };
}

import {
  MAX_REVIEW_FINDINGS,
  planPullRequestReview,
  REVIEW_SEVERITIES,
  type ReviewFinding,
} from '@runova/core';
import { ipcMain } from 'electron';
import type {
  GithubCreateIssueInput,
  GithubHubResult,
  GithubIssueActionResult,
  GithubIssueListState,
  GithubListInput,
  GithubPrListState,
  GithubReleaseInput,
  GithubReviewFilter,
  GithubReviewListInput,
  GithubReviewPullRequestInput,
  GithubReviewScope,
  GithubSetIssueStateInput,
  PullRequestReviewEvent,
  SubmitReviewInput,
  SubmitReviewResult,
} from '../../shared/apiTypes';
import { IPC } from '../../shared/ipcChannels';
import { classifyGhError } from '../git/githubAccount';
import { assertRepoName, isGhCliAvailable } from '../git/githubCli';
import {
  createIssue,
  type GithubRepoRef,
  listIssues,
  listPullRequests,
  listReleases,
  listReviewRequests,
  readRelease,
  readRepoOverview,
  readReviewPullRequest,
  setIssueState,
} from '../git/githubHub';
import { readPullRequestDiff, submitPullRequestReview } from '../git/pullRequests';
import { githubRepoForFolder } from '../pipelines/githubActions';
import { findProjectScope } from '../worktrees/resolve';

const PR_STATES: readonly GithubPrListState[] = ['open', 'closed', 'merged'];
const ISSUE_STATES: readonly GithubIssueListState[] = ['open', 'closed'];
const REVIEW_SCOPES: readonly GithubReviewScope[] = ['repo', 'all'];
const REVIEW_FILTERS: readonly GithubReviewFilter[] = ['waiting', 'reviewed'];
const REVIEW_EVENTS: readonly PullRequestReviewEvent[] = ['COMMENT', 'REQUEST_CHANGES', 'APPROVE'];
const PATH_LIMIT = 1024;
const FINDING_TITLE_LIMIT = 300;
const FINDING_BODY_LIMIT = 10_000;
/** A commit id: hex, as GitHub gives it. */
const COMMIT_ID = /^[0-9a-f]{7,64}$/i;
/** GitHub's answer when a line comment points at a line the diff does not show. */
const LINE_REFUSED =
  /line could not be resolved|pull_request_review_thread|must be part of the diff|\bposition\b|\bpath\b.*\bdiff\b/i;
const SEARCH_LIMIT = 256;
const TITLE_LIMIT = 256;
const BODY_LIMIT = 65_536;
const TAG_LIMIT = 255;
/** A tag can hold almost anything, but never a control character. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

function invalid(what: string): Error {
  return new Error(`Invalid GitHub request: ${what}.`);
}

function readState<State extends string>(value: unknown, allowed: readonly State[]): State {
  if (typeof value !== 'string' || !allowed.includes(value as State)) throw invalid('state');
  return value as State;
}

function readSearch(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || value.length > SEARCH_LIMIT) throw invalid('search');
  return value;
}

function readObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) throw invalid('input');
  return value as Record<string, unknown>;
}

function readProjectId(value: unknown): string {
  if (typeof value !== 'string' || !value) throw invalid('project');
  return value;
}

interface RepoContext {
  github: GithubRepoRef | null;
  cliAvailable: boolean;
}

async function repoContext(projectId: string): Promise<RepoContext> {
  const project = await findProjectScope(projectId);
  if (!project) throw new Error(`Project ${projectId} not found`);
  const [github, cliAvailable] = await Promise.all([
    githubRepoForFolder(project.folderPath),
    isGhCliAvailable(),
  ]);
  return { github, cliAvailable };
}

/** Runs one read for a project's GitHub repo and says plainly why it could not, when it can't. */
async function hubRead<T>(
  projectId: string,
  read: (ref: GithubRepoRef) => Promise<T>,
): Promise<GithubHubResult<T>> {
  return hubReadAny(projectId, (ref) => read(ref as GithubRepoRef), true);
}

/**
 * Same as hubRead, but for reads that work without the project's own repository (review
 * requests across GitHub, a pull request in another repository). With `needsRepo` false the
 * read gets null when the project is not on GitHub, and only a missing or signed-out gh stops it.
 */
async function hubReadAny<T>(
  projectId: string,
  read: (ref: GithubRepoRef | null) => Promise<T>,
  needsRepo: boolean,
): Promise<GithubHubResult<T>> {
  const { github, cliAvailable } = await repoContext(projectId);
  if (!github && needsRepo) {
    return {
      ok: false,
      cliAvailable,
      authenticated: true,
      onGithub: false,
      error: "This project's origin remote is not on GitHub.",
    };
  }
  if (!cliAvailable) {
    return {
      ok: false,
      cliAvailable: false,
      authenticated: false,
      onGithub: true,
      error: 'GitHub CLI (gh) is not installed.',
    };
  }
  try {
    return {
      ok: true,
      cliAvailable,
      authenticated: true,
      onGithub: true,
      data: await read(github),
    };
  } catch (error) {
    const { authenticated, message } = classifyGhError(error);
    return { ok: false, cliAvailable, authenticated, onGithub: true, error: message };
  }
}

/** Runs one change on a project's GitHub issue, with any failure handed back as a value. */
async function issueAction(
  projectId: string,
  action: (ref: GithubRepoRef) => Promise<{ number: number; url: string }>,
): Promise<GithubIssueActionResult> {
  const { github, cliAvailable } = await repoContext(projectId);
  if (!github) return { ok: false, error: "This project's origin remote is not on GitHub." };
  if (!cliAvailable) return { ok: false, error: 'GitHub CLI (gh) is not installed.' };
  try {
    return { ok: true, ...(await action(github)) };
  } catch (error) {
    return { ok: false, error: classifyGhError(error).message };
  }
}

function readListInput<State extends string>(
  raw: unknown,
  states: readonly State[],
): { projectId: string; state: State; search: string | undefined } {
  const input = readObject(raw) as Partial<GithubListInput<State>>;
  return {
    projectId: readProjectId(input.projectId),
    state: readState(input.state, states),
    search: readSearch(input.search),
  };
}

function readRepo(value: unknown): GithubRepoRef & { fullName: string } {
  if (typeof value !== 'string') throw invalid('repository');
  try {
    assertRepoName(value);
  } catch {
    throw invalid('repository');
  }
  const [owner, repo] = value.split('/');
  return { owner, repo, fullName: value };
}

function readNumber(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw invalid(what);
  return value;
}

function readText(value: unknown, limit: number, what: string, required = false): string {
  if (typeof value !== 'string' || value.length > limit) throw invalid(what);
  if (required && !value.trim()) throw invalid(what);
  return value;
}

function readFinding(value: unknown): ReviewFinding {
  const raw = readObject(value);
  const path = readText(raw.path, PATH_LIMIT, 'finding path', true).trim();
  if (CONTROL_CHARACTER.test(path)) throw invalid('finding path');
  const line = raw.line === null || raw.line === undefined ? null : readNumber(raw.line, 'line');
  const severity = readState(raw.severity, REVIEW_SEVERITIES);
  return {
    id: readText(raw.id, 64, 'finding id'),
    path,
    line,
    severity,
    title: readText(raw.title, FINDING_TITLE_LIMIT, 'finding title', true).trim(),
    body: readText(raw.body, FINDING_BODY_LIMIT, 'finding body'),
  };
}

function readSubmitReview(raw: unknown): Omit<SubmitReviewInput, 'repo'> & {
  repo: ReturnType<typeof readRepo>;
} {
  const input = readObject(raw) as Partial<Record<keyof SubmitReviewInput, unknown>>;
  const commitId = input.commitId;
  if (typeof commitId !== 'string' || !COMMIT_ID.test(commitId)) throw invalid('commit');
  if (!Array.isArray(input.findings) || input.findings.length > MAX_REVIEW_FINDINGS) {
    throw invalid('findings');
  }
  return {
    projectId: readProjectId(input.projectId),
    repo: readRepo(input.repo),
    number: readNumber(input.number, 'pull request number'),
    commitId,
    event: readState(input.event, REVIEW_EVENTS),
    summary: readText(input.summary, BODY_LIMIT, 'summary'),
    findings: input.findings.map(readFinding),
  };
}

/**
 * Posts the findings the user kept as one review. The diff is read again here, so which finding
 * can sit on a line is decided against what GitHub has now. When GitHub still refuses a line
 * (the branch moved since the review), the review goes again with every finding in its text.
 */
async function submitReview(raw: unknown): Promise<SubmitReviewResult> {
  const input = readSubmitReview(raw);
  if (input.event !== 'APPROVE' && !input.summary.trim() && input.findings.length === 0) {
    return { ok: false, error: 'Write a summary or keep at least one finding.' };
  }
  const project = await findProjectScope(input.projectId);
  if (!project) throw new Error(`Project ${input.projectId} not found`);
  const repo = input.repo.fullName;
  try {
    const diff = await readPullRequestDiff(project.folderPath, input.number, repo);
    const post = (inline: boolean) => {
      const plan = planPullRequestReview({
        summary: input.summary,
        findings: input.findings,
        diff,
        inline,
      });
      return submitPullRequestReview(repo, input.number, {
        commitId: input.commitId,
        event: input.event,
        body: plan.body,
        comments: plan.comments,
      }).then(({ url }) => ({ url, inlineComments: plan.comments.length }));
    };
    const inline = planPullRequestReview({
      summary: input.summary,
      findings: input.findings,
      diff,
    }).comments.length;
    try {
      return { ok: true, ...(await post(true)), folded: false };
    } catch (error) {
      const message = classifyGhError(error).message;
      if (inline === 0 || !LINE_REFUSED.test(message)) throw error;
      return { ok: true, ...(await post(false)), folded: true };
    }
  } catch (error) {
    return { ok: false, error: classifyGhError(error).message };
  }
}

export function registerGithubHandlers(): void {
  ipcMain.handle(IPC.github.overview, (_event, projectId: unknown) =>
    hubRead(readProjectId(projectId), readRepoOverview),
  );

  ipcMain.handle(IPC.github.pullRequests, (_event, raw: unknown) => {
    const { projectId, state, search } = readListInput(raw, PR_STATES);
    return hubRead(projectId, (ref) => listPullRequests(ref, state, search));
  });

  ipcMain.handle(IPC.github.issues, (_event, raw: unknown) => {
    const { projectId, state, search } = readListInput(raw, ISSUE_STATES);
    return hubRead(projectId, (ref) => listIssues(ref, state, search));
  });

  ipcMain.handle(IPC.github.releases, (_event, projectId: unknown) =>
    hubRead(readProjectId(projectId), listReleases),
  );

  ipcMain.handle(IPC.github.release, (_event, raw: unknown) => {
    const input = readObject(raw) as Partial<GithubReleaseInput>;
    const projectId = readProjectId(input.projectId);
    const tag = input.tagName;
    if (typeof tag !== 'string' || !tag || tag.length > TAG_LIMIT || CONTROL_CHARACTER.test(tag)) {
      throw invalid('tag');
    }
    return hubRead(projectId, (ref) => readRelease(ref, tag));
  });

  ipcMain.handle(IPC.github.createIssue, (_event, raw: unknown) => {
    const input = readObject(raw) as Partial<GithubCreateIssueInput>;
    const projectId = readProjectId(input.projectId);
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || title.length > TITLE_LIMIT) throw invalid('title');
    if (typeof input.body !== 'string' || input.body.length > BODY_LIMIT) throw invalid('body');
    const body = input.body;
    return issueAction(projectId, (ref) => createIssue(ref, title, body));
  });

  ipcMain.handle(IPC.github.setIssueState, (_event, raw: unknown) => {
    const input = readObject(raw) as Partial<GithubSetIssueStateInput>;
    const projectId = readProjectId(input.projectId);
    const number = input.number;
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) {
      throw invalid('issue number');
    }
    const state = readState(input.state, ISSUE_STATES);
    return issueAction(projectId, (ref) => setIssueState(ref, number, state));
  });

  ipcMain.handle(IPC.github.reviewRequests, (_event, raw: unknown) => {
    const input = readObject(raw) as Partial<Record<keyof GithubReviewListInput, unknown>>;
    const projectId = readProjectId(input.projectId);
    const scope = readState(input.scope, REVIEW_SCOPES);
    const filter = readState(input.filter, REVIEW_FILTERS);
    const search = readSearch(input.search);
    return hubReadAny(
      projectId,
      (ref) => listReviewRequests(scope === 'repo' ? ref : null, filter, search),
      scope === 'repo',
    );
  });

  ipcMain.handle(IPC.github.reviewPullRequest, (_event, raw: unknown) => {
    const input = readObject(raw) as Partial<Record<keyof GithubReviewPullRequestInput, unknown>>;
    const projectId = readProjectId(input.projectId);
    const { owner, repo } = readRepo(input.repo);
    const number = readNumber(input.number, 'pull request number');
    return hubReadAny(projectId, () => readReviewPullRequest({ owner, repo }, number), false);
  });

  ipcMain.handle(IPC.github.submitReview, (_event, raw: unknown) => submitReview(raw));
}

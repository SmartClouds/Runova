import {
  MAX_REVIEW_FINDINGS,
  planPullRequestReview,
  REVIEW_SEVERITIES,
  type ReviewFinding,
} from '@runova/core';
import { ipcMain } from 'electron';
import type {
  ForgeFields,
  GithubCreateIssueInput,
  GithubHubResult,
  GithubIssueActionResult,
  GithubIssueListState,
  GithubListInput,
  GithubNotifications,
  GithubPrListState,
  GithubReleaseInput,
  GithubReviewFilter,
  GithubReviewListInput,
  GithubReviewPullRequestInput,
  GithubReviewScope,
  GithubSetIssueStateInput,
  GitOpResult,
  PullRequestReviewEvent,
  SubmitReviewInput,
  SubmitReviewResult,
} from '../../shared/apiTypes';
import { IPC } from '../../shared/ipcChannels';
import { createGithubForge, type Forge, forgeForFolder, LineRefusedError } from '../forge';
import { findProjectScope } from '../worktrees/resolve';

const PR_STATES: readonly GithubPrListState[] = ['open', 'closed', 'merged'];
const ISSUE_STATES: readonly GithubIssueListState[] = ['open', 'closed'];
const REVIEW_SCOPES: readonly GithubReviewScope[] = ['repo', 'all'];
const REVIEW_FILTERS: readonly GithubReviewFilter[] = ['waiting', 'reviewed'];
const REVIEW_EVENTS: readonly PullRequestReviewEvent[] = ['COMMENT', 'REQUEST_CHANGES', 'APPROVE'];
const PATH_LIMIT = 1024;
const REPO_LIMIT = 1024;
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

interface ForgeContext {
  forge: Forge;
  /** False when the project's remote is on no host the app works with. */
  hosted: boolean;
  /** Goes with every answer: the GitLab project, or the unknown host that may be one. */
  fields: ForgeFields;
}

async function forgeContext(projectId: string): Promise<ForgeContext> {
  const project = await findProjectScope(projectId);
  if (!project) throw new Error(`Project ${projectId} not found`);
  const { home, forge } = await forgeForFolder(project.folderPath);
  if (forge) return { forge, hosted: true, fields: forge.fields };
  return {
    // Without a host of its own, a project can still show what GitHub asks of the user.
    forge: createGithubForge(project.folderPath, null),
    hosted: false,
    fields: home.kind === 'unknown' ? { unknownServer: home.baseUrl } : {},
  };
}

const NOT_HOSTED = "This project's origin remote is not on GitHub or a connected GitLab server.";

/** Runs one read on a project's host and says plainly why it could not, when it can't. */
function hubRead<T>(
  projectId: string,
  read: (forge: Forge) => Promise<T>,
): Promise<GithubHubResult<T>> {
  return hubReadAny(projectId, read, true);
}

/**
 * Same as hubRead, but for reads that work without the project's own repository (review
 * requests across a host, a pull request in another repository). With `needsRepo` false a project
 * that is on no host asks GitHub, and only a missing or signed-out gh stops it.
 */
async function hubReadAny<T>(
  projectId: string,
  read: (forge: Forge) => Promise<T>,
  needsRepo: boolean,
): Promise<GithubHubResult<T>> {
  const { forge, hosted, fields } = await forgeContext(projectId);
  if (!hosted && needsRepo) {
    return {
      ok: false,
      cliAvailable: true,
      authenticated: true,
      onGithub: false,
      ...fields,
      error: NOT_HOSTED,
    };
  }
  const unavailable = await forge.unavailable();
  if (unavailable) return { ok: false, onGithub: true, ...fields, ...unavailable };
  try {
    return {
      ok: true,
      cliAvailable: true,
      authenticated: true,
      onGithub: true,
      ...fields,
      data: await read(forge),
    };
  } catch (error) {
    const { authenticated, access, message } = forge.explain(error);
    return {
      ok: false,
      cliAvailable: true,
      authenticated,
      onGithub: true,
      ...fields,
      ...(access ? { access } : {}),
      error: message,
    };
  }
}

/** Runs one change on a project's issue, with any failure handed back as a value. */
async function issueAction(
  projectId: string,
  action: (forge: Forge) => Promise<{ number: number; url: string }>,
): Promise<GithubIssueActionResult> {
  const { forge, hosted } = await forgeContext(projectId);
  if (!hosted) return { ok: false, error: NOT_HOSTED };
  const unavailable = await forge.unavailable();
  if (unavailable) return { ok: false, error: unavailable.error };
  try {
    return { ok: true, ...(await action(forge)) };
  } catch (error) {
    return { ok: false, error: forge.explain(error).message };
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

/** A repository name from the renderer, checked by the host it would be sent to. */
async function readRepo(projectId: string, value: unknown): Promise<string> {
  if (typeof value !== 'string' || value.length > REPO_LIMIT) throw invalid('repository');
  const { forge } = await forgeContext(projectId);
  await forge.checkRepo(value).catch(() => {
    throw invalid('repository');
  });
  return value;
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

function readSubmitReview(raw: unknown): Omit<SubmitReviewInput, 'repo'> & { repo: unknown } {
  const input = readObject(raw) as Partial<Record<keyof SubmitReviewInput, unknown>>;
  const commitId = input.commitId;
  if (typeof commitId !== 'string' || !COMMIT_ID.test(commitId)) throw invalid('commit');
  if (!Array.isArray(input.findings) || input.findings.length > MAX_REVIEW_FINDINGS) {
    throw invalid('findings');
  }
  return {
    projectId: readProjectId(input.projectId),
    repo: input.repo,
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
  const repo = await readRepo(input.projectId, input.repo);
  const { forge } = await forgeContext(input.projectId);
  try {
    const diff = await forge.diff(input.number, repo);
    const post = (inline: boolean) => {
      const plan = planPullRequestReview({
        summary: input.summary,
        findings: input.findings,
        diff,
        inline,
      });
      return forge
        .submitReview(repo, input.number, {
          commitId: input.commitId,
          event: input.event,
          body: plan.body,
          comments: plan.comments,
        })
        .then(({ url, note }) => ({
          url,
          inlineComments: plan.comments.length,
          ...(note ? { note } : {}),
        }));
    };
    const inline = planPullRequestReview({
      summary: input.summary,
      findings: input.findings,
      diff,
    }).comments.length;
    try {
      return { ok: true, ...(await post(true)), folded: false };
    } catch (error) {
      const refused =
        error instanceof LineRefusedError || LINE_REFUSED.test(forge.explain(error).message);
      if (inline === 0 || !refused) throw error;
      return { ok: true, ...(await post(false)), folded: true };
    }
  } catch (error) {
    return { ok: false, error: forge.explain(error).message };
  }
}

export function registerGithubHandlers(): void {
  ipcMain.handle(IPC.github.overview, (_event, projectId: unknown) =>
    hubRead(readProjectId(projectId), (forge) => forge.overview()),
  );

  ipcMain.handle(IPC.github.pullRequests, (_event, raw: unknown) => {
    const { projectId, state, search } = readListInput(raw, PR_STATES);
    return hubRead(projectId, (forge) => forge.changes(state, search));
  });

  ipcMain.handle(IPC.github.issues, (_event, raw: unknown) => {
    const { projectId, state, search } = readListInput(raw, ISSUE_STATES);
    return hubRead(projectId, (forge) => forge.issues(state, search));
  });

  ipcMain.handle(IPC.github.releases, (_event, projectId: unknown) =>
    hubRead(readProjectId(projectId), (forge) => forge.releases()),
  );

  ipcMain.handle(IPC.github.release, (_event, raw: unknown) => {
    const input = readObject(raw) as Partial<GithubReleaseInput>;
    const projectId = readProjectId(input.projectId);
    const tag = input.tagName;
    if (typeof tag !== 'string' || !tag || tag.length > TAG_LIMIT || CONTROL_CHARACTER.test(tag)) {
      throw invalid('tag');
    }
    return hubRead(projectId, (forge) => forge.release(tag));
  });

  ipcMain.handle(IPC.github.createIssue, (_event, raw: unknown) => {
    const input = readObject(raw) as Partial<GithubCreateIssueInput>;
    const projectId = readProjectId(input.projectId);
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || title.length > TITLE_LIMIT) throw invalid('title');
    if (typeof input.body !== 'string' || input.body.length > BODY_LIMIT) throw invalid('body');
    const body = input.body;
    return issueAction(projectId, (forge) => forge.createIssue(title, body));
  });

  ipcMain.handle(IPC.github.setIssueState, (_event, raw: unknown) => {
    const input = readObject(raw) as Partial<GithubSetIssueStateInput>;
    const projectId = readProjectId(input.projectId);
    const number = input.number;
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) {
      throw invalid('issue number');
    }
    const state = readState(input.state, ISSUE_STATES);
    return issueAction(projectId, (forge) => forge.setIssueState(number, state));
  });

  ipcMain.handle(IPC.github.reviewRequests, (_event, raw: unknown) => {
    const input = readObject(raw) as Partial<Record<keyof GithubReviewListInput, unknown>>;
    const projectId = readProjectId(input.projectId);
    const scope = readState(input.scope, REVIEW_SCOPES);
    const filter = readState(input.filter, REVIEW_FILTERS);
    const search = readSearch(input.search);
    return hubReadAny(
      projectId,
      (forge) => forge.reviewRequests(scope, filter, search),
      scope === 'repo',
    );
  });

  ipcMain.handle(IPC.github.reviewPullRequest, async (_event, raw: unknown) => {
    const input = readObject(raw) as Partial<Record<keyof GithubReviewPullRequestInput, unknown>>;
    const projectId = readProjectId(input.projectId);
    const number = readNumber(input.number, 'pull request number');
    const repo = await readRepo(projectId, input.repo);
    return hubReadAny(projectId, (forge) => forge.reviewChange(repo, number), false);
  });

  ipcMain.handle(IPC.github.submitReview, (_event, raw: unknown) => submitReview(raw));

  ipcMain.handle(
    IPC.github.notifications,
    async (_event, projectId: unknown): Promise<GithubNotifications> => {
      const { forge } = await forgeContext(readProjectId(projectId));
      return forge.notifications();
    },
  );

  ipcMain.handle(
    IPC.github.markNotificationRead,
    async (_event, projectId: unknown, id: unknown): Promise<GitOpResult> => {
      const { forge } = await forgeContext(readProjectId(projectId));
      return forge.markNotificationRead(readText(id, 64, 'notification id', true));
    },
  );

  ipcMain.handle(
    IPC.github.markNotificationsRead,
    async (_event, projectId: unknown): Promise<GitOpResult> => {
      const { forge } = await forgeContext(readProjectId(projectId));
      return forge.markNotificationsRead();
    },
  );
}

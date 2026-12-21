import {
  buildFindingsReviewPrompt,
  buildLocalReviewInstructions,
  buildLocalReviewPrompt,
  buildPrTextPrompt,
  commentableLines,
  EFFORT_LABELS,
  forgeWords,
  getCliDefinition,
  launchDefaultArgs,
  type MergeMethod,
  type Project,
  parsePrText,
  parseReviewFindings,
} from '@runova/core';
import { ipcMain } from 'electron';
import type {
  CleanupAfterMergeInput,
  LocalReviewInput,
  MergePullRequestIpcInput,
  MergePullRequestResult,
  PrActionResult,
  PrCommentInput,
  PrThreadReplyInput,
  PrThreadResolveInput,
  PullRequestStatus,
  RequestedReviewInput,
  RequestedReviewResult,
  SuggestGitTextResult,
  SuggestPullRequestTextResult,
} from '../../shared/apiTypes';
import { IPC } from '../../shared/ipcChannels';
import { cancelHeadlessPrompt, runHeadlessCliPrompt } from '../cli/headlessPrompt';
import { createGithubForge, type Forge, forgeForFolder } from '../forge';
import { ghErrorMessage, isGhCliAvailable } from '../git/githubCli';
import { currentBranch, detectDefaultBranch, gitOrNull, primaryRemote } from '../git/plumbing';
import { cleanupAfterMerge, mergePullRequest } from '../git/pullRequests';
import { schedulePipelineCheck } from '../pipelines/watcher';
import { findProjectScope } from '../worktrees/resolve';

const MERGE_METHODS: readonly MergeMethod[] = ['squash', 'merge', 'rebase'];

/** gh's wording when it has no account to use, across the versions in the wild. */
const SIGNED_OUT = /gh auth login|not logged in|authentication required|HTTP 401|bad credentials/i;

/** Big diffs are cut so the review prompt stays within what a CLI will take as an argument. */
const REVIEW_DIFF_LIMIT = 120_000;

/** The user's own review prompt, before the diff is attached. */
const REVIEW_INSTRUCTIONS_LIMIT = 20_000;

async function getProject(projectId: string): Promise<Project> {
  const project = await findProjectScope(projectId);
  if (!project) throw new Error(`Project ${projectId} not found`);
  return project;
}

/** The host of a project's remote. One without a known host gets gh, which says what is wrong. */
async function forgeOf(folder: string): Promise<Forge> {
  return (await forgeForFolder(folder)).forge ?? createGithubForge(folder, null);
}

/** Runs one change on the project's host, with any failure handed back as a value. */
async function runOn(
  projectId: string,
  action: (forge: Forge) => Promise<unknown>,
): Promise<PrActionResult> {
  const { folderPath } = await getProject(projectId);
  return run(async () => action(await forgeOf(folderPath)));
}

async function run(action: () => Promise<unknown>): Promise<PrActionResult> {
  try {
    await action();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: ghErrorMessage(error) };
  }
}

/** Where the branch would merge into, as a ref git can count and log against. */
async function baseRef(cwd: string, base: string): Promise<string> {
  const remote = await primaryRemote(cwd);
  return remote ? `${remote}/${base}` : base;
}

export async function readStatus(projectId: string): Promise<PullRequestStatus> {
  const cwd = (await getProject(projectId)).folderPath;
  const [{ home, forge }, branch, remote] = await Promise.all([
    forgeForFolder(cwd),
    currentBranch(cwd).catch(() => ''),
    primaryRemote(cwd),
  ]);
  const defaultBranch = await detectDefaultBranch(cwd, remote);
  const upstream = (await gitOrNull(cwd, ['rev-parse', '--abbrev-ref', '@{upstream}']))?.trim();
  const range = upstream
    ? '@{upstream}..HEAD'
    : `${await baseRef(cwd, defaultBranch ?? 'main')}..HEAD`;
  const ahead = Number.parseInt((await gitOrNull(cwd, ['rev-list', '--count', range])) ?? '', 10);
  const dirty = ((await gitOrNull(cwd, ['status', '--porcelain'])) ?? '').trim().length > 0;

  const github = home.kind === 'github' ? { owner: home.repo.owner, repo: home.repo.repo } : null;
  const onGitlab = forge?.kind === 'gitlab';
  const unavailable = onGitlab ? await forge.unavailable() : null;
  // Asked even without a GitHub remote, since what to do first is to install gh.
  const cliAvailable = onGitlab || (await isGhCliAvailable());
  const status: PullRequestStatus = {
    cliAvailable,
    authenticated: unavailable?.authenticated ?? true,
    github,
    branch: branch || null,
    defaultBranch,
    onDefaultBranch: Boolean(branch) && branch === defaultBranch,
    ahead: Number.isFinite(ahead) ? ahead : 0,
    hasUpstream: Boolean(upstream),
    dirty,
    pr: null,
    ...forge?.fields,
    ...(home.kind === 'unknown' ? { unknownServer: home.baseUrl } : {}),
    ...(unavailable?.access ? { access: unavailable.access } : {}),
  };
  if (!cliAvailable || !forge || unavailable || !branch || status.onDefaultBranch) return status;

  try {
    status.pr = await forge.branchChange(branch);
  } catch (error) {
    if (onGitlab) {
      const { authenticated, access, message } = forge.explain(error);
      status.authenticated = authenticated;
      if (access) status.access = access;
      else status.error = message;
      return status;
    }
    const message = ghErrorMessage(error);
    if (SIGNED_OUT.test(message)) status.authenticated = false;
    else status.error = message;
  }
  return status;
}

export async function suggestPullRequestText(
  projectId: string,
  requestId: string,
  base: string,
): Promise<SuggestPullRequestTextResult> {
  const project = await getProject(projectId);
  const cwd = project.folderPath;
  const range = `${await baseRef(cwd, base)}..HEAD`;
  const subjects = ((await gitOrNull(cwd, ['log', '--format=%s', range])) ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const diffStat = (await gitOrNull(cwd, ['diff', '--shortstat', range])) ?? '';
  const prompt = buildPrTextPrompt(base, subjects, diffStat, (await forgeOf(cwd)).kind);
  const result = await runHeadlessCliPrompt(prompt, cwd, {
    requestId,
    preferredCliId: project.cliId,
  });
  if (!result.ok) {
    return {
      ok: false,
      cliName: result.cliName,
      error: result.error,
      cancelled: result.cancelled,
    };
  }
  return { ok: true, ...parsePrText(result.text), cliName: result.cliName };
}

/**
 * The model and effort flags for a review, from what the renderer sent. A model that reads as a
 * flag is dropped, so a typed name can only ever be the model flag's value.
 */
function reviewRunArgs(cliId: string, input: LocalReviewInput): string[] {
  const model = typeof input.model === 'string' ? input.model.trim() : '';
  const effort =
    typeof input.effort === 'string' && Object.hasOwn(EFFORT_LABELS, input.effort)
      ? input.effort
      : undefined;
  return launchDefaultArgs(cliId, {
    model: model && !model.startsWith('-') && model.length <= 200 ? model : undefined,
    effort,
  });
}

/**
 * A read-only review of the branch's pull request. `input` is the desktop's setup (the prompt the
 * user kept, the CLI, model and effort); without it (the phone asks this way) the default prompt
 * runs on the project's CLI.
 */
export async function reviewPullRequestLocally(
  projectId: string,
  requestId: string,
  input?: LocalReviewInput,
): Promise<SuggestGitTextResult> {
  const given = typeof input?.instructions === 'string' ? input.instructions.trim() : null;
  if (given === '') return { ok: false, error: 'The review prompt is empty.' };
  if (given && given.length > REVIEW_INSTRUCTIONS_LIMIT) {
    return {
      ok: false,
      error: `The review prompt is too long. Keep it under ${REVIEW_INSTRUCTIONS_LIMIT.toLocaleString('en-US')} characters.`,
    };
  }
  const cliId =
    typeof input?.cliId === 'string' && getCliDefinition(input.cliId) ? input.cliId : null;
  const project = await getProject(projectId);
  const cwd = project.folderPath;
  const branch = await currentBranch(cwd);
  const forge = await forgeOf(cwd);
  const pr = branch ? await forge.branchChange(branch).catch(() => null) : null;
  if (!pr) {
    return {
      ok: false,
      error: `This branch has no ${forgeWords(forge.kind).change} to review.`,
    };
  }
  const instructions = given ?? buildLocalReviewInstructions(pr, forge.kind);
  let diff: string;
  try {
    diff = await forge.diff(pr.number);
  } catch (error) {
    return { ok: false, error: ghErrorMessage(error) };
  }
  // A CLI the user picked runs or fails as itself: another one would not know its model flags.
  const result = await runHeadlessCliPrompt(
    buildLocalReviewPrompt(instructions, cutDiff(diff)),
    cwd,
    {
      requestId,
      preferredCliId: cliId ?? project.cliId,
      strictCli: cliId !== null,
      runArgs: cliId && input ? reviewRunArgs(cliId, input) : undefined,
    },
  );
  return {
    ok: result.ok,
    text: result.text,
    cliName: result.cliName,
    error: result.error,
    cancelled: result.cancelled,
  };
}

function cutDiff(diff: string): string {
  return diff.length > REVIEW_DIFF_LIMIT
    ? `${diff.slice(0, REVIEW_DIFF_LIMIT)}

(diff cut here, read the rest from the repository)`
    : diff;
}

/**
 * A read-only review of a pull request someone asked the user to review, in any repository. The
 * diff comes from its host (no checkout needed), the CLI answers with findings in a fixed JSON
 * shape, and each finding says whether GitHub can place it on a line of the diff. A CLI that
 * answers in prose still gives a review: its text comes back as the summary.
 */
export async function reviewRequestedPullRequest(
  projectId: string,
  requestId: string,
  input: RequestedReviewInput | undefined,
): Promise<RequestedReviewResult> {
  if (!input || typeof input !== 'object') return { ok: false, error: 'Nothing to review.' };
  const project = await getProject(projectId);
  const cwd = project.folderPath;
  const forge = await forgeOf(cwd);
  try {
    await forge.checkRepo(input.repo);
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
  if (typeof input.number !== 'number' || !Number.isSafeInteger(input.number) || input.number < 1) {
    return { ok: false, error: 'The pull request number is not valid.' };
  }
  const instructions = typeof input.instructions === 'string' ? input.instructions.trim() : '';
  if (!instructions) return { ok: false, error: 'The review prompt is empty.' };
  if (instructions.length > REVIEW_INSTRUCTIONS_LIMIT) {
    return {
      ok: false,
      error: `The review prompt is too long. Keep it under ${REVIEW_INSTRUCTIONS_LIMIT.toLocaleString('en-US')} characters.`,
    };
  }
  const cliId =
    typeof input.cliId === 'string' && getCliDefinition(input.cliId) ? input.cliId : null;
  let diff: string;
  try {
    diff = await forge.diff(input.number, input.repo);
  } catch (error) {
    return { ok: false, error: ghErrorMessage(error) };
  }
  const result = await runHeadlessCliPrompt(
    buildFindingsReviewPrompt(instructions, cutDiff(diff)),
    cwd,
    {
      requestId,
      preferredCliId: cliId ?? project.cliId,
      strictCli: cliId !== null,
      runArgs: cliId ? reviewRunArgs(cliId, input) : undefined,
    },
  );
  if (!result.ok || !result.text) {
    return {
      ok: false,
      cliName: result.cliName ?? undefined,
      error: result.cancelled ? undefined : (result.error ?? 'The CLI did not return a review.'),
      cancelled: result.cancelled,
    };
  }
  const parsed = parseReviewFindings(result.text);
  if (!parsed) {
    return {
      ok: true,
      cliName: result.cliName ?? undefined,
      summary: result.text.trim(),
      findings: [],
      unstructured: true,
    };
  }
  const lines = commentableLines(diff);
  return {
    ok: true,
    cliName: result.cliName ?? undefined,
    summary: parsed.summary,
    unstructured: false,
    findings: parsed.findings.map((finding) => ({
      ...finding,
      onDiff: finding.line !== null && !!lines.get(finding.path)?.has(finding.line),
    })),
  };
}

export async function commentOnProjectPullRequest(input: PrCommentInput): Promise<PrActionResult> {
  return runOn(input.projectId, (forge) => forge.comment(input.number, input.body));
}

export function replyToThread(input: PrThreadReplyInput): Promise<PrActionResult> {
  return runOn(input.projectId, (forge) => forge.reply(input.threadId, input.body));
}

export function resolveThread(input: PrThreadResolveInput): Promise<PrActionResult> {
  return runOn(input.projectId, (forge) => forge.resolveThread(input.threadId, input.resolved));
}

export function markPullRequestReady(projectId: string, number: number): Promise<PrActionResult> {
  return runOn(projectId, (forge) => forge.markReady(number));
}

/** Merges on the project's host, then cleans up locally when asked, step by step. */
export async function mergeProjectPullRequest(
  input: MergePullRequestIpcInput,
): Promise<MergePullRequestResult> {
  if (!MERGE_METHODS.includes(input.method)) {
    return {
      ok: false,
      merged: false,
      steps: [{ step: 'merge', ok: false, message: `Unknown merge method "${input.method}".` }],
    };
  }
  const cwd = (await getProject(input.projectId)).folderPath;
  const { number, base, head, method, cleanup } = input;
  const { forge } = await forgeForFolder(cwd);
  const merge =
    forge?.kind === 'gitlab' ? { run: () => forge.merge(number, method), sigil: '!' } : undefined;
  const change = { number, base, head, method, cleanup };
  const result = await (merge
    ? mergePullRequest(cwd, change, merge)
    : mergePullRequest(cwd, change));
  if (result.merged) schedulePipelineCheck(input.projectId);
  return result;
}

/** After a merge made elsewhere: back to the base, pull it, and delete the merged branch. */
export async function cleanupProjectAfterMerge(
  input: CleanupAfterMergeInput,
): Promise<MergePullRequestResult> {
  const cwd = (await getProject(input.projectId)).folderPath;
  const steps = await cleanupAfterMerge(cwd, { base: input.base, head: input.head });
  return { ok: steps.every((step) => step.ok), merged: true, steps };
}

export function registerPullRequestHandlers(): void {
  ipcMain.handle(
    IPC.pullRequests.status,
    (_event, projectId: string): Promise<PullRequestStatus> => readStatus(projectId),
  );

  ipcMain.handle(
    IPC.pullRequests.suggestText,
    (_event, projectId: string, requestId: string, base: string) =>
      suggestPullRequestText(projectId, requestId, base),
  );

  ipcMain.handle(
    IPC.pullRequests.localReview,
    (_event, projectId: string, requestId: string, input?: LocalReviewInput) =>
      reviewPullRequestLocally(projectId, requestId, input),
  );

  ipcMain.handle(
    IPC.pullRequests.requestedReview,
    (_event, projectId: string, requestId: string, input?: RequestedReviewInput) =>
      reviewRequestedPullRequest(projectId, requestId, input),
  );

  ipcMain.handle(IPC.pullRequests.cancelAi, (_event, requestId: string): boolean =>
    cancelHeadlessPrompt(requestId),
  );

  ipcMain.handle(IPC.pullRequests.comment, (_event, input: PrCommentInput) =>
    commentOnProjectPullRequest(input),
  );

  ipcMain.handle(IPC.pullRequests.replyThread, (_event, input: PrThreadReplyInput) =>
    replyToThread(input),
  );

  ipcMain.handle(IPC.pullRequests.resolveThread, (_event, input: PrThreadResolveInput) =>
    resolveThread(input),
  );

  ipcMain.handle(IPC.pullRequests.markReady, (_event, projectId: string, number: number) =>
    markPullRequestReady(projectId, number),
  );

  ipcMain.handle(IPC.pullRequests.merge, (_event, input: MergePullRequestIpcInput) =>
    mergeProjectPullRequest(input),
  );

  ipcMain.handle(IPC.pullRequests.cleanup, (_event, input: CleanupAfterMergeInput) =>
    cleanupProjectAfterMerge(input),
  );
}

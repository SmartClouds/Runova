import {
  checkBucket,
  type MergeMethod,
  mergeBlockers,
  type PrReviewThread,
  type PullRequestInfo,
  summarizeChecks,
  versionOnChannel,
  type WorktreeInfo,
} from '@runova/core';
import type {
  ManageGitBranch,
  ManageGitCommit,
  ManageGitCommitDetail,
  ManageGitDiff,
  ManageGitDiffLine,
  ManageGitHistory,
  ManageGitImageDiff,
  ManageGitImageSide,
  ManageGitMergeCheck,
  ManageGitMergeResult,
  ManageGitPrCheck,
  ManageGitPrMergeResult,
  ManageGitPrThread,
  ManageGitStash,
  ManageGitWorktree,
  ManageGitWorktreeRemoval,
} from '@runova/protocol';
import type {
  ApplyVersionInput,
  ApplyVersionResult,
  CleanupAfterMergeInput,
  CreatePullRequestInput,
  CreatePullRequestResult,
  CreateTagInput,
  GitApplyLinesInput,
  GitBranchHistory,
  GitCommitInfo,
  GitDiscardResult,
  GitImageDiff,
  GitLineRanges,
  GitOpResult,
  GitTagInfo,
  MergePullRequestIpcInput,
  MergePullRequestResult,
  PrActionResult,
  PrCommentInput,
  ProjectForgeHome,
  PrThreadReplyInput,
  PrThreadResolveInput,
  PullRequestStatus,
  ResolveConflictWithAiResult,
  SuggestGitTextResult,
  SuggestPullRequestTextResult,
  SuggestTagResult,
  SwapVersionFileInput,
  WorkspaceGitState,
  WorktreeMergePreflight,
  WorktreeMergeResult,
  WorktreeRemovePreflight,
} from '../../../shared/apiTypes';
import type { HistoryPage } from '../../git/plumbing';
import type { GitCommitDetail } from '../../git/workspaceGit';
import { hostKindOf, hostProblemOf } from './forgeWords';
import { ManageError, type ManageMethods } from './session';

type Calls = ManageMethods['calls'];
export type GitChangeSide = 'staged' | 'unstaged' | 'untracked';

export interface StashOptions {
  message: string | undefined;
  /** Takes new files along too. */
  includeUntracked: boolean;
  /** Leaves what is staged in place as well as in the stash. */
  keepIndex: boolean;
}

/** Where a diff can be read from: the three change groups, and a file in conflict as it is on disk. */
export type GitDiffSideAll = GitChangeSide | 'conflict';

export interface RawGitDiff {
  binary: boolean;
  tooLarge: boolean;
  /** `git diff` output, for a file git already tracks. */
  raw: string;
  /** The whole text of a new file, which git has nothing to compare with. */
  untracked: string | null;
  /** The whole text of a file in conflict, markers and all. */
  conflict?: string | null;
  /** The blob ids of both versions, as the desktop's own diff viewer has them. */
  originalId?: string;
  modifiedId?: string;
}

export interface DiffOptions {
  /** Leaves out changes that are only whitespace, as `git diff -w` does. */
  hideWhitespace: boolean;
}

/** What the git methods need from the rest of the app. */
export interface ManageGitDeps {
  state(projectId: string): Promise<WorkspaceGitState>;
  /** The host of the project's remote, for the phone to use its words. */
  host(projectId: string): Promise<ProjectForgeHome>;
  diff(
    projectId: string,
    path: string,
    side: GitDiffSideAll,
    origPath: string | undefined,
    options: DiffOptions,
  ): Promise<RawGitDiff>;
  /** Stages, unstages or discards some lines of one file, as the desktop's diff viewer does. */
  applyLines(
    projectId: string,
    input: Omit<GitApplyLinesInput, 'projectId'>,
  ): Promise<GitDiscardResult>;
  imageDiff(
    projectId: string,
    path: string,
    side: GitChangeSide,
    origPath: string | undefined,
  ): Promise<GitImageDiff>;
  /** A page of a branch's history, the current branch when none is named. */
  history(
    projectId: string,
    branch: string | undefined,
    page: Required<HistoryPage>,
  ): Promise<GitBranchHistory>;
  commitDetail(projectId: string, hash: string): Promise<GitCommitDetail>;
  /** One file as a commit changed it, as `git diff` output against the commit's first parent. */
  commitDiff(
    projectId: string,
    hash: string,
    path: string,
    origPath: string | undefined,
  ): Promise<RawGitDiff>;
  commitImageDiff(
    projectId: string,
    hash: string,
    path: string,
    origPath: string | undefined,
  ): Promise<GitImageDiff>;
  branches(projectId: string): Promise<ManageGitBranch[]>;
  stashes(projectId: string): Promise<ManageGitStash[]>;
  stage(projectId: string, paths: string[]): Promise<GitOpResult>;
  unstage(projectId: string, paths: string[]): Promise<GitOpResult>;
  discard(
    projectId: string,
    paths: string[],
    side: 'unstaged' | 'untracked',
  ): Promise<GitDiscardResult>;
  /** Puts back what a discard on this project threw away, for a few minutes after. */
  undoDiscard(projectId: string, token: string): Promise<GitOpResult>;
  commit(projectId: string, message: string, push: boolean): Promise<GitOpResult>;
  fetch(projectId: string): Promise<GitOpResult>;
  pull(projectId: string): Promise<GitOpResult>;
  push(projectId: string): Promise<GitOpResult>;
  /** Fetch, pull, then push the current branch, as the desktop's sync button does. */
  sync(projectId: string): Promise<GitOpResult>;
  checkout(projectId: string, name: string): Promise<GitOpResult>;
  createBranch(projectId: string, name: string): Promise<GitOpResult>;
  deleteBranch(
    projectId: string,
    name: string,
    options: { deleteRemote: boolean; force: boolean },
  ): Promise<GitOpResult>;
  renameBranch(
    projectId: string,
    from: string,
    to: string,
    updateRemote: boolean,
  ): Promise<GitOpResult>;
  /** Makes a branch the project's main one, on its host too when the host can be told. */
  setDefaultBranch(projectId: string, name: string): Promise<GitOpResult>;
  worktrees(projectId: string): Promise<WorktreeInfo[]>;
  /** Makes a worktree where Settings puts new ones, as the desktop's New worktree dialog does. */
  worktreeCreate(
    projectId: string,
    input: { branch: string; mode: 'new' | 'existing'; base: string | null },
  ): Promise<WorktreeInfo>;
  worktreeRemovePreflight(projectId: string, id: string): Promise<WorktreeRemovePreflight>;
  worktreeRemove(
    projectId: string,
    id: string,
    options: { force: boolean; deleteBranch: boolean },
  ): Promise<string>;
  worktreeMergePreflight(projectId: string, id: string): Promise<WorktreeMergePreflight>;
  /** Merges a worktree's branch into its base, in the main checkout. */
  worktreeMerge(projectId: string, id: string): Promise<WorktreeMergeResult>;
  /** Brings the base's new commits into the worktree. */
  worktreeMergeBaseIn(projectId: string, id: string): Promise<WorktreeMergeResult>;
  worktreePrune(projectId: string): Promise<void>;
  stashPush(projectId: string, options: StashOptions): Promise<GitOpResult>;
  stashPop(projectId: string, ref: string): Promise<GitOpResult>;
  stashApply(projectId: string, ref: string): Promise<GitOpResult>;
  stashDrop(projectId: string, ref: string): Promise<GitOpResult>;
  resolve(projectId: string, path: string, pick: 'ours' | 'theirs'): Promise<GitOpResult>;
  abort(projectId: string): Promise<GitOpResult>;
  tags(projectId: string): Promise<GitTagInfo>;
  suggestTag(projectId: string, requestId: string): Promise<SuggestTagResult>;
  createTag(input: CreateTagInput): Promise<GitOpResult>;
  deleteTag(projectId: string, tag: string, remote: boolean): Promise<GitOpResult>;
  prStatus(projectId: string): Promise<PullRequestStatus>;
  suggestPrText(
    projectId: string,
    requestId: string,
    base: string,
  ): Promise<SuggestPullRequestTextResult>;
  createPr(input: CreatePullRequestInput): Promise<CreatePullRequestResult>;
  reviewPr(projectId: string, requestId: string): Promise<SuggestGitTextResult>;
  prComment(input: PrCommentInput): Promise<PrActionResult>;
  prReply(input: PrThreadReplyInput): Promise<PrActionResult>;
  prResolveThread(input: PrThreadResolveInput): Promise<PrActionResult>;
  prMarkReady(projectId: string, number: number): Promise<PrActionResult>;
  prMerge(input: MergePullRequestIpcInput): Promise<MergePullRequestResult>;
  prCleanup(input: CleanupAfterMergeInput): Promise<MergePullRequestResult>;
  applyVersion(
    input: ApplyVersionInput,
    onLines: (lines: string[]) => void,
  ): Promise<ApplyVersionResult>;
  cancelVersion(requestId: string): boolean;
  swapVersionFile(input: SwapVersionFileInput): Promise<GitOpResult>;
  suggestCommitMessage(
    projectId: string,
    requestId: string,
    scope: 'staged' | 'all',
  ): Promise<SuggestGitTextResult>;
  suggestBranchName(projectId: string, requestId: string): Promise<SuggestGitTextResult>;
  resolveWithAi(
    projectId: string,
    path: string,
    requestId: string,
  ): Promise<ResolveConflictWithAiResult>;
  cancelAi(requestId: string): boolean;
}

/** The next release of each size after `latest`, keeping whatever comes before the number. */
export function nextVersions(latest: string | null): {
  patch: string;
  minor: string;
  major: string;
} {
  const match = latest?.match(/^(.*?)(\d+)\.(\d+)\.(\d+)(-[\w.]+)?$/);
  if (!match) return { patch: 'v0.0.1', minor: 'v0.1.0', major: 'v1.0.0' };
  const [, prefix = '', a = '0', b = '0', c = '0', pre] = match;
  const [major, minor, patch] = [Number(a), Number(b), Number(c)];
  return {
    patch: `${prefix}${major}.${minor}.${pre ? patch : patch + 1}`,
    minor: `${prefix}${major}.${pre && patch === 0 ? minor : minor + 1}.0`,
    major: `${prefix}${pre && minor === 0 && patch === 0 ? major : major + 1}.0.0`,
  };
}

/** Every next tag on every release channel, with the repository's own prefix kept. */
export function tagChannels(latest: string | null, recent: readonly string[]) {
  const prefix = latest?.match(/^(.*?)\d+\.\d+\.\d+/)?.[1] ?? 'v';
  const next = nextVersions(latest);
  return (['stable', 'beta', 'preview'] as const).map((channel) => ({
    channel,
    options: (['patch', 'minor', 'major'] as const).map((kind) => ({
      kind,
      tag: `${prefix}${versionOnChannel(next[kind].slice(prefix.length), channel, prefix, recent)}`,
    })),
  }));
}

function suggestion(result: SuggestGitTextResult) {
  return {
    ok: result.ok,
    text: result.text ?? null,
    cliName: result.cliName ?? null,
    error: result.error ?? null,
    cancelled: result.cancelled === true,
  };
}

/** Past these a diff is no use on a phone, and would only cost its memory. */
const MAX_DIFF_LINES = 3000;
const MAX_DIFF_CHARS = 256 * 1024;
const MAX_PATHS = 1000;
/** The desktop's own cap on picked line ranges. */
const MAX_LINE_RANGES = 10_000;
/** A side of a picture past this is not sent to a phone. */
const MAX_PHONE_IMAGE_BYTES = 1024 * 1024;
const BLOB_ID = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** A commit id, short or full. Never a ref name or anything git could read as an option. */
const COMMIT_ID = /^[0-9a-f]{7,64}$/i;
/** Commits on one page of history, when the phone doesn't say. */
const HISTORY_PAGE = 50;
const MAX_HISTORY_PAGE = 100;
/** Files of one commit sent to a phone. */
const MAX_COMMIT_FILES = 500;
/** A conflict marker: seven of one character, alone or followed by a space and a label. */
const CONFLICT_MARKER = /^(<{7}|={7}|>{7}|\|{7})( |$)/;
const MAX_MESSAGE_CHARS = 16 * 1024;
const MAX_PR_BODY = 64 * 1024;

/** What a phone is sent of a pull request's review: enough to read, never a whole archive. */
const MAX_PR_THREADS = 100;
const MAX_THREAD_COMMENTS = 50;
const MAX_COMMENT_CHARS = 8_000;
const MAX_PR_CHECKS = 100;

const MERGE_METHODS: readonly MergeMethod[] = ['squash', 'merge', 'rebase'];

function clip(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

function wireCheck(check: PullRequestInfo['checks'][number]): ManageGitPrCheck {
  return { name: check.name, state: checkBucket(check), url: check.detailsUrl };
}

function wireThread(thread: PrReviewThread): ManageGitPrThread {
  return {
    id: thread.id,
    path: thread.path,
    line: thread.line,
    resolved: thread.isResolved,
    outdated: thread.isOutdated,
    comments: thread.comments.slice(0, MAX_THREAD_COMMENTS).map((comment) => ({
      author: comment.author,
      body: clip(comment.body, MAX_COMMENT_CHARS),
      at: comment.createdAt,
    })),
  };
}

/** The step that went wrong, or the last one when all went through. */
function wirePrMerge(result: MergePullRequestResult): ManageGitPrMergeResult {
  const failed = result.steps.find((step) => !step.ok);
  const last = result.steps.at(-1);
  return {
    ok: result.ok,
    merged: result.merged,
    message: (failed ?? last)?.message ?? (result.merged ? 'Merged.' : 'It was not merged.'),
    steps: result.steps.map((step) => ({ step: step.step, ok: step.ok, message: step.message })),
  };
}

function prNumber(params: unknown): number {
  const number = field(params, 'number');
  if (typeof number !== 'number' || !Number.isInteger(number) || number <= 0) {
    throw new ManageError('bad-params', 'Say which pull or merge request.');
  }
  return number;
}

function done(
  result: PrActionResult,
  said: string,
  failed: string,
): { ok: boolean; message: string } {
  return result.ok ? { ok: true, message: said } : { ok: false, message: result.error ?? failed };
}
const MAX_VERSION_RUNS = 10;
const MAX_VERSION_LINES = 8;

interface VersionRun {
  projectId: string;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  lines: string[];
  result: ApplyVersionResult | null;
  /** Each file in the run, and whether the run's edit is what is on disk now. */
  kept: Map<string, boolean>;
}
const NOT_SHOWN: Pick<ManageGitDiff, 'tooLarge' | 'lines'> = { tooLarge: true, lines: [] };

const HEADER =
  /^(diff --git |index |similarity index |rename (from|to) |old mode |new mode |new file mode |deleted file mode )/;

function capped(lines: ManageGitDiffLine[]): Pick<ManageGitDiff, 'tooLarge' | 'lines'> {
  const chars = lines.reduce((total, line) => total + line.text.length, 0);
  if (lines.length > MAX_DIFF_LINES || chars > MAX_DIFF_CHARS) return NOT_SHOWN;
  return { tooLarge: false, lines };
}

const HUNK_START = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * The changed lines of `git diff` output, without its file headers. Each line carries its number
 * in the version it is in, worked out from its hunk's header.
 */
export function parseUnifiedDiff(raw: string): Pick<ManageGitDiff, 'tooLarge' | 'lines'> {
  const lines: ManageGitDiffLine[] = [];
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;
  for (const line of raw.split('\n')) {
    if (line.startsWith('@@')) {
      inHunk = true;
      const start = HUNK_START.exec(line);
      oldLine = start ? Number(start[1]) : 0;
      newLine = start ? Number(start[2]) : 0;
      lines.push({ kind: 'hunk', text: line });
    } else if (!inHunk) {
      if (HEADER.test(line)) continue;
    } else if (line.startsWith('+')) {
      lines.push({ kind: 'add', text: line.slice(1), newLine: newLine++ });
    } else if (line.startsWith('-')) {
      lines.push({ kind: 'del', text: line.slice(1), oldLine: oldLine++ });
    } else if (line.startsWith(' ')) {
      lines.push({ kind: 'ctx', text: line.slice(1), oldLine: oldLine++, newLine: newLine++ });
    }
  }
  return capped(lines);
}

function textLines(text: string): string[] {
  const body = text.endsWith('\n') ? text.slice(0, -1) : text;
  return body.split('\n');
}

/** A new file, as every line added. */
export function untrackedLines(text: string): Pick<ManageGitDiff, 'tooLarge' | 'lines'> {
  return capped(
    textLines(text).map((line, index) => ({
      kind: 'add' as const,
      text: line,
      newLine: index + 1,
    })),
  );
}

/** A file in conflict as it is on disk, with its markers picked out. */
export function conflictLines(text: string): Pick<ManageGitDiff, 'tooLarge' | 'lines'> {
  return capped(
    textLines(text).map((line, index) => ({
      kind: CONFLICT_MARKER.test(line) ? ('marker' as const) : ('ctx' as const),
      text: line,
      newLine: index + 1,
    })),
  );
}

function field(params: unknown, name: string): unknown {
  return (params as Record<string, unknown> | null | undefined)?.[name];
}

function text(
  params: unknown,
  name: string,
  say: string,
  limit = Number.POSITIVE_INFINITY,
): string {
  const value = field(params, name);
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > limit) {
    throw new ManageError('bad-params', say);
  }
  return value;
}

function project(params: unknown): string {
  return text(params, 'projectId', 'Say which project.');
}

function requestOf(params: unknown): string {
  const value = text(params, 'requestId', 'Say which request.');
  if (value.length > 128) throw new ManageError('bad-params', 'That request is not valid.');
  return value;
}

function paths(params: unknown): string[] {
  const value = field(params, 'paths');
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_PATHS ||
    !value.every((path) => typeof path === 'string' && path.length > 0)
  ) {
    throw new ManageError('bad-params', 'Say which files.');
  }
  return value as string[];
}

function oneOf<T extends string>(params: unknown, name: string, allowed: readonly T[]): T {
  const value = field(params, name);
  if (!allowed.includes(value as T)) {
    throw new ManageError('bad-params', `That is not a valid ${name}.`);
  }
  return value as T;
}

function flag(params: unknown, name: string): boolean {
  const value = field(params, name);
  if (value === undefined || value === null) return false;
  if (typeof value !== 'boolean') throw new ManageError('bad-params', `${name} is yes or no.`);
  return value;
}

/** One side's picked lines: 1-based ranges in order, as the desktop's line actions take them. */
function lineRangeList(value: unknown): [number, number][] {
  if (!Array.isArray(value) || value.length > MAX_LINE_RANGES) {
    throw new ManageError('bad-params', 'Those lines could not be read.');
  }
  return value.map((range) => {
    const [from, to] = Array.isArray(range) && range.length === 2 ? range : [];
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
      throw new ManageError('bad-params', 'Those lines could not be read.');
    }
    return [from, to];
  });
}

function lineRanges(params: unknown): GitLineRanges {
  const value = field(params, 'ranges') as Record<string, unknown> | null | undefined;
  if (!value || typeof value !== 'object') {
    throw new ManageError('bad-params', 'Pick some lines first.');
  }
  const ranges = {
    original: lineRangeList(value.original),
    modified: lineRangeList(value.modified),
  };
  if (ranges.original.length === 0 && ranges.modified.length === 0) {
    throw new ManageError('bad-params', 'Pick some lines first.');
  }
  return ranges;
}

/** A version of a file as git stores it: a sha-1 or sha-256 blob id, and nothing else. */
function blobId(params: unknown, name: string): string {
  const value = field(params, name);
  if (typeof value !== 'string' || !BLOB_ID.test(value)) {
    throw new ManageError('bad-params', 'Open the file again; the lines are out of date.');
  }
  return value;
}

/** A whole number from the phone, or the fallback when it sent none. */
function count(params: unknown, name: string, fallback: number, min: number, max: number): number {
  const value = field(params, name);
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new ManageError('bad-params', `That ${name} can't be read.`);
  }
  return value;
}

function commitId(params: unknown): string {
  const value = field(params, 'hash');
  if (typeof value !== 'string' || !COMMIT_ID.test(value)) {
    throw new ManageError('bad-params', 'That is not a commit id.');
  }
  return value;
}

function wireCommit(commit: GitCommitInfo): ManageGitCommit {
  return {
    hash: commit.hash,
    shortHash: commit.shortHash,
    author: commit.author,
    date: commit.date,
    subject: commit.subject,
    parents: commit.parents,
    tags: commit.tags,
  };
}

/** A picture for a phone: both sides, or neither when one is past what a phone is sent. */
function phoneImage(path: string, image: GitImageDiff): ManageGitImageDiff {
  const tooBig = (part: ManageGitImageSide | null) =>
    part !== null && part.bytes > MAX_PHONE_IMAGE_BYTES;
  if (image.tooLarge || tooBig(image.original) || tooBig(image.modified)) {
    return { path, original: null, modified: null, tooLarge: true };
  }
  return {
    path,
    original: phoneImageSide(image.original),
    modified: phoneImageSide(image.modified),
    tooLarge: false,
  };
}

function optionalPath(params: unknown): string | undefined {
  const value = field(params, 'origPath');
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** A picture's side for a phone, with only the fields the wire names. */
function phoneImageSide(side: ManageGitImageSide | null): ManageGitImageSide | null {
  return side ? { dataUrl: side.dataUrl, bytes: side.bytes } : null;
}

/** A discard token is a UUID from this computer; anything longer is not one. */
function tokenOf(params: unknown): string {
  const value = text(params, 'token', 'Say which change to put back.');
  if (value.length > 64) throw new ManageError('bad-params', 'That change is not known here.');
  return value;
}

function plain(result: GitOpResult): GitOpResult {
  return { ok: result.ok, message: result.message };
}

const MAX_BRANCH_CHARS = 255;

/** What went wrong, in the words of whatever threw. */
function reasonOf(error: unknown): string {
  return (error as Error | null)?.message?.trim() || 'Something went wrong.';
}

/** The last part of a folder's path, whichever way its separators lean. */
function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function wireWorktree(info: WorktreeInfo): ManageGitWorktree {
  return {
    id: info.id,
    folder: folderName(info.path),
    branch: info.branch,
    base: info.baseBranch,
    missing: info.missing,
    locked: info.locked,
    ...(info.status
      ? {
          changes: info.status.changes,
          ahead: info.status.ahead,
          behind: info.status.behind,
          merged: info.status.merged,
          unpushed: info.status.unpushed,
        }
      : {}),
  };
}

function wireMergeCheck(check: WorktreeMergePreflight): ManageGitMergeCheck {
  if (check.ok) return { ok: true };
  const { blocker } = check;
  switch (blocker.kind) {
    case 'worktree-dirty':
    case 'main-dirty':
      return { ok: false, blocker: blocker.kind, changes: blocker.changes };
    case 'main-not-on-base':
      return { ok: false, blocker: blocker.kind, current: blocker.current };
    default:
      return { ok: false, blocker: blocker.kind };
  }
}

async function wireMerge(run: () => Promise<WorktreeMergeResult>): Promise<ManageGitMergeResult> {
  try {
    const result = await run();
    if (result.ok) return { ok: true, message: result.message, conflicts: [] };
    return {
      ok: false,
      message: `The merge was backed out. These files clashed: ${result.conflicts.join(', ')}.`,
      conflicts: result.conflicts,
    };
  } catch (error) {
    return { ok: false, message: reasonOf(error), conflicts: [] };
  }
}

/** Git for a phone. Only names of files in a repository cross the link, never where it is. */
export function gitMethods(git: ManageGitDeps): Calls {
  /** A version run outlives the call that started it, so a dropped link can't lose the result. */
  const runs = new Map<string, VersionRun>();

  function forget(): void {
    while (runs.size > MAX_VERSION_RUNS) {
      const oldest = runs.keys().next().value;
      if (oldest === undefined) break;
      runs.delete(oldest);
    }
  }
  return {
    'git.state': async (params) => {
      const id = project(params);
      const [{ head: _head, projectPrefix: _prefix, ...state }, home] = await Promise.all([
        git.state(id),
        git.host(id).catch(() => ({ forge: null })),
      ]);
      return { ...state, host: home.forge?.kind ?? null };
    },
    'git.diff': async (params): Promise<ManageGitDiff> => {
      const path = text(params, 'path', 'Say which file.');
      const side = oneOf(params, 'side', ['staged', 'unstaged', 'untracked', 'conflict'] as const);
      const whitespace = field(params, 'whitespace');
      if (whitespace !== undefined && whitespace !== 'hide' && whitespace !== 'show') {
        throw new ManageError('bad-params', 'Whitespace is shown or hidden.');
      }
      const hideWhitespace = whitespace === 'hide';
      const raw = await git.diff(project(params), path, side, optionalPath(params), {
        hideWhitespace,
      });
      if (raw.binary || raw.tooLarge) {
        return { path, binary: raw.binary, tooLarge: raw.tooLarge, lines: [] };
      }
      const body =
        typeof raw.conflict === 'string'
          ? conflictLines(raw.conflict)
          : raw.untracked !== null
            ? untrackedLines(raw.untracked)
            : parseUnifiedDiff(raw.raw);
      // With whitespace hidden some changed lines are not on show, so no line action is offered.
      const ids =
        !hideWhitespace && raw.originalId && raw.modifiedId
          ? { originalId: raw.originalId, modifiedId: raw.modifiedId }
          : {};
      return { path, binary: false, ...body, ...ids };
    },
    'git.applyLines': async (params) => {
      const projectId = project(params);
      const side = oneOf(params, 'side', ['staged', 'unstaged', 'untracked'] as const);
      const action = oneOf(params, 'action', ['stage', 'unstage'] as const);
      // Staged lines can only be unstaged, and the others only staged.
      if ((action === 'unstage') !== (side === 'staged')) {
        throw new ManageError('bad-params', 'That change cannot be made to those lines.');
      }
      const result = await git.applyLines(projectId, {
        path: text(params, 'path', 'Say which file.'),
        side,
        action,
        ranges: lineRanges(params),
        originalId: blobId(params, 'originalId'),
        modifiedId: blobId(params, 'modifiedId'),
        origPath: optionalPath(params),
      });
      return plain(result);
    },
    'git.discardLines': async (params) => {
      const projectId = project(params);
      const result = await git.applyLines(projectId, {
        path: text(params, 'path', 'Say which file.'),
        side: oneOf(params, 'side', ['unstaged', 'untracked'] as const),
        action: 'discard',
        ranges: lineRanges(params),
        originalId: blobId(params, 'originalId'),
        modifiedId: blobId(params, 'modifiedId'),
        origPath: optionalPath(params),
      });
      return { ...plain(result), undoToken: result.undoToken ?? null };
    },
    'git.imageDiff': async (params): Promise<ManageGitImageDiff> => {
      const path = text(params, 'path', 'Say which file.');
      const side = oneOf(params, 'side', ['staged', 'unstaged', 'untracked'] as const);
      return phoneImage(
        path,
        await git.imageDiff(project(params), path, side, optionalPath(params)),
      );
    },
    'git.history': async (params): Promise<ManageGitHistory> => {
      const projectId = project(params);
      const branchValue = field(params, 'branch');
      const branch =
        branchValue === undefined || branchValue === null
          ? undefined
          : text(params, 'branch', 'Say which branch.', 255);
      const skip = count(params, 'skip', 0, 0, 1_000_000);
      const limit = count(params, 'limit', HISTORY_PAGE, 1, MAX_HISTORY_PAGE);
      // One more than the page is read, to know whether another page follows.
      const history = await git.history(projectId, branch, { skip, limit: limit + 1 });
      return {
        branch: history.branch,
        commits: history.commits.slice(0, limit).map(wireCommit),
        more: history.commits.length > limit,
        activity: skip === 0 ? history.activity.map(({ date, count }) => ({ date, count })) : [],
      };
    },
    'git.commitDetail': async (params): Promise<ManageGitCommitDetail> => {
      const detail = await git.commitDetail(project(params), commitId(params));
      return {
        ...wireCommit(detail),
        email: detail.email,
        body: detail.body,
        files: detail.files.slice(0, MAX_COMMIT_FILES).map((file) => ({
          path: file.path,
          ...(file.origPath ? { origPath: file.origPath } : {}),
          status: file.status,
          additions: file.additions ?? 0,
          deletions: file.deletions ?? 0,
          binary: file.binary ?? false,
        })),
        truncated: detail.files.length > MAX_COMMIT_FILES,
      };
    },
    'git.commitDiff': async (params): Promise<ManageGitDiff> => {
      const hash = commitId(params);
      const path = text(params, 'path', 'Say which file.');
      const raw = await git.commitDiff(project(params), hash, path, optionalPath(params));
      if (raw.binary || raw.tooLarge) {
        return { path, binary: raw.binary, tooLarge: raw.tooLarge, lines: [] };
      }
      // A commit is history: its lines are read, never picked, so no ids go along.
      return { path, binary: false, ...parseUnifiedDiff(raw.raw) };
    },
    'git.commitImageDiff': async (params): Promise<ManageGitImageDiff> => {
      const hash = commitId(params);
      const path = text(params, 'path', 'Say which file.');
      return phoneImage(
        path,
        await git.commitImageDiff(project(params), hash, path, optionalPath(params)),
      );
    },
    'git.branches': async (params) => git.branches(project(params)),
    'git.stashes': async (params) => git.stashes(project(params)),
    'git.stage': async (params) => plain(await git.stage(project(params), paths(params))),
    'git.unstage': async (params) => plain(await git.unstage(project(params), paths(params))),
    'git.discard': async (params) => {
      const result = await git.discard(
        project(params),
        paths(params),
        oneOf(params, 'side', ['unstaged', 'untracked'] as const),
      );
      return { ...plain(result), undoToken: result.undoToken ?? null };
    },
    'git.undoDiscard': async (params) =>
      plain(await git.undoDiscard(project(params), tokenOf(params))),
    'git.commit': async (params) => {
      const message = text(params, 'message', 'Write a commit message first.');
      if (message.length > MAX_MESSAGE_CHARS) {
        throw new ManageError('bad-params', 'That commit message is too long.');
      }
      return plain(await git.commit(project(params), message, field(params, 'push') === true));
    },
    'git.fetch': async (params) => plain(await git.fetch(project(params))),
    'git.pull': async (params) => plain(await git.pull(project(params))),
    'git.push': async (params) => plain(await git.push(project(params))),
    'git.sync': async (params) => plain(await git.sync(project(params))),
    'git.tags': async (params) => {
      const info = await git.tags(project(params));
      return {
        latest: info.latestTag,
        recent: info.recentTags,
        commitsSince: info.commitsSinceLatestTag,
        hasRemote: info.hasRemote,
        channels: tagChannels(info.latestTag, info.recentTags),
      };
    },
    'git.deleteTag': async (params) => {
      const remote = field(params, 'remote');
      if (typeof remote !== 'boolean')
        throw new ManageError('bad-params', 'Here only, or there too?');
      return plain(
        await git.deleteTag(project(params), text(params, 'tag', 'Say which tag.'), remote),
      );
    },
    'git.pr': async (params) => {
      const status = await git.prStatus(project(params));
      const pr = status.pr;
      const checks = pr ? summarizeChecks(pr.checks) : null;
      return {
        cliAvailable: status.cliAvailable,
        authenticated: status.authenticated,
        repo:
          status.forge?.label ??
          (status.github ? `${status.github.owner}/${status.github.repo}` : null),
        branch: status.branch,
        defaultBranch: status.defaultBranch,
        onDefaultBranch: status.onDefaultBranch,
        ahead: status.ahead,
        dirty: status.dirty,
        error: status.error ?? null,
        host: hostKindOf(status),
        hostProblem: hostProblemOf(status),
        pr:
          pr && checks
            ? {
                number: pr.number,
                title: pr.title,
                url: pr.url,
                state: pr.state,
                isDraft: pr.isDraft,
                base: pr.base,
                review: pr.reviewDecision,
                additions: pr.additions,
                deletions: pr.deletions,
                checksTotal: checks.total,
                checksFailed: checks.failed,
                checksRunning: checks.running,
                unresolved: pr.threads.filter((one) => !one.isResolved).length,
                head: pr.head,
                checks: pr.checks.slice(0, MAX_PR_CHECKS).map(wireCheck),
                threads: pr.threads.slice(0, MAX_PR_THREADS).map(wireThread),
                blockers: mergeBlockers(pr, hostKindOf(status) ?? 'github'),
                mergeMethods: pr.mergeMethods ?? [...MERGE_METHODS],
              }
            : null,
      };
    },
    'git.suggestPrText': async (params) => {
      const result = await git.suggestPrText(
        project(params),
        requestOf(params),
        text(params, 'base', 'Say which branch it goes into.'),
      );
      return {
        ok: result.ok,
        title: result.title ?? null,
        body: result.body ?? null,
        text: null,
        cliName: result.cliName ?? null,
        error: result.error ?? null,
        cancelled: result.cancelled === true,
      };
    },
    'git.createPr': async (params) => {
      const draft = field(params, 'draft');
      const body = field(params, 'body');
      if (typeof body !== 'string' || body.length > MAX_PR_BODY) {
        throw new ManageError('bad-params', 'That description could not be read.');
      }
      const result = await git.createPr({
        projectId: project(params),
        title: text(params, 'title', 'Give it a title.'),
        body,
        base: text(params, 'base', 'Say which branch it goes into.'),
        draft: draft === true,
      });
      return {
        ok: result.ok,
        url: result.url ?? null,
        error: result.error ?? null,
        usedFallback: result.usedFallback === true,
      };
    },
    'git.reviewPr': async (params) => ({
      ...suggestion(await git.reviewPr(project(params), requestOf(params))),
      title: null,
      body: null,
    }),
    'git.prComment': async (params) => {
      const number = prNumber(params);
      const body = text(params, 'body', 'There is nothing to post.', MAX_PR_BODY);
      const result = await git.prComment({ projectId: project(params), number, body });
      return done(result, 'Posted.', 'That could not be posted.');
    },
    'git.prReply': async (params) => {
      const projectId = project(params);
      const threadId = text(params, 'threadId', 'Say which thread.', 256);
      const body = text(params, 'body', 'There is nothing to send.', MAX_PR_BODY);
      return done(
        await git.prReply({ projectId, threadId, body }),
        'Replied.',
        'That reply did not go.',
      );
    },
    'git.prResolveThread': async (params) => {
      const projectId = project(params);
      const threadId = text(params, 'threadId', 'Say which thread.', 256);
      const resolved = flag(params, 'resolved');
      const result = await git.prResolveThread({ projectId, threadId, resolved });
      return done(result, resolved ? 'Resolved.' : 'Opened again.', 'That thread did not change.');
    },
    'git.prMarkReady': async (params) => {
      const projectId = project(params);
      const result = await git.prMarkReady(projectId, prNumber(params));
      return done(result, 'Ready for review.', 'It could not be marked ready.');
    },
    'git.prMerge': async (params) => {
      const projectId = project(params);
      const number = prNumber(params);
      const base = text(params, 'base', 'Say which branch it merges into.', MAX_BRANCH_CHARS);
      const head = text(params, 'head', 'Say which branch it comes from.', MAX_BRANCH_CHARS);
      const method = oneOf(params, 'method', MERGE_METHODS);
      const cleanup = flag(params, 'cleanup');
      return wirePrMerge(await git.prMerge({ projectId, number, base, head, method, cleanup }));
    },
    'git.prCleanup': async (params) => {
      const projectId = project(params);
      const base = text(params, 'base', 'Say which branch to go back to.', MAX_BRANCH_CHARS);
      const head = text(params, 'head', 'Say which branch was merged.', MAX_BRANCH_CHARS);
      return wirePrMerge(await git.prCleanup({ projectId, base, head }));
    },
    'git.applyVersion': async (params) => {
      const requestId = requestOf(params);
      const projectId = project(params);
      const tag = text(params, 'tag', 'Say which version.');
      if (runs.has(requestId)) throw new ManageError('bad-params', 'That run has already started.');
      const run: VersionRun = {
        projectId,
        status: 'running',
        lines: [],
        result: null,
        kept: new Map(),
      };
      runs.set(requestId, run);
      forget();
      void git
        .applyVersion({ projectId, tag, requestId }, (lines) => {
          run.lines = [...run.lines, ...lines]
            .slice(-MAX_VERSION_LINES)
            .map((line) => line.slice(0, 200));
        })
        .then((result) => {
          run.result = result;
          run.status = result.cancelled ? 'cancelled' : result.ok ? 'done' : 'failed';
          for (const change of result.changes) run.kept.set(change.path, true);
        })
        .catch((error: unknown) => {
          run.status = 'failed';
          run.result = {
            ok: false,
            output: '',
            changes: [],
            error: error instanceof Error ? error.message : String(error),
          };
        });
      return { ok: true };
    },
    'git.versionRun': async (params) => {
      const run = runs.get(requestOf(params));
      if (!run) throw new ManageError('failed', 'That version update is not known here.');
      return {
        status: run.status,
        lines: run.lines,
        changes: (run.result?.changes ?? []).map((change) => ({
          path: change.path,
          kind: change.kind,
          additions: change.additions,
          deletions: change.deletions,
          kept: run.kept.get(change.path) ?? true,
        })),
        warning: run.result?.warning ?? null,
        error: run.result?.error ?? null,
        committedByCli: run.result?.committedByCli === true,
      };
    },
    'git.cancelVersion': async (params) => ({ cancelled: git.cancelVersion(requestOf(params)) }),
    'git.versionToggle': async (params) => {
      const run = runs.get(requestOf(params));
      const path = text(params, 'path', 'Say which file.', 4096);
      const change = run?.result?.changes.find((one) => one.path === path);
      if (!run || !change) throw new ManageError('failed', 'That file is not part of this update.');
      const kept = run.kept.get(path) ?? true;
      const result = await git.swapVersionFile(
        kept
          ? {
              projectId: run.projectId,
              path,
              fromId: change.afterId,
              toId: change.beforeId,
              toRawId: change.beforeRawId,
            }
          : {
              projectId: run.projectId,
              path,
              fromId: change.beforeId,
              toId: change.afterId,
              toRawId: change.afterRawId,
            },
      );
      if (result.ok) run.kept.set(path, !kept);
      return plain(result);
    },
    'git.suggestTag': async (params) => {
      const result = await git.suggestTag(project(params), requestOf(params));
      return {
        ok: result.ok,
        tag: result.tag ?? null,
        reason: result.reason ?? null,
        message: result.message ?? null,
        cliName: result.cliName ?? null,
        error: result.error ?? null,
        cancelled: result.cancelled === true,
      };
    },
    'git.createTag': async (params) => {
      const message = field(params, 'message');
      if (message !== undefined && message !== null && typeof message !== 'string') {
        throw new ManageError('bad-params', 'That message could not be read.');
      }
      if (typeof message === 'string' && message.length > MAX_MESSAGE_CHARS) {
        throw new ManageError('bad-params', 'That message is too long.');
      }
      const push = field(params, 'push');
      if (typeof push !== 'boolean') throw new ManageError('bad-params', 'Push it or not?');
      return plain(
        await git.createTag({
          projectId: project(params),
          tag: text(params, 'tag', 'Name the tag.'),
          message: message ?? undefined,
          push,
        }),
      );
    },
    'git.suggestCommitMessage': async (params) =>
      suggestion(
        await git.suggestCommitMessage(
          project(params),
          requestOf(params),
          oneOf(params, 'scope', ['staged', 'all'] as const),
        ),
      ),
    'git.suggestBranchName': async (params) =>
      suggestion(await git.suggestBranchName(project(params), requestOf(params))),
    'git.resolveWithAi': async (params) => {
      const result = await git.resolveWithAi(
        project(params),
        text(params, 'path', 'Say which file.'),
        requestOf(params),
      );
      return {
        ok: result.ok,
        message: result.message,
        summary: result.summary ?? null,
        cancelled: result.cancelled === true,
      };
    },
    'git.cancelAi': async (params) => ({ cancelled: git.cancelAi(requestOf(params)) }),
    'git.checkout': async (params) =>
      plain(await git.checkout(project(params), text(params, 'name', 'Say which branch.'))),
    'git.createBranch': async (params) =>
      plain(await git.createBranch(project(params), text(params, 'name', 'Name the branch.'))),
    'git.deleteBranch': async (params) => {
      const result = await git.deleteBranch(
        project(params),
        text(params, 'name', 'Say which branch.'),
        { deleteRemote: flag(params, 'deleteRemote'), force: flag(params, 'force') },
      );
      // An unmerged branch is kept, and the phone can offer to delete it anyway.
      return result.reason ? { ...plain(result), reason: result.reason } : plain(result);
    },
    'git.renameBranch': async (params) =>
      plain(
        await git.renameBranch(
          project(params),
          text(params, 'name', 'Say which branch.'),
          text(params, 'to', 'Name the branch.', MAX_BRANCH_CHARS),
          flag(params, 'updateRemote'),
        ),
      ),
    'git.setDefaultBranch': async (params) =>
      plain(await git.setDefaultBranch(project(params), text(params, 'name', 'Say which branch.'))),
    'git.worktrees': async (params): Promise<ManageGitWorktree[]> =>
      (await git.worktrees(project(params))).map(wireWorktree),
    'git.worktreeCreate': async (params) => {
      const projectId = project(params);
      const branch = text(params, 'branch', 'Name the branch.', MAX_BRANCH_CHARS);
      const mode = oneOf(params, 'mode', ['new', 'existing'] as const);
      const base = field(params, 'base');
      try {
        const made = await git.worktreeCreate(projectId, {
          branch,
          mode,
          base: typeof base === 'string' && base.trim() ? base : null,
        });
        const worktree = wireWorktree(made);
        return {
          ok: true,
          message: `Made ${worktree.folder} on ${made.branch ?? branch}.`,
          worktree,
        };
      } catch (error) {
        return { ok: false, message: reasonOf(error) };
      }
    },
    'git.worktreeRemovePreflight': async (params): Promise<ManageGitWorktreeRemoval> => {
      const check = await git.worktreeRemovePreflight(
        project(params),
        text(params, 'id', 'Say which worktree.'),
      );
      return {
        branch: check.branch,
        base: check.baseBranch,
        missing: check.missing,
        changes: check.changes,
        ahead: check.ahead,
        unpushed: check.unpushed,
        merged: check.merged,
      };
    },
    'git.worktreeRemove': async (params) => {
      const projectId = project(params);
      const id = text(params, 'id', 'Say which worktree.');
      try {
        const message = await git.worktreeRemove(projectId, id, {
          force: flag(params, 'force'),
          deleteBranch: flag(params, 'deleteBranch'),
        });
        return { ok: true, message };
      } catch (error) {
        return { ok: false, message: reasonOf(error) };
      }
    },
    'git.worktreeMergePreflight': async (params): Promise<ManageGitMergeCheck> =>
      wireMergeCheck(
        await git.worktreeMergePreflight(
          project(params),
          text(params, 'id', 'Say which worktree.'),
        ),
      ),
    'git.worktreeMerge': async (params) => {
      const projectId = project(params);
      const id = text(params, 'id', 'Say which worktree.');
      return wireMerge(() => git.worktreeMerge(projectId, id));
    },
    'git.worktreeMergeBaseIn': async (params) => {
      const projectId = project(params);
      const id = text(params, 'id', 'Say which worktree.');
      return wireMerge(() => git.worktreeMergeBaseIn(projectId, id));
    },
    'git.worktreePrune': async (params) => {
      const projectId = project(params);
      try {
        await git.worktreePrune(projectId);
        return { ok: true, message: 'Cleared worktrees whose folders are gone.' };
      } catch (error) {
        return { ok: false, message: reasonOf(error) };
      }
    },
    'git.stashPush': async (params) => {
      const message = field(params, 'message');
      if (typeof message === 'string' && message.length > MAX_MESSAGE_CHARS) {
        throw new ManageError('bad-params', 'That message is too long.');
      }
      return plain(
        await git.stashPush(project(params), {
          message: typeof message === 'string' && message.trim() ? message : undefined,
          includeUntracked: flag(params, 'includeUntracked'),
          keepIndex: flag(params, 'keepIndex'),
        }),
      );
    },
    'git.stashApply': async (params) =>
      plain(await git.stashApply(project(params), text(params, 'ref', 'Say which stash.'))),
    'git.stashPop': async (params) =>
      plain(await git.stashPop(project(params), text(params, 'ref', 'Say which stash.'))),
    'git.stashDrop': async (params) =>
      plain(await git.stashDrop(project(params), text(params, 'ref', 'Say which stash.'))),
    'git.resolve': async (params) =>
      plain(
        await git.resolve(
          project(params),
          text(params, 'path', 'Say which file.'),
          oneOf(params, 'pick', ['ours', 'theirs'] as const),
        ),
      ),
    'git.abort': async (params) => plain(await git.abort(project(params))),
  };
}

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, copyFile, mkdir, open, readFile, rm, stat, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { defaultWorktreePath, TEAM_FOLDER, uniquePath } from '@runova/core';
import { currentBranch, git, gitOrNull, isGitRepo, safeBranchName } from '../git/plumbing';
import { addWorktree, listWorktrees, removeWorktree, samePath } from '../git/worktrees';

/**
 * Where a team works (E149). A run gets a worktree of its own from the commit the user is on, and
 * each task gets one (a lane) from that. A finished task goes into the run's worktree as one
 * commit. A conflict is always left in the lane of an agent, never in the user's checkout, which
 * only changes when they land the run, and then by a fast-forward, so it is all or nothing.
 *
 * The branches are local and named `runova/team/...`. Nothing here pushes.
 */

export const TEAM_BRANCH_PREFIX = 'runova/team/';
/** A checkout, a commit's hooks and a merge can all take a while in a big repository. */
const SLOW_MS = 10 * 60_000;
/** A change bigger than this is cut. Nobody reviews more in one go. */
const DIFF_LIMIT = 2_000_000;
/** The run's own lane, next to the ones named after tasks. */
const RUN_LANE = 'run';

export interface LaneSpot {
  branch: string;
  /** The worktree's folder. */
  root: string;
  /** Where the project is in it, which is deeper when the project is part of a repository. */
  cwd: string;
  /**
   * What was loose in it when the agent got it, by path with a hash: a lock file `npm install`
   * wrote, for one. As long as the agent leaves such a file alone, it is nobody's work.
   */
  given?: Record<string, string>;
}

/** Everything needed to find a run's worktrees again after a restart. */
export interface LaneRecord {
  runId: string;
  /** The user's project folder. */
  folder: string;
  baseDir: string | null;
  /** The project's path inside its repository, or an empty string. */
  prefix: string;
  /** What the user had checked out. Null: a detached HEAD. */
  baseBranch: string | null;
  baseCommit: string;
  integration: LaneSpot;
  lanes: Record<string, LaneSpot>;
  /** A commit of the user's that clashed when landing, and the lane that is sorting it out. */
  takingIn: { commit: string; taskId: string | null } | null;
}

/** Why the work can not go on the user's branch right now, in words for the user. */
export class LandRefused extends Error {}

/** The user's branch got a commit while the work was landing. Taking that in and trying again helps. */
export class BranchMoved extends LandRefused {
  constructor() {
    super('Your branch keeps getting new commits. Land the work again in a moment.');
  }
}

/** An agent said it was finished with conflict markers still in these files. */
export class UnresolvedConflict extends Error {
  constructor(readonly files: string[]) {
    super(`There are still conflict markers in ${files.join(', ')}.`);
  }
}

function errorText(error: unknown): string {
  const e = error as { stderr?: string; stdout?: string; message?: string } | null;
  return (
    [e?.stderr, e?.stdout].filter(Boolean).join('\n').trim() || e?.message || 'git did not work.'
  );
}

async function commitOf(cwd: string, ref: string): Promise<string | null> {
  const out = await gitOrNull(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  return out?.trim() || null;
}

async function isAncestor(cwd: string, older: string, newer: string): Promise<boolean> {
  return (await gitOrNull(cwd, ['merge-base', '--is-ancestor', older, newer])) !== null;
}

async function names(cwd: string, args: string[]): Promise<string[]> {
  return (await git(cwd, args)).split('\0').filter(Boolean).sort();
}

/** More loose files than this are kept track of by folder: a `node_modules` nobody ignores. */
const MANY_FILES = 2_000;

/** The files of a worktree that are not as its last commit has them. A folder ends with a slash. */
async function looseFiles(root: string): Promise<string[]> {
  const others = ['ls-files', '-z', '--others', '--exclude-standard'];
  const [changed, added] = await Promise.all([
    names(root, ['diff', '--name-only', '--no-renames', '-z', 'HEAD']),
    names(root, others),
  ]);
  return added.length > MANY_FILES
    ? [...changed, ...(await names(root, [...others, '--directory']))]
    : [...changed, ...added];
}

async function hashOf(root: string, file: string): Promise<string> {
  if (file.endsWith('/')) return 'folder';
  const content = await readFile(join(root, file)).catch(() => null);
  return content ? createHash('sha1').update(content).digest('hex') : 'gone';
}

/** Takes what is loose in a worktree now as given, so it is not taken for an agent's work later. */
export async function noteGiven(lane: LaneSpot): Promise<void> {
  const given: Record<string, string> = {};
  for (const file of await looseFiles(lane.root)) given[file] = await hashOf(lane.root, file);
  lane.given = given;
}

/** The given files that are still as they were. */
async function untouched(lane: LaneSpot): Promise<string[]> {
  const same: string[] = [];
  for (const [file, hash] of Object.entries(lane.given ?? {})) {
    if ((await hashOf(lane.root, file)) === hash) same.push(file);
  }
  return same;
}

/**
 * Makes room for a commit in a worktree whose own work is all committed. What is left in it was
 * made by the setup or a test run.
 */
async function makeWay(root: string, commit: string): Promise<void> {
  await git(root, ['reset', '--hard', 'HEAD'], SLOW_MS);
  const [coming, loose] = await Promise.all([
    names(root, ['diff', '--name-only', '--no-renames', '-z', 'HEAD', commit]),
    looseFiles(root),
  ]);
  const taken = new Set(loose);
  for (const file of coming) {
    const inFolder = loose.some((one) => one.endsWith('/') && file.startsWith(one));
    if (taken.has(file) || inFolder) await rm(join(root, file), { force: true });
  }
}

/**
 * A merge into such a worktree. Git rather stops than write over a loose file, so only then is
 * there something to clear away.
 */
async function mergeInto(root: string, commit: string, ...args: string[]): Promise<void> {
  const merge = () => git(root, ['merge', ...args, commit], SLOW_MS);
  try {
    await merge();
  } catch (error) {
    if ((await unmerged(root)).length > 0) throw error;
    await makeWay(root, commit);
    await merge();
  }
}

const unmerged = (cwd: string) => names(cwd, ['diff', '--name-only', '--diff-filter=U', '-z']);

async function isMerging(cwd: string): Promise<boolean> {
  return (await gitOrNull(cwd, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'])) !== null;
}

/** Why a folder can not have lanes, or null when it can. */
export async function lanesBlocker(folder: string): Promise<string | null> {
  if (!(await isGitRepo(folder))) {
    return 'This project is not a git repository, so the team works in the project folder, one task at a time.';
  }
  if (!(await commitOf(folder, 'HEAD'))) {
    return 'This repository has no commits yet, so the team works in the project folder, one task at a time.';
  }
  // Git refuses to commit without one, which the team would only find out once a task is built.
  if (!(await gitOrNull(folder, ['var', 'GIT_AUTHOR_IDENT']))) {
    return 'Git does not know your name and email, which it needs to keep the work of each task. Until you set user.name and user.email, the team works in the project folder, one task at a time.';
  }
  return null;
}

/** Keeps the team's briefs and reports out of git, in this repository only. */
export async function hideTeamFolder(folder: string): Promise<void> {
  const common = (await gitOrNull(folder, ['rev-parse', '--git-common-dir']))?.trim();
  if (!common) return;
  const path = join(resolve(folder, common), 'info', 'exclude');
  const current = await readFile(path, 'utf8').catch(() => '');
  const line = `${TEAM_FOLDER}/`;
  // A pattern with a slash in the middle is anchored, so `**/` reaches a project in a subfolder.
  if (current.split(/\r?\n/).includes(`**/${line}`)) return;
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${current && !current.endsWith('\n') ? '\n' : ''}**/${line}\n`);
}

async function addLane(
  record: Pick<LaneRecord, 'runId' | 'folder' | 'baseDir' | 'prefix'>,
  name: string,
  from: string,
): Promise<LaneSpot> {
  const slug = `${record.runId}-${name}`.toLowerCase();
  const branch = safeBranchName(`${TEAM_BRANCH_PREFIX}${record.runId}/${name.toLowerCase()}`);
  const root = uniquePath(
    defaultWorktreePath(record.folder, `team-${slug}`, record.baseDir),
    existsSync,
  );
  await mkdir(dirname(root), { recursive: true });
  const entry = await addWorktree(record.folder, { path: root, branch, mode: 'new', base: from });
  return { branch, root: entry.path, cwd: join(entry.path, record.prefix) };
}

export async function openRun(input: {
  folder: string;
  runId: string;
  baseDir?: string | null;
}): Promise<LaneRecord> {
  const { folder, runId } = input;
  const baseCommit = await commitOf(folder, 'HEAD');
  if (!baseCommit) throw new Error('This repository has no commits yet.');
  const prefix = (await git(folder, ['rev-parse', '--show-prefix'])).trim();
  const start = { runId, folder, baseDir: input.baseDir ?? null, prefix };
  await hideTeamFolder(folder);
  return {
    ...start,
    baseBranch: (await currentBranch(folder)) || null,
    baseCommit,
    integration: await addLane(start, RUN_LANE, baseCommit),
    lanes: {},
    takingIn: null,
  };
}

/**
 * The worktree of a task, made on first use from what is merged so far. `takeInBase` starts
 * merging the user's newer commits into it, for the agent to sort out what clashes.
 */
export async function openLane(
  record: LaneRecord,
  taskId: string,
  options: { takeInBase?: boolean } = {},
): Promise<LaneSpot> {
  const integrated = await commitOf(record.integration.root, 'HEAD');
  if (!integrated) throw new Error("The run's own worktree is gone.");
  let lane = record.lanes[taskId];
  if (!lane || !existsSync(lane.root)) {
    lane = await addLane(record, taskId, integrated);
    record.lanes[taskId] = lane;
  }
  const { takingIn } = record;
  if (options.takeInBase && takingIn && !takingIn.taskId) {
    const { root } = lane;
    await mergeInto(root, integrated, '--ff-only');
    await mergeInto(root, takingIn.commit, '--no-edit').catch(async (error) => {
      if ((await unmerged(root)).length === 0) throw new Error(errorText(error));
    });
    record.takingIn = { ...takingIn, taskId };
  }
  return lane;
}

/**
 * Commits everything in a lane, with the repository's own hooks. False when there was nothing to
 * commit. These commits are only kept until the task is merged.
 */
export async function commitLane(lane: LaneSpot, message: string): Promise<boolean> {
  const unresolved: string[] = [];
  for (const file of await unmerged(lane.root)) {
    const text = await readFile(join(lane.root, file), 'utf8').catch(() => '');
    if (/^(?:<{7} |>{7} )/m.test(text)) unresolved.push(file);
  }
  if (unresolved.length > 0) throw new UnresolvedConflict(unresolved);
  await git(lane.root, ['add', '-A'], SLOW_MS);
  // In the middle of a merge, a file of the same name may have come in with it.
  const given = await untouched(lane);
  const aside = given.length === 0 || (await isMerging(lane.root)) ? [] : given;
  for (let at = 0; at < aside.length; at += 100) {
    const some = aside.slice(at, at + 100);
    await git(lane.root, ['--literal-pathspecs', 'reset', '--quiet', 'HEAD', '--', ...some]);
  }
  const nothingStaged = (await gitOrNull(lane.root, ['diff', '--cached', '--quiet'])) !== null;
  if (nothingStaged && !(await isMerging(lane.root))) return false;
  try {
    // The commit is replaced when the task is merged, so nobody is asked to sign it.
    await git(lane.root, ['-c', 'commit.gpgsign=false', 'commit', '-m', message], SLOW_MS);
  } catch (error) {
    throw new Error(errorText(error));
  }
  return true;
}

export type MergeLaneResult =
  | { ok: true; commit: string | null }
  | { ok: false; conflicts: string[] };

/**
 * Puts a finished task into the run's worktree as one commit. What was merged since the lane
 * started goes into the lane first, so a conflict shows up there and is left for the agent.
 */
export async function mergeLane(
  record: LaneRecord,
  taskId: string,
  message: string,
): Promise<MergeLaneResult> {
  const lane = record.lanes[taskId];
  if (!lane) throw new Error(`${taskId} has no worktree.`);
  const into = record.integration.root;
  const integrated = await commitOf(into, 'HEAD');
  if (!integrated) throw new Error("The run's own worktree is gone.");

  if (!(await isAncestor(lane.root, integrated, 'HEAD'))) {
    try {
      await mergeInto(lane.root, integrated, '--no-edit', '--no-gpg-sign');
    } catch (error) {
      const conflicts = await unmerged(lane.root);
      if (conflicts.length > 0) return { ok: false, conflicts };
      throw new Error(errorText(error));
    }
  }

  // This lane also holds commits of the user's, which have to stay theirs.
  if (record.takingIn?.taskId === taskId) {
    const commit = (await commitOf(lane.root, 'HEAD')) ?? lane.branch;
    await mergeInto(into, commit, '--ff-only');
    record.takingIn = null;
    return { ok: true, commit };
  }

  if ((await gitOrNull(lane.root, ['diff', '--quiet', integrated, 'HEAD'])) !== null) {
    return { ok: true, commit: null };
  }
  const signing = await gitOrNull(into, ['config', '--type=bool', 'commit.gpgsign']);
  const sign = signing?.trim() === 'true' ? ['-S'] : [];
  const tree = ['commit-tree', ...sign, 'HEAD^{tree}', '-p', integrated, '-m', message];
  const commit = (await git(lane.root, tree, SLOW_MS)).trim();
  await mergeInto(into, commit, '--ff-only');
  // Everything in the lane is in that commit, so it can carry on from there.
  await git(lane.root, ['reset', '--hard', commit], SLOW_MS);
  await noteGiven(lane);
  return { ok: true, commit };
}

let fileNo = 0;

/** Reads a diff through a file, so a huge one does not have to fit in a pipe. */
async function readDiff(cwd: string, range: string[]): Promise<string> {
  fileNo += 1;
  const path = join(tmpdir(), `runova-team-${process.pid}-${fileNo}.diff`);
  try {
    await git(cwd, ['diff', '--no-color', '--no-ext-diff', `--output=${path}`, ...range], SLOW_MS);
    const { size } = await stat(path);
    const handle = await open(path, 'r');
    try {
      const buffer = Buffer.alloc(Math.min(size, DIFF_LIMIT));
      await handle.read(buffer, 0, buffer.length, 0);
      const text = buffer.toString('utf8');
      return size > DIFF_LIMIT ? `${text}\n[The rest of this change is not shown.]\n` : text;
    } finally {
      await handle.close();
    }
  } finally {
    await rm(path, { force: true });
  }
}

/** What a task changed, against what it started from or last took in. */
export async function laneDiff(record: LaneRecord, lane: LaneSpot): Promise<string> {
  const integrated = await commitOf(record.integration.root, 'HEAD');
  const from = (await git(lane.root, ['merge-base', integrated ?? 'HEAD', 'HEAD'])).trim();
  return readDiff(lane.root, [from, 'HEAD']);
}

export type PrepareLandingResult =
  /** `moved`: commits of the user's came in, so the tests have not seen this mix yet. */
  { ok: true; moved: boolean } | { ok: false; conflicts: string[] };

/**
 * Takes the user's newer commits into the run's worktree. Nothing happens in their checkout.
 * `planFolder`: commits that only touch this folder of the project (Runova commits the task files
 * as the run goes on) change nothing the tests look at.
 */
export async function prepareLanding(
  record: LaneRecord,
  planFolder?: string,
): Promise<PrepareLandingResult> {
  await checkCheckout(record);
  const into = record.integration.root;
  const head = await commitOf(record.folder, 'HEAD');
  if (!head) throw new LandRefused('Your branch has no commits.');
  if (await isAncestor(into, head, 'HEAD')) return { ok: true, moved: false };
  const taken = await names(into, ['diff', '--name-only', '-z', `HEAD...${head}`]);
  const plan = planFolder ? `${record.prefix}${planFolder}/` : null;
  const moved = taken.some((file) => !plan || !file.startsWith(plan));
  // This commit stays in the user's history, so it does not name a branch that is gone by then.
  const message = `Merge ${record.baseBranch ?? 'your newer commits'} into the team's work`;
  try {
    await mergeInto(into, head, '--no-edit', '-m', message);
    return { ok: true, moved };
  } catch (error) {
    const conflicts = await unmerged(into);
    if (conflicts.length === 0) throw new Error(errorText(error));
    await git(into, ['merge', '--abort']);
    record.takingIn = { commit: head, taskId: null };
    return { ok: false, conflicts };
  }
}

async function checkCheckout(record: LaneRecord): Promise<void> {
  const { folder, baseBranch } = record;
  const branch = (await currentBranch(folder)) || null;
  if (branch !== baseBranch) {
    throw new LandRefused(
      baseBranch
        ? `The team started from '${baseBranch}', and you are on ${branch ? `'${branch}'` : 'no branch'} now. Switch back to '${baseBranch}' to land the work.`
        : 'The team started while no branch was checked out, and you are on one now. Check out that commit again to land the work.',
    );
  }
  if (await isMerging(folder)) {
    throw new LandRefused('You are in the middle of a merge. Finish it first.');
  }
  if ((await gitOrNull(folder, ['diff', '--cached', '--quiet'])) === null) {
    throw new LandRefused('You have staged changes. Commit or unstage them first.');
  }
}

/** Puts the run on the user's branch. Their own uncommitted work in other files stays as it is. */
export async function landRun(
  record: LaneRecord,
): Promise<{ commit: string | null; branch: string | null }> {
  const { folder } = record;
  await checkCheckout(record);
  const target = await commitOf(record.integration.root, 'HEAD');
  const head = await commitOf(folder, 'HEAD');
  if (!target || !head) throw new Error("The run's own worktree is gone.");
  if (!(await isAncestor(folder, head, target))) {
    throw new BranchMoved();
  }
  const top = (await git(folder, ['rev-parse', '--show-toplevel'])).trim();
  const [changed, edited, untracked] = await Promise.all([
    names(top, ['diff', '--name-only', '--no-renames', '-z', head, target]),
    names(top, ['diff', '--name-only', '-z']),
    names(top, ['ls-files', '--others', '--exclude-standard', '-z']),
  ]);
  const mine = new Set([...edited, ...untracked]);
  const both = changed.filter((file) => mine.has(file));
  if (both.length > 0) {
    const shown = both.slice(0, 5).join(', ');
    const more = both.length > 5 ? ` and ${both.length - 5} more` : '';
    throw new LandRefused(
      `You have uncommitted changes in files the team changed too: ${shown}${more}. Commit or stash them first.`,
    );
  }
  try {
    await git(folder, ['merge', '--ff-only', target], SLOW_MS);
  } catch (error) {
    // git checks before it writes, so a refusal leaves everything as it was.
    const now = await commitOf(folder, 'HEAD');
    if (now && !(await isAncestor(folder, now, target))) throw new BranchMoved();
    throw new LandRefused(errorText(error));
  }
  return { commit: target, branch: record.baseBranch };
}

/** What an agent left uncommitted, or null when git can not say. */
async function ownWork(lane: LaneSpot): Promise<string[] | null> {
  try {
    const given = new Set(await untouched(lane));
    return (await looseFiles(lane.root)).filter((file) => !given.has(file));
  } catch {
    return null;
  }
}

/**
 * Removes a run's worktrees and branches. With `keepUnfinished`, what holds work that is nowhere
 * else stays, and is named in the answer (a task id, or `run` for merged work that never landed).
 */
export async function cleanRun(
  record: LaneRecord,
  options: { keepUnfinished: boolean },
): Promise<string[]> {
  const { folder, integration } = record;
  const kept: string[] = [];
  const entries = await listWorktrees(folder).catch(() => []);
  const remove = async (name: string, spot: LaneSpot, mergedInto: string | null) => {
    // Only ever what this feature made itself.
    if (!spot.branch.startsWith(TEAM_BRANCH_PREFIX)) return;
    const there = entries.some((entry) => samePath(entry.path, spot.root));
    if (options.keepUnfinished) {
      // Nobody works in the run's own worktree, so what is loose there is left over from tests.
      const loose = there && name !== RUN_LANE ? await ownWork(spot) : [];
      const tip = await commitOf(folder, `refs/heads/${spot.branch}`);
      const safe = !tip || (mergedInto !== null && (await isAncestor(folder, tip, mergedInto)));
      // A folder git can not read is kept too: it may hold anything.
      if (loose === null || loose.length > 0 || !safe) {
        kept.push(name);
        return;
      }
    }
    if (there) await removeWorktree(folder, spot.root, { force: true });
    await gitOrNull(folder, ['branch', '-D', '--', spot.branch]);
    delete record.lanes[name];
  };
  const merged = await commitOf(folder, `refs/heads/${integration.branch}`);
  for (const [name, spot] of Object.entries(record.lanes)) await remove(name, spot, merged);
  await remove(RUN_LANE, integration, await commitOf(folder, 'HEAD'));
  return kept;
}

/**
 * Copies git's index together with its time. Git reads a file again when it is not older than the
 * index, because an edit in the same second that keeps the size looks like no edit at all. A copy
 * with a time of its own would look newer than such a file, and the edit would be missed.
 */
async function copyIndex(source: string, copy: string): Promise<void> {
  // The time is read first, so an index written meanwhile only makes git check more files.
  const { mtimeMs } = await stat(source);
  await copyFile(source, copy);
  // Whole seconds, rounded down: earlier is safe, later is not.
  const seconds = Math.floor(mtimeMs / 1000);
  await utimes(copy, seconds, seconds);
}

/**
 * The state of a folder the team shares with the user, as a tree git can compare with. It is made
 * with an index of its own, so what the user has staged is not touched. Null without git.
 */
export async function snapshotFolder(folder: string): Promise<string | null> {
  const index = (await gitOrNull(folder, ['rev-parse', '--git-path', 'index']))?.trim();
  if (!index) return null;
  const source = resolve(folder, index);
  fileNo += 1;
  const copy = join(dirname(source), `${basename(source)}-runova-${process.pid}-${fileNo}`);
  const env = { GIT_INDEX_FILE: copy };
  try {
    // Starting from the real index saves hashing every file again.
    // Without a copy git starts an empty one, which is slower and just as right.
    await copyIndex(source, copy).catch(() => rm(copy, { force: true }));
    await git(folder, ['add', '-A', '--', '.'], SLOW_MS, env);
    return (await git(folder, ['write-tree'], SLOW_MS, env)).trim();
  } catch {
    return null;
  } finally {
    await rm(copy, { force: true });
  }
}

/** What changed in a shared folder since a snapshot. */
export async function folderDiff(folder: string, since: string): Promise<string> {
  const now = await snapshotFolder(folder);
  return now ? readDiff(folder, [since, now, '--', '.']) : '';
}

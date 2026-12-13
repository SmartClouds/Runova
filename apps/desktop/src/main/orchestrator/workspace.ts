import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DIFF_FILE } from '@runova/core';
import { gitOrNull } from '../git/plumbing';
import {
  cleanRun,
  commitLane,
  folderDiff,
  hideTeamFolder,
  type LaneRecord,
  landRun,
  laneDiff,
  type MergeLaneResult,
  mergeLane,
  noteGiven,
  openLane,
  openRun,
  type PrepareLandingResult,
  prepareLanding,
  snapshotFolder,
} from './lanes';

/**
 * The folders of one run: worktrees of its own (see lanes.ts), or the project folder itself. The
 * driver asks for "the folder of this task" and does not have to know which of the two it is.
 */

/** Saved with the run, so a restart finds the same folders. */
export interface WorkspaceRecord {
  folder: string;
  /** Null: the team works in the project folder. */
  lanes: LaneRecord | null;
  /** Worktrees that were made ready to work in: task ids, and `run`. */
  ready: string[];
  /** The shared folder as each task found it, to show what the task changed. */
  snapshots: Record<string, string | null>;
}

export interface WorkspaceInput {
  folder: string;
  runId: string;
  useLanes: boolean;
  baseDir: string | null;
}

export interface WorkspaceHooks {
  /** Copies local files and runs the setup command in a new worktree. Throws when that fails. */
  setUp(cwd: string, signal: AbortSignal): Promise<void>;
  save(record: WorkspaceRecord): Promise<void>;
}

/** What a commit title starts with in repositories that write them that way. */
const CONVENTIONAL = /^[a-z]+(?:\([^)]+\))?!?: \S/;

/** `feat: add the parser (T001)` where the project writes titles like that, else `Add the parser (T001)`. */
export function commitTitle(title: string, taskId: string, recent: readonly string[]): string {
  const clean = title.replace(/\s+/g, ' ').trim() || taskId;
  const matching = recent.filter((subject) => CONVENTIONAL.test(subject)).length;
  if (recent.length === 0 || matching * 2 < recent.length) return `${clean} (${taskId})`;
  const type = /^(?:fix|repair|correct|stop)\b/i.test(clean)
    ? 'fix'
    : /^(?:document|docs)\b/i.test(clean)
      ? 'docs'
      : /^(?:refactor|clean up|tidy|move|rename|split)\b/i.test(clean)
        ? 'refactor'
        : 'feat';
  // A word like API or README keeps its capitals.
  const start = /^[A-Z][a-z]/.test(clean) ? clean[0]?.toLowerCase() + clean.slice(1) : clean;
  return `${type}: ${start} (${taskId})`;
}

export class TeamWorkspace {
  /** Making, merging and removing worktrees all touch the same repository, so one at a time. */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    readonly record: WorkspaceRecord,
    private readonly hooks: WorkspaceHooks,
  ) {}

  static async open(input: WorkspaceInput, hooks: WorkspaceHooks): Promise<TeamWorkspace> {
    const { folder, runId, baseDir } = input;
    const lanes = input.useLanes ? await openRun({ folder, runId, baseDir }) : null;
    if (!lanes) await hideTeamFolder(folder);
    const workspace = new TeamWorkspace({ folder, lanes, ready: [], snapshots: {} }, hooks);
    await hooks.save(workspace.record);
    return workspace;
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.chain.then(work);
    this.chain = next.catch(() => undefined);
    return next.finally(() => this.hooks.save(this.record));
  }

  private async makeReady(name: string, cwd: string, signal: AbortSignal): Promise<void> {
    if (this.record.ready.includes(name)) return;
    await this.hooks.setUp(cwd, signal);
    const { lanes } = this.record;
    const spot = name === 'run' ? lanes?.integration : lanes?.lanes[name];
    // Not knowing what the setup left behind is no reason to stop a run.
    if (spot) await noteGiven(spot).catch(() => undefined);
    this.record.ready.push(name);
    await this.hooks.save(this.record);
  }

  /** Where the merged work is: what the head reads, and what the first and last test runs check. */
  get runCwd(): string {
    return this.record.lanes?.integration.cwd ?? this.record.folder;
  }

  async readyRun(signal: AbortSignal): Promise<string> {
    if (this.record.lanes) await this.makeReady('run', this.runCwd, signal);
    return this.runCwd;
  }

  /** Where a task is worked on, if it has a place yet. */
  taskCwd(taskId: string): string | null {
    const { lanes, folder } = this.record;
    return lanes ? (lanes.lanes[taskId]?.cwd ?? null) : folder;
  }

  /** Makes a task's folder ready to work in. `conflict`: the user's newer commits clash with it. */
  async readyTask(taskId: string, conflict: boolean, signal: AbortSignal): Promise<string> {
    const { lanes, folder, snapshots } = this.record;
    if (!lanes) {
      if (!(taskId in snapshots)) {
        snapshots[taskId] = await snapshotFolder(folder);
        await this.hooks.save(this.record);
      }
      return folder;
    }
    const lane = await this.serial(() => openLane(lanes, taskId, { takeInBase: conflict }));
    await this.makeReady(taskId, lane.cwd, signal);
    return lane.cwd;
  }

  /** Commits a task's work in its worktree. In the project folder the user commits. */
  async commit(taskId: string, message: string): Promise<void> {
    const lane = this.record.lanes?.lanes[taskId];
    if (lane) await commitLane(lane, message);
  }

  /** What a task changed, also written to a file next to its brief. */
  async diff(taskId: string): Promise<string> {
    const { lanes, folder, snapshots } = this.record;
    const cwd = this.taskCwd(taskId);
    if (!cwd) return '';
    let diff: string;
    if (lanes) {
      const lane = lanes.lanes[taskId];
      diff = lane ? await laneDiff(lanes, lane) : '';
    } else {
      const since = snapshots[taskId];
      diff = since
        ? await folderDiff(folder, since)
        : 'This project has no git history to compare with. Read the files the task is about.';
    }
    await mkdir(dirname(join(cwd, DIFF_FILE)), { recursive: true });
    await writeFile(join(cwd, DIFF_FILE), diff, 'utf8');
    return diff;
  }

  async merge(taskId: string, title: string): Promise<MergeLaneResult> {
    const { lanes, folder } = this.record;
    if (!lanes) return { ok: true, commit: null };
    const log = (await gitOrNull(folder, ['log', '-20', '--no-merges', '--format=%s'])) ?? '';
    const message = commitTitle(title, taskId, log.split('\n').filter(Boolean));
    return this.serial(() => mergeLane(lanes, taskId, message));
  }

  prepareLanding(planFolder?: string): Promise<PrepareLandingResult> {
    const { lanes } = this.record;
    if (!lanes) return Promise.resolve({ ok: true, moved: false });
    return this.serial(() => prepareLanding(lanes, planFolder));
  }

  land(): Promise<{ commit: string | null; branch: string | null }> {
    const { lanes } = this.record;
    if (!lanes) return Promise.resolve({ commit: null, branch: null });
    return this.serial(() => landRun(lanes));
  }

  /** Removes the worktrees. Answers with what it kept because the work is nowhere else. */
  clean(keepUnfinished: boolean): Promise<string[]> {
    const { lanes } = this.record;
    if (!lanes) return Promise.resolve([]);
    return this.serial(() => cleanRun(lanes, { keepUnfinished }));
  }
}

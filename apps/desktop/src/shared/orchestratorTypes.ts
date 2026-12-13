import type {
  ActivityActor,
  ActivityEntry,
  ActivityKind,
  AgentTeam,
  InboxItem,
  OrchestrationState,
  OrchestratorOptions,
  RunCommands,
  RunPhase,
  TaskStory,
} from '@runova/core';

/** What the orchestrator's main process side and the renderer tell each other (E148 to E151). */

/** An entry as the log returns it. `seq` is where it stands, for paging. */
export interface StoredActivity extends ActivityEntry {
  seq: number;
}

export interface ActivityQuery {
  projectId?: string | null;
  runId?: string | null;
  taskId?: string | null;
  /** The agent's name, as the log shows it. */
  actor?: string | null;
  kinds?: ActivityKind[];
  /** Text to find in what was said and done. */
  text?: string | null;
  /** Only entries before this `seq`. */
  before?: number | null;
  limit?: number;
}

export interface ActivityPage {
  entries: StoredActivity[];
  /** Pass as `before` for the next page. Null: there is no more. */
  next: number | null;
}

/** Someone who appears in the log, for its filter. */
export interface ActivityPerson extends Pick<ActivityActor, 'name' | 'kind'> {
  entries: number;
}

/** A run as the history keeps it, long after its live state is gone. */
export interface RunRecord {
  id: string;
  projectId: string;
  title: string;
  goal: string | null;
  team: AgentTeam;
  phase: RunPhase;
  tasks: { id: string; title: string; stage: string }[];
  tokens: number;
  createdAt: number;
  endedAt: number | null;
}

export interface TaskHistory {
  story: TaskStory;
  entries: StoredActivity[];
}

/** A live run, or one that ended and is still loaded. */
export interface OrchestratorRunView {
  state: OrchestrationState;
  /** What waits on the user. */
  inbox: InboxItem[];
  /** Worktrees still there because they hold work that is nowhere else: task ids, or `run`. */
  kept: string[];
}

export interface OrchestratorStartInput {
  projectId: string;
  /** What the user wants done. The head splits it into tasks. */
  goal?: string | null;
  /** Or tasks that are on the board already. */
  taskIds?: string[] | null;
  title?: string | null;
  team: AgentTeam;
  options?: Partial<OrchestratorOptions>;
  /** Each task gets a worktree of its own, where git allows it. */
  worktrees: boolean;
}

export type OrchestratorStartResult =
  | { ok: true; run: OrchestratorRunView }
  | { ok: false; error: string };

/** A line of what is going on: the head thinking, a reviewer reading, a test run. */
export interface OrchestratorFeedEvent {
  runId: string;
  /** `head`, `tests`, or the id of the task it is about. */
  source: string;
  line: string;
  at: number;
}

/** What the start dialog shows about a project before a run. */
export interface OrchestratorPreparation {
  /** Why tasks can not have worktrees here. Null: they can. */
  worktreesBlocker: string | null;
  branch: string | null;
  /** Files with changes no worktree will have, because they are not committed. */
  uncommitted: string[];
  /** False: Claude Code will ask whether to trust this project. Null: there is no telling. */
  claudeTrusts: boolean | null;
  commands: RunCommands;
}

/** The last choices for a project. */
export interface OrchestratorProjectSettings {
  teamId: string | null;
  worktrees: boolean;
  options: OrchestratorOptions;
  /** The user has settled on a test and a setup command, which may be none. */
  commandsChosen: boolean;
}

export interface OrchestratorSettingsPatch {
  teamId?: string | null;
  worktrees?: boolean;
  options?: Partial<OrchestratorOptions>;
}

/** What the user can do to a run. */
export type OrchestratorAction =
  | { type: 'planApproved' }
  | { type: 'planRejected'; note: string }
  | { type: 'userAnswered'; questionId: string; text: string }
  | { type: 'userMessage'; text: string }
  | { type: 'userRetried'; taskId: string; note: string }
  | { type: 'userSkipped'; taskId: string }
  | { type: 'optionsChanged'; patch: Partial<OrchestratorOptions> }
  | { type: 'pause' }
  | { type: 'resume'; withoutTests?: boolean }
  | { type: 'stop' }
  | { type: 'land' };

/** An agent's terminal, shown as a tab in its project's workspace. */
export interface OrchestratorTabEvent {
  runId: string;
  projectId: string;
  tabId: string;
  cliId: string;
  title: string;
  runLabel: string;
  cwd: string;
}

export interface OrchestratorCloseTabEvent {
  projectId: string;
  tabId: string;
}

export type OrchestratorExportFormat = 'markdown' | 'json';

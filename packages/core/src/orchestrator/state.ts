import type { AgentTeam } from './types.js';

/** A run of a team (E147), as the app keeps it between events and across restarts. */

export interface OrchestratorOptions {
  /** The most tasks the user lets run at once. */
  maxParallel: number;
  /** Off: one task at a time whatever the head says. */
  headDecidesParallel: boolean;
  /** The user approves the head's plan before any agent starts. */
  approvePlan: boolean;
  /** Tasks start from failing tests unless the head leaves them out for a reason. */
  testFirst: boolean;
  /** Runova runs this itself to see the tests fail and pass. Null: nothing is checked. */
  testCommand: string | null;
  /** Runs once in every new worktree, such as an install. */
  setupCommand: string | null;
  maxReviewRounds: number;
  maxSessionsPerTask: number;
  /** The run pauses once its agents used this many tokens. */
  tokenLimit: number | null;
  /** Land the finished run on the user's branch without asking. */
  autoLand: boolean;
  closeFinishedTabs: boolean;
}

export const PARALLEL_LIMIT = 8;

export const DEFAULT_ORCHESTRATOR_OPTIONS: OrchestratorOptions = {
  maxParallel: 3,
  headDecidesParallel: true,
  approvePlan: true,
  testFirst: true,
  testCommand: null,
  setupCommand: null,
  maxReviewRounds: 3,
  maxSessionsPerTask: 6,
  tokenLimit: null,
  autoLand: false,
  closeFinishedTabs: true,
};

export const ORCHESTRATOR_TIMING = {
  /** A session that has not come up by now is started again, once. */
  launchTimeoutMs: 60_000,
  /**
   * A CLI with hooks reports the prompt it was started with within seconds. One that has not by
   * now is asking something first, such as whether to trust the folder. Nothing may be typed at
   * that question: Enter would answer it for the user.
   */
  startWatchMs: 45_000,
  /** How long a CLI without hooks must be quiet before its turn counts as over. */
  quietMs: 20_000,
  /** How long such a CLI may be quiet with no report before it is reminded. */
  staleMs: 120_000,
  /** After a CLI with hooks stops, how long its report may take to land. */
  stopGraceMs: 3_000,
} as const;

export type TaskStage =
  | 'queued'
  | 'tests'
  | 'check-red'
  | 'build'
  | 'check-green'
  | 'review'
  | 'merge'
  | 'done'
  | 'blocked';

export interface TaskAssignment {
  /** Member ids. Null tests: the task has none of its own. */
  tests: string | null;
  build: string;
  review: string;
  /** The files and folders the task may change. */
  areas: string[];
  testFirst: boolean;
  why: string;
}

export interface WorkSession {
  id: string;
  tabId: string | null;
  seatId: string;
  /** The task's session number, from 1. */
  no: number;
  /**
   * `preparing`: its folder is being made ready, which may take as long as an install does.
   * `idle`: its turn is over and it waits to be told something. `needs-you`: the CLI itself is
   * asking, such as for a permission.
   */
  phase: 'preparing' | 'starting' | 'working' | 'idle' | 'needs-you';
  startedAt: number;
  /** The CLI says itself when its turn ends. */
  exact: boolean;
  /** A CLI with hooks took its prompt, so what its terminal shows from here on is its work. */
  started: boolean;
  sawWork: boolean;
  quietSince: number | null;
  reminded: boolean;
  contextTokens: number | null;
}

export type JobKind = 'red' | 'green' | 'review' | 'merge';

export interface TaskJob {
  id: string;
  kind: JobKind;
  seatId: string | null;
  startedAt: number;
}

export type StuckReason =
  | 'tests-not-red'
  | 'tests-failing'
  | 'review-rounds'
  | 'review-failed'
  | 'blocked'
  | 'no-report'
  | 'session-lost'
  | 'too-many-sessions'
  | 'merge-failed';

export interface OrchestratorTask {
  id: string;
  title: string;
  /** File name inside the tasks folder. */
  file: string;
  /** Dependencies that are part of this run. The others were done before it started. */
  depends: string[];
  stage: TaskStage;
  assignment: TaskAssignment | null;
  session: WorkSession | null;
  job: TaskJob | null;
  /** What its agent is told next. */
  message: string | null;
  /** What the last session left for the next one, when the work carries on in a new session. */
  handoff: string | null;
  /** A merge left conflicts in the task's worktree, which its agent is sorting out. */
  conflict: boolean;
  /** Needs a decision before it can go on. */
  stuck: { reason: StuckReason; detail: string } | null;
  redTries: number;
  greenTries: number;
  reviewRounds: number;
  reviewFailures: number;
  sessions: number;
  losses: number;
  testedBy: string | null;
  builtBy: string[];
  reviewedBy: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  tokens: number;
}

export interface RunQuestion {
  /** `Q1`, counted through the run. */
  id: string;
  taskId: string | null;
  /** A seat id, or `head`. */
  from: string;
  fromName: string;
  /** Who has to answer. */
  to: 'head' | 'user';
  text: string;
  options: string[];
  /** Why the head passed it on. */
  why: string;
  askedAt: number;
  answer: { by: 'head' | 'user'; text: string; at: number } | null;
  /** The head has seen the user's answer to its own question. */
  seen: boolean;
}

export type RunPhase =
  /** The head is turning the goal into tasks. */
  | 'breaking-down'
  /** The head is dividing the tasks. */
  | 'planning'
  | 'approval'
  | 'running'
  /** The tests run once more over everything that was merged. */
  | 'checking'
  | 'ready'
  | 'landing'
  | 'complete'
  | 'stopped';

export type PauseReason =
  | 'user'
  | 'restart'
  | 'head-failed'
  | 'baseline-failed'
  | 'tests-broken'
  | 'token-limit'
  | 'setup-failed';

export interface RunPause {
  reason: PauseReason;
  detail: string;
  at: number;
}

/** What a turn of the head is about. */
export interface HeadAgenda {
  /** Tasks nobody has been given yet. */
  tasks: string[];
  questions: string[];
  stuck: string[];
  messages: string[];
  /** The head's own questions the user has answered since its last turn. */
  answered: string[];
}

export interface HeadState {
  /** The turn under way, or null. */
  turnId: string | null;
  /** What the turn under way was asked. Anything newer waits for the next one. */
  agenda: HeadAgenda | null;
  turns: number;
  /** What was wrong with the last answer, sent back with the next turn. */
  problems: string[];
  /** Answers in a row that could not be followed. */
  rejected: number;
  summary: string;
}

export interface RunMessage {
  id: string;
  text: string;
  at: number;
  seen: boolean;
  reply: string | null;
}

export interface OrchestrationState {
  id: string;
  projectId: string;
  title: string;
  /** What the user asked for, when the run started from a goal rather than tasks. */
  goal: string | null;
  docsFolder: string;
  team: AgentTeam;
  options: OrchestratorOptions;
  /** Each task has a worktree of its own. Off: the team works in the project folder. */
  lanes: boolean;
  phase: RunPhase;
  paused: RunPause | null;
  head: HeadState;
  /** What the head allowed, within the user's limit. */
  parallel: { max: number; why: string } | null;
  planApproved: boolean;
  baseline: 'pending' | 'running' | 'passed' | 'none';
  /** The final test run over the merged work. */
  finalCheck: { status: 'pending' | 'running' | 'passed' | 'failed' | 'none'; detail: string };
  jobId: string | null;
  tasks: OrchestratorTask[];
  questions: RunQuestion[];
  messages: RunMessage[];
  tokens: number;
  createdAt: number;
  endedAt: number | null;
  landing: { commit: string | null; branch: string | null } | null;
  /** Why the last try to land did not work. */
  landError: string | null;
  /** Counts everything the run numbers: entries, jobs, sessions. */
  seq: number;
}

export function isRunOver(state: Pick<OrchestrationState, 'phase'>): boolean {
  return state.phase === 'complete' || state.phase === 'stopped';
}

/** A task that has started and has not ended. */
export function isTaskActive(task: Pick<OrchestratorTask, 'stage'>): boolean {
  return task.stage !== 'queued' && task.stage !== 'done' && task.stage !== 'blocked';
}

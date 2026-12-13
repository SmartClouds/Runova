import {
  findSeat,
  formatTokenCount,
  HEAD_SEAT,
  isRunOver,
  type OrchestrationState,
  type OrchestratorTask,
  type PauseReason,
  type RunPhase,
  runInbox,
  type ScoreStage,
  type TaskStage,
  teamSeats,
  USER_ROW,
} from '@runova/core';
import type { OrchestratorRunView, RunRecord } from '@shared/orchestratorTypes';
import type { ChipTone } from '@/components/pageKit';

/** The words and colours the orchestrator's screens share. */

export interface StatusText {
  label: string;
  tone: ChipTone;
  /** Something is under way. */
  live?: boolean;
}

const PHASES: Record<RunPhase, StatusText> = {
  'breaking-down': { label: 'Splitting the goal', tone: 'primary', live: true },
  planning: { label: 'Planning', tone: 'primary', live: true },
  approval: { label: 'The plan waits for you', tone: 'warning' },
  running: { label: 'Working', tone: 'primary', live: true },
  checking: { label: 'Final test run', tone: 'primary', live: true },
  ready: { label: 'Ready to land', tone: 'warning' },
  landing: { label: 'Landing', tone: 'primary', live: true },
  complete: { label: 'Finished', tone: 'success' },
  stopped: { label: 'Stopped', tone: 'neutral' },
};

export function phaseText(phase: RunPhase, paused = false): StatusText {
  return paused && phase !== 'complete' && phase !== 'stopped'
    ? { label: 'Paused', tone: 'warning' }
    : PHASES[phase];
}

export const PAUSE_TITLES: Record<PauseReason, string> = {
  user: 'You paused the team',
  restart: 'Runova was closed while the team was working',
  'head-failed': 'The head gave no answer it could work with',
  'baseline-failed': 'The tests fail before any work has started',
  'tests-broken': 'The test command did not run',
  'token-limit': 'The token limit is reached',
  'setup-failed': 'A folder could not be made ready',
};

const STAGES: Record<TaskStage, string> = {
  queued: 'Waiting',
  tests: 'Writing tests',
  'check-red': 'Checking that the tests fail',
  build: 'Building',
  'check-green': 'Running the tests',
  review: 'In review',
  merge: 'Merging',
  done: 'Done',
  blocked: 'Set aside',
};

export function taskStatus(state: OrchestrationState, task: OrchestratorTask): StatusText {
  if (task.stage === 'done') return { label: STAGES.done, tone: 'success' };
  if (task.stage === 'blocked') return { label: STAGES.blocked, tone: 'neutral' };
  if (isRunOver(state)) return { label: 'Not finished', tone: 'neutral' };
  if (task.stuck) return { label: 'Stuck', tone: 'warning' };
  if (task.session?.phase === 'needs-you') return { label: 'Needs you', tone: 'warning' };
  const question = state.questions.find((item) => item.taskId === task.id && !item.answer);
  if (question) {
    return question.to === 'user'
      ? { label: 'Asks you', tone: 'warning' }
      : { label: `Asks ${state.team.head.name}`, tone: 'primary' };
  }
  if (task.stage === 'queued') {
    const waits = task.depends.filter(
      (id) => state.tasks.find((other) => other.id === id)?.stage !== 'done',
    );
    return {
      label: waits.length > 0 ? `After ${waits.join(', ')}` : STAGES.queued,
      tone: 'neutral',
    };
  }
  const live = task.session !== null || task.job !== null;
  if (task.conflict && task.stage === 'build') {
    return { label: 'Solving a conflict', tone: 'primary', live };
  }
  return { label: STAGES[task.stage], tone: 'primary', live };
}

/**
 * What each part of the work looks like, the raw HSL that goes into `hsl(...)`. The same on every
 * theme: the accent of one is the blue of the tests, of another the violet of the reviews.
 */
export const STAGE_INFO: Record<ScoreStage, { label: string; tone: string }> = {
  tests: { label: 'Tests', tone: '199 85% 46%' },
  build: { label: 'Build', tone: '152 62% 40%' },
  review: { label: 'Review', tone: '268 65% 60%' },
};

const STEP_OF: Record<TaskStage, number> = {
  queued: -1,
  tests: 0,
  'check-red': 0,
  build: 1,
  'check-green': 1,
  review: 2,
  merge: 3,
  done: 4,
  blocked: -1,
};

const STEPS = [
  ['tests', 'Tests'],
  ['build', 'Build'],
  ['review', 'Review'],
  ['merge', 'Merge'],
] as const;

export type StepState = 'done' | 'now' | 'next' | 'skipped';

/** How far a task is: how many of tests, build, review and merge are behind it. */
export function stageProgress(
  task: Pick<OrchestratorTask, 'stage' | 'assignment'>,
): { key: (typeof STEPS)[number][0]; label: string; state: StepState }[] {
  const now = STEP_OF[task.stage];
  return STEPS.map(([key, label], index) => {
    const skipped = key === 'tests' && task.assignment !== null && !task.assignment.testFirst;
    const state = skipped ? 'skipped' : index < now ? 'done' : index === now ? 'now' : 'next';
    return { key, label, state };
  });
}

export interface SeatStatus {
  text: string;
  tone: ChipTone;
  taskId: string | null;
  tabId: string | null;
  live: boolean;
}

/** What an agent is doing this moment, for its row on the score. */
export function seatStatus(run: OrchestrationState, seatId: string): SeatStatus {
  const idle: SeatStatus = { text: '', tone: 'neutral', taskId: null, tabId: null, live: false };
  if (isRunOver(run)) return idle;
  if (seatId === USER_ROW) {
    const waiting = runInbox(run).length;
    return waiting > 0
      ? {
          ...idle,
          text: `${plural(waiting, 'thing waits', 'things wait')} for you`,
          tone: 'warning',
        }
      : idle;
  }
  const reviewing = run.tasks.find(
    (task) => task.job?.kind === 'review' && task.job.seatId === seatId,
  );
  if (reviewing) {
    const { id } = reviewing;
    return { ...idle, text: `Reviewing ${id}`, tone: 'primary', taskId: id, live: true };
  }
  if (seatId === HEAD_SEAT) {
    if (run.phase === 'breaking-down') {
      return { ...idle, text: 'Splitting the goal', tone: 'primary', live: true };
    }
    return run.head.turnId
      ? { ...idle, text: 'Thinking', tone: 'primary', live: true }
      : { ...idle, text: 'Listening' };
  }
  const working = run.tasks.find((task) => task.session?.seatId === seatId);
  if (!working?.session) return { ...idle, text: 'Free' };
  const { phase, tabId } = working.session;
  const at = { ...idle, taskId: working.id, tabId };
  switch (phase) {
    case 'needs-you':
      return { ...at, text: `Needs you on ${working.id}`, tone: 'warning' };
    case 'preparing':
    case 'starting':
      return { ...at, text: `Getting ready for ${working.id}`, tone: 'primary', live: true };
    case 'idle': {
      const asked = run.questions.some((item) => item.taskId === working.id && !item.answer);
      return {
        ...at,
        text: asked ? 'Waits for an answer' : `Waits on ${working.id}`,
      };
    }
    case 'working': {
      const verb = working.stage === 'tests' ? 'Writing tests for' : 'Building';
      return { ...at, text: `${verb} ${working.id}`, tone: 'primary', live: true };
    }
  }
}

/** The CLI an agent or the head runs on. */
export function seatCli(run: Pick<OrchestrationState, 'team'>, seatId: string): string | null {
  return findSeat(run.team, seatId)?.cliId ?? null;
}

/** A member or seat id as a name, for a plan. */
export function memberName(run: Pick<OrchestrationState, 'team'>, id: string | null): string {
  if (!id) return 'Nobody';
  if (id === HEAD_SEAT) return run.team.head.name;
  return (
    run.team.members.find((member) => member.id === id)?.name ?? findSeat(run.team, id)?.name ?? id
  );
}

/** A run from either place it can be read: the live state, or the history. */
export interface RunInfo {
  id: string;
  projectId: string;
  title: string;
  goal: string | null;
  team: OrchestrationState['team'];
  status: StatusText;
  over: boolean;
  tasks: { id: string; title: string; stage: string }[];
  done: number;
  tokens: number;
  createdAt: number;
  endedAt: number | null;
  view: OrchestratorRunView | null;
}

export function runInfo(source: OrchestratorRunView | RunRecord): RunInfo {
  const view = 'state' in source ? source : null;
  const run = view ? view.state : (source as RunRecord);
  const over = isRunOver(run);
  return {
    id: run.id,
    projectId: run.projectId,
    title: run.title,
    goal: run.goal,
    team: run.team,
    status:
      view || over
        ? phaseText(run.phase, Boolean(view?.state.paused))
        : // The history knows of it, but nothing runs it any more.
          { label: 'Not finished', tone: 'neutral' },
    over: over || !view,
    tasks: run.tasks.map((task) => ({ id: task.id, title: task.title, stage: task.stage })),
    done: run.tasks.filter((task) => task.stage === 'done').length,
    tokens: run.tokens,
    createdAt: run.createdAt,
    endedAt: run.endedAt,
    view,
  };
}

/** Live runs first, then the history, each run once. */
export function mergeRuns(
  live: readonly OrchestratorRunView[],
  history: readonly RunRecord[],
): RunInfo[] {
  const seen = new Set(live.map((view) => view.state.id));
  const all = [...live.map(runInfo), ...history.filter((run) => !seen.has(run.id)).map(runInfo)];
  return all.sort((a, b) => Number(a.over) - Number(b.over) || b.createdAt - a.createdAt);
}

/** Tasks in the order they can be done: what waits on nothing first. */
export function inOrder<T extends { id: string; depends: string[] }>(tasks: readonly T[]): T[] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const depths = new Map<string, number>();
  const depth = (id: string, path: readonly string[] = []): number => {
    const known = depths.get(id);
    if (known !== undefined) return known;
    const task = byId.get(id);
    if (!task || path.includes(id)) return 0;
    const value = Math.max(0, ...task.depends.map((other) => depth(other, [...path, id]) + 1));
    depths.set(id, value);
    return value;
  };
  return [...tasks].sort(
    (a, b) => depth(a.id) - depth(b.id) || a.id.localeCompare(b.id, 'en', { numeric: true }),
  );
}

export function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
}

export function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function day(at: number, now = Date.now()): string {
  const midnight = (time: number): number => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  const date = new Date(at);
  const thisYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    ...(thisYear ? {} : { year: 'numeric' }),
  });
}

export function tokensText(tokens: number): string | null {
  return tokens > 0 ? `${formatTokenCount(tokens)} tokens` : null;
}

/** "Opus and 2 agents". */
export function teamSize(team: OrchestrationState['team']): string {
  const agents = teamSeats(team).length;
  return `${team.head.name} and ${agents} ${agents === 1 ? 'agent' : 'agents'}`;
}

export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

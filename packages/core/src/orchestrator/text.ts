import { formatTokenCount } from '../relay/format.js';
import { parallelLimit } from './rules.js';
import { type InboxItem, runInbox } from './runner.js';
import { type ScoreBar, type ScoreRow, type ScoreStage, USER_ROW } from './score.js';
import {
  isRunOver,
  type OrchestrationState,
  type OrchestratorTask,
  type PauseReason,
  type RunPhase,
  type TaskStage,
} from './state.js';
import { findSeat, teamSeats } from './team.js';
import { HEAD_SEAT } from './types.js';
import { neverStarted } from './workSteps.js';

/** The words for a run, its tasks and its agents, the same in the window and on the phone. */

export type StatusTone = 'neutral' | 'primary' | 'success' | 'warning';

export interface StatusText {
  label: string;
  tone: StatusTone;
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

export function runPhaseText(phase: RunPhase, paused = false): StatusText {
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

export function runTaskStatus(state: OrchestrationState, task: OrchestratorTask): StatusText {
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
  tone: StatusTone;
  taskId: string | null;
  tabId: string | null;
  live: boolean;
}

/** What an agent is doing this moment, for its row on the score. */
export function runSeatStatus(run: OrchestrationState, seatId: string): SeatStatus {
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

/** Tasks in the order they can be done: what waits on nothing first. */
export function tasksInOrder<T extends { id: string; depends: string[] }>(
  tasks: readonly T[],
): T[] {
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

export function runDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
}

const DOING: Record<ScoreStage, string> = { tests: 'tests', build: 'build', review: 'reviewing' };

/** A bar in words: "Opus, reviewing T001, 7 min so far". */
export function barText(row: Pick<ScoreRow, 'name'>, bar: ScoreBar, end: number): string {
  const length = runDuration((bar.end ?? end) - bar.start);
  return `${row.name}, ${DOING[bar.stage]} ${bar.taskId}, ${length}${bar.end === null ? ' so far' : ''}`;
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

/** A plan as who does what. */
export interface PlanCard {
  /** "Up to 2 tasks run side by side.", or null when there is nothing to say about it. */
  together: string | null;
  why: string | null;
  tasks: {
    id: string;
    title: string;
    after: string[];
    why: string;
    /** Names. Null tests: the task has none of its own. */
    tests: string | null;
    build: string;
    review: string;
  }[];
}

interface CardBase {
  id: string;
  taskId: string | null;
  tone: 'primary' | 'warning' | 'destructive';
  title: string;
  description: string | null;
  detail: string | null;
}

/** Something that waits for the user, in words. */
export type InboxCard = CardBase &
  (
    | { kind: 'plan'; plan: PlanCard }
    | { kind: 'question'; asker: string; options: string[] }
    | { kind: 'session'; tabId: string | null; canStartAgain: boolean }
    | { kind: 'paused'; action: string; withoutTests: boolean }
    /** `error`: the detail says why landing was refused. */
    | { kind: 'ready'; action: string; error: boolean }
  );

function planCard(run: OrchestrationState): PlanCard {
  const { parallel } = run;
  const limit = parallelLimit(run);
  const several = parallel !== null && run.tasks.length > 1;
  return {
    together: !several
      ? null
      : limit > 1
        ? `Up to ${limit} tasks run side by side.`
        : 'One task at a time.',
    why: several ? parallel.why : null,
    tasks: tasksInOrder(run.tasks).map(({ id, title, depends, assignment }) => ({
      id,
      title,
      after: depends,
      why: assignment?.why ?? '',
      tests: assignment?.testFirst ? memberName(run, assignment.tests) : null,
      build: memberName(run, assignment?.build ?? null),
      review: memberName(run, assignment?.review ?? null),
    })),
  };
}

export function inboxCard(run: OrchestrationState, item: InboxItem): InboxCard {
  const head = run.team.head.name;
  const task = run.tasks.find((one) => one.id === item.taskId);
  const base: CardBase = {
    id: item.id,
    taskId: item.taskId,
    tone: 'warning',
    title: item.text,
    description: null,
    detail: null,
  };
  switch (item.kind) {
    case 'plan':
      return {
        ...base,
        kind: 'plan',
        title: `${head} has a plan for ${plural(run.tasks.length, 'task')}`,
        description: run.head.summary || null,
        plan: planCard(run),
      };
    case 'question': {
      const question = run.questions.find((one) => one.id === item.id);
      const asker = question?.fromName ?? head;
      return {
        ...base,
        kind: 'question',
        title: `${asker} asks${item.taskId ? ` about ${item.taskId}` : ''}`,
        description: question?.why ? `${head} passed this on: ${question.why}` : null,
        detail: item.text,
        asker,
        options: question?.options ?? [],
      };
    }
    case 'session':
      return {
        ...base,
        kind: 'session',
        description: `For ${item.taskId}. Answer it there, and the agent goes on by itself.`,
        tabId: task?.session?.tabId ?? null,
        canStartAgain: task ? neverStarted(task) : false,
      };
    case 'paused': {
      const reason = run.paused?.reason ?? 'user';
      const withoutTests = reason === 'baseline-failed' || reason === 'tests-broken';
      return {
        ...base,
        kind: 'paused',
        title: PAUSE_TITLES[reason],
        // The title already says what happened, so this says what it means for the work.
        detail:
          reason === 'restart'
            ? 'Nothing is lost. The work is in its folders, and the agents carry on from there.'
            : run.paused?.detail || null,
        action: withoutTests ? 'Try again' : reason === 'token-limit' ? 'Go on anyway' : 'Resume',
        withoutTests,
      };
    }
    case 'ready': {
      const { finalCheck, landError, tasks } = run;
      const done = tasks.filter((one) => one.stage === 'done').length;
      const failed = finalCheck.status === 'failed';
      const tests =
        finalCheck.status === 'passed'
          ? 'All tests pass on the merged work.'
          : failed
            ? 'The tests fail on the merged work. Tell the head, or land it as it is.'
            : 'No tests were run on the merged work.';
      return {
        ...base,
        kind: 'ready',
        tone: failed ? 'destructive' : 'primary',
        title:
          done < tasks.length
            ? `${done} of ${plural(tasks.length, 'task')} can land`
            : 'The work is ready to land',
        description: `${tests} Landing puts it on the branch you are on. Nothing is pushed.`,
        detail: landError ?? (failed ? finalCheck.detail || null : null),
        action: failed ? 'Land anyway' : 'Land the work',
        error: landError !== null,
      };
    }
  }
}

export interface TalkLine {
  id: string;
  at: number;
  mine: boolean;
  by: string;
  text: string;
  /** The head has not taken it in yet. */
  waiting: boolean;
}

/** What the user and the head said to each other, with the answers either of them gave. */
export function headConversation(run: OrchestrationState): TalkLine[] {
  const head = run.team.head.name;
  const lines: TalkLine[] = [];
  for (const { id, at, text, seen, reply } of run.messages) {
    lines.push({ id, at, mine: true, by: 'You', text, waiting: !seen });
    if (reply) {
      lines.push({ id: `${id}-reply`, at, mine: false, by: head, text: reply, waiting: false });
    }
  }
  for (const question of run.questions) {
    if (!question.answer) continue;
    const mine = question.answer.by === 'user';
    lines.push({
      id: question.id,
      at: question.answer.at,
      mine,
      by: mine ? 'You' : head,
      text: `${question.fromName} asked: ${question.text}\n\n${question.answer.text}`,
      waiting: false,
    });
  }
  return lines.sort((a, b) => a.at - b.at);
}

/**
 * A short mark of what the user is asked to decide: the plan as it is, or the work as it would
 * land. A screen that is a moment old sends back the mark it showed, so a yes never goes to
 * something else than what was read. It tells versions apart and protects nothing.
 */
export function decisionKey(run: OrchestrationState): string {
  const text = JSON.stringify([
    run.phase,
    run.head.turns,
    run.parallel,
    run.finalCheck.status,
    run.tasks.map(({ id, stage, depends, assignment }) => [id, stage, depends, assignment]),
  ]);
  let hash = 2_166_136_261;
  let other = 5_381;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    hash = Math.imul(hash ^ code, 16_777_619);
    other = Math.imul(other, 33) ^ code;
  }
  return (hash >>> 0).toString(36) + (other >>> 0).toString(36);
}

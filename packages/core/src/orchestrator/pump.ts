import { type ActivityActor, RUNOVA_ACTOR } from './activity.js';
import { reviewSeats, startBlocker } from './rules.js';
import {
  type HeadAgenda,
  isRunOver,
  isTaskActive,
  type OrchestrationState,
  type OrchestratorTask,
  type RunQuestion,
  type TaskJob,
} from './state.js';
import type { Step } from './step.js';
import { teamSeats } from './team.js';
import { HEAD_SEAT, type TeamSeat } from './types.js';

/**
 * Everything a run starts comes out of here: the head's turns, sessions, test runs, reviews and
 * merges. It looks only at the state, so a paused run starts nothing, and a run brought back after
 * a restart asks again for exactly what was cut short.
 */

/** What the head has to deal with now. */
export function headAgenda(state: OrchestrationState): HeadAgenda {
  const open = (question: RunQuestion) => !question.answer;
  const asked = new Set(
    state.questions
      .filter((question) => question.from === HEAD_SEAT && open(question))
      .map((question) => question.taskId),
  );
  // The head asked something about the plan itself, so the plan waits for the answer.
  const planHeld = asked.has(null);
  return {
    tasks: planHeld
      ? []
      : state.tasks
          .filter((task) => task.stage === 'queued' && !task.assignment)
          .map((task) => task.id),
    questions: state.questions
      .filter((question) => question.to === 'head' && open(question))
      .map((question) => question.id),
    stuck: state.tasks
      .filter((task) => task.stuck && task.stage !== 'blocked' && !asked.has(task.id))
      .map((task) => task.id),
    messages: state.messages.filter((message) => !message.seen).map((message) => message.id),
    answered: state.questions
      .filter((question) => question.from === HEAD_SEAT && question.answer && !question.seen)
      .map((question) => question.id),
  };
}

function isEmpty(agenda: HeadAgenda): boolean {
  return Object.values(agenda).every((list) => list.length === 0);
}

/** The agent of a task waits for an answer. */
export function hasOpenQuestion(state: OrchestrationState, task: OrchestratorTask): boolean {
  return state.questions.some(
    (question) => question.taskId === task.id && question.from !== HEAD_SEAT && !question.answer,
  );
}

/**
 * The seat a task's next session runs on, or null when it has to wait. A task stays with the copy
 * that already worked on it, so there is always another one left to review it.
 */
function seatForSession(
  state: OrchestrationState,
  task: OrchestratorTask,
  stage: 'tests' | 'build',
): TeamSeat | null {
  const memberId = stage === 'tests' ? task.assignment?.tests : task.assignment?.build;
  if (!memberId) return null;
  const seats = teamSeats(state.team).filter((seat) => seat.memberId === memberId);
  const before = [...task.builtBy, task.testedBy];
  const own = seats.filter((seat) => before.includes(seat.id));
  const busy = new Set(
    state.tasks.flatMap((other) => [
      other.session?.seatId,
      other.job?.kind === 'review' ? other.job.seatId : null,
    ]),
  );
  return (own.length > 0 ? own : seats).find((seat) => !busy.has(seat.id)) ?? null;
}

export function logBuildStart(step: Step, task: OrchestratorTask, seatId: string): void {
  if (!task.builtBy.includes(seatId)) task.builtBy.push(seatId);
  step.log('work', step.actor(seatId), `Started building ${task.id}.`, {
    taskId: task.id,
    stage: 'build',
    result: 'started',
  });
}

/** An agent goes on with a task it had put down, or starts the next part of it. */
export function logResume(step: Step, task: OrchestratorTask, seatId: string): void {
  if (task.stage === 'build' && !task.builtBy.includes(seatId)) {
    logBuildStart(step, task, seatId);
    return;
  }
  step.log('work', step.actor(seatId), `Went on with ${task.id}.`, {
    taskId: task.id,
    stage: task.stage,
    result: 'resumed',
  });
}

function pumpSession(step: Step, task: OrchestratorTask, stage: 'tests' | 'build'): void {
  const { s, now } = step;
  if (task.session) {
    if (task.session.phase !== 'idle' || task.message === null) return;
    step.emit({
      type: 'sendMessage',
      taskId: task.id,
      sessionId: task.session.id,
      text: task.message,
    });
    task.message = null;
    task.session.phase = 'working';
    task.session.sawWork = false;
    task.session.quietSince = null;
    task.session.reminded = false;
    logResume(step, task, task.session.seatId);
    return;
  }
  if (hasOpenQuestion(s, task)) return;
  const seat = seatForSession(s, task, stage);
  if (!seat) return;
  if (task.sessions >= s.options.maxSessionsPerTask) {
    step.stick(task, 'too-many-sessions');
    return;
  }
  // A new session is told everything in its brief.
  task.handoff = [task.handoff, task.message].filter(Boolean).join('\n\n') || null;
  task.message = null;
  task.sessions += 1;
  task.session = {
    id: step.nextId('s'),
    tabId: null,
    seatId: seat.id,
    no: task.sessions,
    phase: 'preparing',
    startedAt: now,
    exact: false,
    started: false,
    sawWork: false,
    quietSince: null,
    reminded: false,
    contextTokens: null,
  };
  step.emit({ type: 'startSession', taskId: task.id, sessionId: task.session.id });
  if (stage === 'build') {
    logBuildStart(step, task, seat.id);
    return;
  }
  task.testedBy = seat.id;
  step.log('work', step.actor(seat.id), `Started on the tests of ${task.id}.`, {
    taskId: task.id,
    stage: 'tests',
    result: 'started',
  });
}

function startJob(
  step: Step,
  task: OrchestratorTask,
  kind: TaskJob['kind'],
  seatId: string | null = null,
): string {
  task.job = { id: step.nextId('j'), kind, seatId, startedAt: step.now };
  return task.job.id;
}

function pumpReview(step: Step, task: OrchestratorTask): void {
  const { s } = step;
  const busy = new Set(
    s.tasks.flatMap((other) => [
      other.job?.kind === 'review' ? other.job.seatId : null,
      // An agent whose own turn is over can review meanwhile. Waiting for it to finish its task
      // could wait forever, when its task waits for a review too.
      other.session && other.session.phase !== 'idle' ? other.session.seatId : null,
    ]),
  );
  const allowed = reviewSeats(s, task);
  // Everyone who could review it has worked on it, so the head does.
  const seatId = (allowed.length > 0 ? allowed : [HEAD_SEAT]).find((id) => !busy.has(id));
  if (!seatId) return;
  step.emit({
    type: 'runReview',
    jobId: startJob(step, task, 'review', seatId),
    taskId: task.id,
    seatId,
  });
  step.log('review', step.actor(seatId), `Started reviewing ${task.id}.`, {
    taskId: task.id,
    stage: 'review',
    result: 'started',
  });
}

function pumpTask(step: Step, task: OrchestratorTask): void {
  if (task.stuck || task.job) return;
  switch (task.stage) {
    case 'tests':
    case 'build':
      pumpSession(step, task, task.stage);
      return;
    case 'check-red':
    case 'check-green': {
      const kind = task.stage === 'check-red' ? 'red' : 'green';
      step.emit({ type: 'runTests', jobId: startJob(step, task, kind), taskId: task.id, kind });
      return;
    }
    case 'review':
      pumpReview(step, task);
      return;
    case 'merge':
      // One at a time: the next one merges on top of this one.
      if (step.s.tasks.some((other) => other.job?.kind === 'merge')) return;
      step.emit({ type: 'merge', jobId: startJob(step, task, 'merge'), taskId: task.id });
      return;
    default:
      return;
  }
}

function pumpQueue(step: Step): void {
  const { s } = step;
  for (const task of s.tasks) {
    if (startBlocker(s, task)) continue;
    const stage = task.assignment?.testFirst && task.assignment.tests ? 'tests' : 'build';
    // Nobody is free: it stays in the queue, so it holds no place and no files.
    if (!seatForSession(s, task, stage)) continue;
    const beside = s.tasks.filter((other) => isTaskActive(other)).map((other) => other.id);
    task.startedAt ??= step.now;
    step.setStage(task, stage);
    pumpTask(step, task);
    if (beside.length > 0) {
      step.log('parallel', step.head, `${task.id} runs beside ${beside.join(' and ')}.`, {
        taskId: task.id,
        detail: s.parallel?.why ?? '',
      });
    }
  }
}

export function startLanding(step: Step, actor: ActivityActor): void {
  step.s.phase = 'landing';
  step.s.landError = null;
  step.log('landing', actor, 'Started landing the work.', { result: 'started' });
  step.emit({ type: 'land' });
}

/** True when every task is done, set aside, or waits on one that is. */
function nothingLeft(state: OrchestrationState): boolean {
  if (state.head.turnId || state.tasks.some(isTaskActive)) return false;
  if (!isEmpty(headAgenda(state))) return false;
  if (state.questions.some((question) => !question.answer)) return false;
  return state.tasks.every((task) => task.stage !== 'queued' || startBlocker(state, task) !== null);
}

/** The last test run over the merged work, then landing or the end. */
function pumpFinish(step: Step): void {
  const { s } = step;
  const done = s.tasks.filter((task) => task.stage === 'done').length;
  const total = s.tasks.length;
  if (s.phase === 'running') {
    if (!nothingLeft(s)) return;
    s.phase = 'checking';
    const check = done > 0 && s.lanes && s.options.testCommand !== null;
    s.finalCheck = { status: check ? 'pending' : 'none', detail: '' };
  }
  if (s.phase !== 'checking') return;
  if (s.finalCheck.status === 'pending' && !s.jobId) {
    s.jobId = step.nextId('j');
    s.finalCheck.status = 'running';
    step.emit({ type: 'runTests', jobId: s.jobId, taskId: null, kind: 'final' });
  }
  if (s.finalCheck.status === 'pending' || s.finalCheck.status === 'running') return;

  const count = `${done} of ${total} tasks are done.`;
  if (!s.lanes || done === 0) {
    s.phase = 'complete';
    s.endedAt = step.now;
    step.log('run', RUNOVA_ACTOR, `Finished: ${count}`, { result: 'done' });
    step.notify('finished', `${s.title} is finished`, count);
    return;
  }
  s.phase = 'ready';
  // Failing tests and unfinished tasks always wait for the user, whatever the setting says.
  if (s.options.autoLand && s.finalCheck.status !== 'failed' && done === total) {
    startLanding(step, RUNOVA_ACTOR);
    return;
  }
  step.notify(
    'ready',
    `${s.title} is ready to land`,
    s.finalCheck.status === 'failed' ? 'The tests fail on the merged work.' : count,
  );
}

export function pump(step: Step): void {
  const { s } = step;
  if (isRunOver(s) || s.paused || s.phase === 'landing') return;

  if (s.phase === 'breaking-down') {
    if (s.jobId || s.questions.some((question) => !question.answer)) return;
    s.jobId = step.nextId('j');
    step.emit({ type: 'breakDown', jobId: s.jobId });
    return;
  }

  // The head thinks while the tests run, so neither waits for the other.
  if (s.baseline === 'pending' && !s.jobId) {
    s.jobId = step.nextId('j');
    s.baseline = 'running';
    step.emit({ type: 'runTests', jobId: s.jobId, taskId: null, kind: 'baseline' });
  }

  if (!s.head.turnId) {
    const agenda = headAgenda(s);
    if (!isEmpty(agenda)) {
      s.head.turnId = step.nextId('h');
      s.head.agenda = agenda;
      s.head.turns += 1;
      step.emit({ type: 'runHead', turnId: s.head.turnId, agenda });
    }
  }

  if (s.phase === 'planning') {
    if (s.head.turnId || s.tasks.some((task) => !task.assignment)) return;
    if (!s.planApproved) {
      s.phase = 'approval';
      step.notify('plan', `${s.title}: the plan is ready`, s.head.summary);
      return;
    }
    s.phase = 'running';
  }

  if (s.phase === 'running') {
    if (s.baseline === 'pending' || s.baseline === 'running') return;
    for (const task of s.tasks) if (isTaskActive(task)) pumpTask(step, task);
    pumpQueue(step);
  }
  pumpFinish(step);
}

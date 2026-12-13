import { RUNOVA_ACTOR, USER_ACTOR } from './activity.js';
import type { OrchestratorEvent, OrchestratorTransition, RunTaskInput } from './events.js';
import {
  answerQuestion,
  blockTask,
  handleDecision,
  rejectHead,
  reopenTask,
  retryTask,
} from './headSteps.js';
import { pump, startLanding } from './pump.js';
import {
  DEFAULT_ORCHESTRATOR_OPTIONS,
  isRunOver,
  isTaskActive,
  type OrchestrationState,
  type OrchestratorOptions,
  type OrchestratorTask,
  PARALLEL_LIMIT,
  type TaskJob,
} from './state.js';
import { firstLine, Step } from './step.js';
import { findSeat } from './team.js';
import { type AgentTeam, HEAD_SEAT } from './types.js';
import {
  finishTask,
  handleConflict,
  handleLandConflict,
  handleNoReport,
  handlePrompt,
  handleReport,
  handleReview,
  handleReviewFailed,
  handleRunTests,
  handleStatus,
  handleTaskTests,
  loseSession,
  neverStarted,
  tickSession,
} from './workSteps.js';

/**
 * How a run of a team moves (E147). Pure and clock-free, like Relay's runner: an event comes in
 * with the time, and the next state and the work to do come out. Events only change the state;
 * whatever has to be started because of it comes out of `pump`.
 */

export interface CreateOrchestrationInput {
  id: string;
  projectId: string;
  title: string;
  /** Null when the run works on tasks that exist already. */
  goal: string | null;
  docsFolder: string;
  team: AgentTeam;
  options?: Partial<OrchestratorOptions>;
  lanes: boolean;
  tasks: RunTaskInput[];
  now: number;
}

function newTasks(inputs: readonly RunTaskInput[]): OrchestratorTask[] {
  const inRun = new Set(inputs.map((input) => input.id));
  return inputs.map((input) => ({
    id: input.id,
    title: input.title,
    file: input.file,
    depends: input.depends.filter((id) => inRun.has(id)),
    stage: 'queued',
    assignment: null,
    session: null,
    job: null,
    message: null,
    handoff: null,
    conflict: false,
    stuck: null,
    redTries: 0,
    greenTries: 0,
    reviewRounds: 0,
    reviewFailures: 0,
    sessions: 0,
    losses: 0,
    testedBy: null,
    builtBy: [],
    reviewedBy: null,
    startedAt: null,
    finishedAt: null,
    tokens: 0,
  }));
}

function cleanOptions(options: OrchestratorOptions): OrchestratorOptions {
  const whole = (value: number, high: number) =>
    Math.min(high, Math.max(1, Math.round(value) || 1));
  return {
    ...options,
    maxParallel: whole(options.maxParallel, PARALLEL_LIMIT),
    maxReviewRounds: whole(options.maxReviewRounds, 10),
    maxSessionsPerTask: whole(options.maxSessionsPerTask, 20),
    testCommand: options.testCommand?.trim() || null,
    setupCommand: options.setupCommand?.trim() || null,
    tokenLimit: options.tokenLimit && options.tokenLimit > 0 ? options.tokenLimit : null,
  };
}

export function createOrchestration(input: CreateOrchestrationInput): OrchestrationState {
  const options = cleanOptions({ ...DEFAULT_ORCHESTRATOR_OPTIONS, ...input.options });
  return {
    id: input.id,
    projectId: input.projectId,
    title: input.title,
    goal: input.goal,
    docsFolder: input.docsFolder,
    team: input.team,
    options,
    lanes: input.lanes,
    phase: input.tasks.length > 0 ? 'planning' : 'breaking-down',
    paused: null,
    head: { turnId: null, agenda: null, turns: 0, problems: [], rejected: 0, summary: '' },
    parallel: null,
    planApproved: !options.approvePlan,
    baseline: options.testCommand ? 'pending' : 'none',
    finalCheck: { status: 'none', detail: '' },
    jobId: null,
    tasks: newTasks(input.tasks),
    questions: [],
    messages: [],
    tokens: 0,
    createdAt: input.now,
    endedAt: null,
    landing: null,
    landError: null,
    seq: 0,
  };
}

export interface InboxItem {
  kind: 'plan' | 'question' | 'session' | 'paused' | 'ready';
  id: string;
  taskId: string | null;
  text: string;
}

/** Everything that waits on the user. */
export function runInbox(state: OrchestrationState): InboxItem[] {
  if (isRunOver(state)) return [];
  const items: InboxItem[] = [];
  const add = (kind: InboxItem['kind'], id: string, taskId: string | null, text: string) =>
    items.push({ kind, id, taskId, text });
  if (state.paused && state.paused.reason !== 'user') {
    add('paused', 'paused', null, state.paused.detail);
  }
  if (state.phase === 'approval') add('plan', 'plan', null, state.head.summary);
  for (const question of state.questions) {
    if (question.to === 'user' && !question.answer) {
      add('question', question.id, question.taskId, question.text);
    }
  }
  for (const task of state.tasks) {
    if (task.session?.phase !== 'needs-you') continue;
    const name = findSeat(state.team, task.session.seatId)?.name ?? 'An agent';
    const text = neverStarted(task)
      ? `${name} has not started. Its terminal may be asking whether to trust this folder.`
      : `${name} is asking for something in its terminal.`;
    add('session', task.session.id, task.id, text);
  }
  if (state.phase === 'ready') {
    add('ready', 'ready', null, state.landError ?? 'The work is ready to land.');
  }
  return items;
}

/** The app was closed and opened again. `alive` are the sessions that are still there. */
function restart(step: Step, alive: ReadonlySet<string>): void {
  const { s } = step;
  if (isRunOver(s)) return;
  const busy =
    s.head.turnId !== null ||
    s.jobId !== null ||
    s.phase === 'landing' ||
    s.tasks.some((task) => task.job || task.session);
  s.head.turnId = null;
  s.head.agenda = null;
  s.jobId = null;
  if (s.baseline === 'running') s.baseline = 'pending';
  if (s.finalCheck.status === 'running') s.finalCheck.status = 'pending';
  // Landing checks what is there before it does anything, so the user can ask for it again.
  if (s.phase === 'landing') s.phase = 'ready';
  for (const task of s.tasks) {
    task.job = null;
    const { session } = task;
    if (!session || alive.has(session.id)) continue;
    task.session = null;
    if (session.phase === 'idle') continue;
    task.handoff ??=
      'Runova was closed in the middle of this work. The changes are in the folder. Look at them first, then carry on.';
    // Closing the app is not the agent's doing, so it does not cost the task a session.
    task.sessions = Math.max(0, task.sessions - 1);
  }
  // Nothing spends tokens by itself when the app opens: the user starts it again.
  if (busy) step.pause('restart', 'Runova was closed while the team was working. Resume to go on.');
}

function stop(step: Step): void {
  const { s } = step;
  if (s.head.turnId) step.emit({ type: 'cancelJob', jobId: s.head.turnId });
  if (s.jobId) step.emit({ type: 'cancelJob', jobId: s.jobId });
  s.head.turnId = null;
  s.head.agenda = null;
  s.jobId = null;
  for (const task of s.tasks) {
    const active = isTaskActive(task);
    step.cancelJob(task);
    step.closeSession(task, true);
    if (active) step.emit({ type: 'setTaskStatus', taskId: task.id, status: 'todo' });
  }
  s.phase = 'stopped';
  s.paused = null;
  s.endedAt = step.now;
  step.log('run', USER_ACTOR, 'Stopped the run.', { result: 'stopped' });
}

function resume(step: Step, withoutTests: boolean): void {
  const { s } = step;
  if (!s.paused) return;
  const { reason } = s.paused;
  s.paused = null;
  s.head.rejected = 0;
  if (withoutTests) {
    s.options.testCommand = null;
    s.baseline = 'none';
    step.log('decision', USER_ACTOR, 'Go on without checking the tests.');
  }
  if (reason === 'token-limit' && s.options.tokenLimit) {
    // As much again, or the next turn would stop it once more.
    s.options.tokenLimit = s.tokens + s.options.tokenLimit;
  }
  step.log('run', USER_ACTOR, 'Resumed the run.');
}

function applyRun(step: Step, event: OrchestratorEvent): void {
  const { s } = step;
  switch (event.type) {
    case 'start':
      step.log('run', USER_ACTOR, `Started ${s.title} with ${s.team.name}.`, {
        detail: s.goal ?? s.tasks.map((task) => `${task.id} ${task.title}`).join('\n'),
        result: 'started',
      });
      return;
    case 'tick':
      if (!s.paused) for (const task of s.tasks) tickSession(step, task);
      return;
    case 'brokenDown':
      if (s.jobId !== event.jobId) return;
      s.jobId = null;
      s.tasks = newTasks(event.tasks);
      s.phase = 'planning';
      for (const question of s.questions) question.seen = true;
      step.log('plan', step.head, event.summary || 'Split the goal into tasks.', {
        detail: s.tasks.map((task) => `${task.id} ${task.title}`).join('\n'),
        stage: 'plan',
      });
      return;
    case 'breakDownAsked':
      if (s.jobId !== event.jobId) return;
      s.jobId = null;
      for (const item of event.questions) {
        step.ask({
          taskId: null,
          from: HEAD_SEAT,
          fromName: s.team.head.name,
          to: 'user',
          text: item.question,
          options: item.options,
          why: '',
        });
      }
      return;
    case 'breakDownFailed':
      if (s.jobId !== event.jobId) return;
      s.jobId = null;
      step.pause('head-failed', event.error);
      return;
    case 'headAnswered':
      if (s.head.turnId === event.turnId) handleDecision(step, event.decision);
      return;
    case 'headFailed':
      if (s.head.turnId !== event.turnId) return;
      s.head.turnId = null;
      s.head.agenda = null;
      step.log('problem', step.head, 'The head gave no usable answer.', { detail: event.error });
      rejectHead(step, [event.error]);
      return;
    case 'setupFailed':
      // Whatever was waiting for the folder is asked for again once the user resumes.
      if (s.head.turnId) step.emit({ type: 'cancelJob', jobId: s.head.turnId });
      s.head.turnId = null;
      s.head.agenda = null;
      if (s.baseline === 'running') s.baseline = 'pending';
      if (s.finalCheck.status === 'running') s.finalCheck.status = 'pending';
      s.jobId = null;
      step.pause('setup-failed', event.error);
      return;
    case 'landed':
      if (s.phase !== 'landing') return;
      s.phase = 'complete';
      s.endedAt = step.now;
      s.landing = { commit: event.commit, branch: event.branch };
      step.log(
        'landing',
        RUNOVA_ACTOR,
        event.branch ? `Landed the work on ${event.branch}.` : 'Landed the work.',
        { result: 'done', detail: event.commit ? `Commit ${event.commit}` : '' },
      );
      step.notify('finished', `${s.title} is finished`, 'The work is on your branch.');
      return;
    case 'landFailed':
      if (s.phase !== 'landing') return;
      s.phase = 'ready';
      s.landError = event.error;
      step.log('landing', RUNOVA_ACTOR, 'The work could not be landed.', {
        result: 'failed',
        detail: event.error,
      });
      step.notify('ready', `${s.title} could not be landed`, firstLine(event.error));
      return;
    case 'landConflicted':
      if (s.phase === 'landing') handleLandConflict(step, event.files);
      return;
    case 'tokensUsed': {
      s.tokens += event.tokens;
      const task = step.task(event.taskId);
      if (task) task.tokens += event.tokens;
      const limit = s.options.tokenLimit;
      if (limit && s.tokens >= limit) {
        step.pause('token-limit', `The team used ${s.tokens} tokens, which is the limit you set.`);
      }
      return;
    }
    default:
      return;
  }
}

function applyUser(step: Step, event: OrchestratorEvent): void {
  const { s } = step;
  switch (event.type) {
    case 'planApproved':
      if (s.phase !== 'approval') return;
      s.planApproved = true;
      s.phase = 'running';
      step.log('plan', USER_ACTOR, 'Approved the plan.', { result: 'approved', stage: 'plan' });
      return;
    case 'planRejected':
      if (s.phase !== 'approval') return;
      s.phase = 'planning';
      for (const task of s.tasks) task.assignment = null;
      addMessage(step, event.note || 'Plan this differently.');
      return;
    case 'userAnswered':
      answerQuestion(step, event.questionId, 'user', event.text);
      return;
    case 'userMessage':
      if (event.text.trim()) addMessage(step, event.text.trim());
      return;
    case 'userRetried': {
      const task = step.task(event.taskId);
      if (!task) return;
      const ended = task.stage === 'done' || task.stage === 'blocked';
      const asleep = neverStarted(task);
      if (!ended && !task.stuck && !asleep) return;
      step.log('decision', USER_ACTOR, ended ? `Reopened ${task.id}.` : `Try ${task.id} again.`, {
        taskId: task.id,
        detail: event.note,
      });
      if (asleep) {
        // It never got to the work, so the task does not lose a session over it.
        step.closeSession(task, false);
        task.sessions = Math.max(0, task.sessions - 1);
        if (event.note.trim()) task.message = event.note.trim();
      } else if (ended) reopenTask(step, task, event.note);
      else retryTask(step, task, event.note);
      return;
    }
    case 'userSkipped': {
      const task = step.task(event.taskId);
      if (!task || task.stage === 'done' || task.stage === 'blocked') return;
      step.log('decision', USER_ACTOR, `Set ${task.id} aside.`, { taskId: task.id });
      blockTask(step, task);
      return;
    }
    case 'optionsChanged':
      s.options = cleanOptions({ ...s.options, ...event.patch });
      return;
    case 'pause':
      step.pause('user', 'You paused the run.');
      return;
    case 'resume':
      resume(step, event.withoutTests === true);
      return;
    case 'stop':
      stop(step);
      return;
    case 'land':
      if (s.phase === 'ready') startLanding(step, USER_ACTOR);
      return;
    default:
      return;
  }
}

function addMessage(step: Step, text: string): void {
  const { messages } = step.s;
  messages.push({
    id: `M${messages.length + 1}`,
    text,
    at: step.now,
    seen: false,
    reply: null,
  });
  step.log('message', USER_ACTOR, firstLine(text), { detail: text });
}

function applySession(step: Step, event: OrchestratorEvent): void {
  if (!('sessionId' in event)) return;
  const task = step.s.tasks.find((item) => item.session?.id === event.sessionId);
  const session = task?.session;
  if (!task || !session) {
    // A session that came up after it was given up on is not left running.
    if (event.type === 'launched') {
      step.emit({
        type: 'closeSession',
        sessionId: event.sessionId,
        tabId: event.tabId,
        keepTab: false,
      });
    }
    return;
  }
  switch (event.type) {
    case 'launching':
      if (session.phase !== 'preparing') return;
      session.phase = 'starting';
      session.startedAt = step.now;
      return;
    case 'launched':
      session.tabId = event.tabId;
      session.exact = event.exact;
      if (event.exact && !session.started) session.quietSince = null;
      if (session.phase === 'preparing' || session.phase === 'starting') session.phase = 'working';
      return;
    case 'launchFailed':
    case 'sessionEnded':
      loseSession(step, task, 'error' in event ? event.error : 'The agent was closed.');
      return;
    case 'agentStatus':
      handleStatus(step, task, event.status);
      return;
    case 'promptSubmitted':
      handlePrompt(step, task);
      return;
    case 'reported':
      handleReport(step, task, event.report);
      return;
    case 'noReport':
      handleNoReport(step, task);
      return;
    case 'contextUsed':
      session.contextTokens = event.contextTokens;
      return;
    case 'decisionLogged':
      step.log('decision', step.actor(session.seatId), event.title, {
        taskId: task.id,
        detail: event.why,
      });
      return;
    default:
      return;
  }
}

const JOB_KINDS: Record<string, readonly TaskJob['kind'][]> = {
  testsRan: ['red', 'green'],
  reviewed: ['review'],
  reviewFailed: ['review'],
  merged: ['merge'],
  conflicted: ['merge'],
  mergeFailed: ['merge'],
};

function applyJob(step: Step, event: OrchestratorEvent): void {
  if (!('jobId' in event)) return;
  if (event.type === 'testsRan' && step.s.jobId === event.jobId) {
    handleRunTests(step, event.outcome, event.detail);
    return;
  }
  const kinds = JOB_KINDS[event.type] ?? [];
  const task = step.s.tasks.find(
    (item) => item.job?.id === event.jobId && kinds.includes(item.job.kind),
  );
  if (!task) return;
  switch (event.type) {
    case 'testsRan':
      handleTaskTests(step, task, event.outcome, event.detail);
      return;
    case 'reviewed':
      handleReview(step, task, event.verdict);
      return;
    case 'reviewFailed':
      handleReviewFailed(step, task, event.error);
      return;
    case 'merged':
      finishTask(step, task, event.commit);
      return;
    case 'conflicted':
      handleConflict(step, task, event.files);
      return;
    case 'mergeFailed':
      task.job = null;
      step.stick(task, 'merge-failed', event.error);
      return;
    default:
      return;
  }
}

export function reduceOrchestration(
  state: OrchestrationState,
  event: OrchestratorEvent,
  now: number,
): OrchestratorTransition {
  const step = new Step(structuredClone(state), now);
  if (isRunOver(state)) {
    applySession(step, event);
    return { state: step.s, effects: step.effects };
  }
  if (event.type === 'appRestarted') restart(step, new Set(event.alive));
  else {
    // Every event belongs to one of these, and the others leave it alone.
    applyRun(step, event);
    applyUser(step, event);
    applySession(step, event);
    applyJob(step, event);
  }
  pump(step);
  return { state: step.s, effects: step.effects };
}

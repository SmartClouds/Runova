import type { AgentStatus } from '../workspace/agentStatus.js';
import { RUNOVA_ACTOR, USER_ACTOR } from './activity.js';
import type { ReviewVerdict } from './decision.js';
import type { TestOutcome } from './events.js';
import { reopenTask } from './headSteps.js';
import {
  conflictMessage,
  REMINDER_MESSAGE,
  reviewMessage,
  testsFailedMessage,
  testsNotRedMessage,
  testsSeenFailingMessage,
} from './messages.js';
import { logResume } from './pump.js';
import type { WorkerReport } from './report.js';
import { areasOverlap } from './rules.js';
import { ORCHESTRATOR_TIMING, type OrchestratorTask, type WorkSession } from './state.js';
import { firstLine, type Step } from './step.js';
import { HEAD_SEAT } from './types.js';

/** What follows from the workers, the test runs, the reviews and the merges. */

/** Times tests may pass with nothing built, or fail after the build, before the head decides. */
const MAX_RED_TRIES = 2;
const MAX_GREEN_TRIES = 3;
/** Sessions that may end by themselves, and reviews that may give no answer. */
const MAX_LOSSES = 2;

export function handleReport(step: Step, task: OrchestratorTask, report: WorkerReport): void {
  const { session } = task;
  if (!session || session.phase === 'idle') return;
  const actor = step.actor(session.seatId);
  const stage = task.stage;
  session.phase = 'idle';
  session.quietSince = null;
  task.handoff = null;
  for (const item of report.decisions) {
    step.log('decision', actor, item.title, { taskId: task.id, detail: item.why });
  }
  const logWork = (fallback: string, result: string) =>
    step.log('work', actor, report.summary || fallback, {
      taskId: task.id,
      detail: report.body,
      stage,
      result,
    });

  switch (report.outcome) {
    case 'question':
      step.ask({
        taskId: task.id,
        from: session.seatId,
        fromName: actor.name,
        to: 'head',
        text: report.question || 'The agent has a question but did not write it down.',
        options: report.options,
        why: '',
      });
      return;
    case 'continue':
      logWork('Handed over to a fresh session.', 'continued');
      task.handoff = report.body || report.summary || null;
      step.closeSession(task);
      return;
    case 'blocked':
      step.stick(task, 'blocked', report.question || report.summary || report.body);
      return;
    case 'tests-ready':
    case 'done':
      if (stage === 'tests') {
        logWork('Wrote the tests.', 'finished');
        step.setStage(task, 'check-red');
        return;
      }
      // "Tests ready" while building is no end to the work, so the agent is told to go on.
      if (report.outcome === 'tests-ready') {
        step.tell(task, testsSeenFailingMessage(null));
        return;
      }
      logWork('Finished building.', 'finished');
      step.setStage(task, 'check-green');
      return;
  }
}

export function loseSession(step: Step, task: OrchestratorTask, why: string): void {
  const { session } = task;
  if (!session) return;
  task.session = null;
  // A session whose turn was over is only needed again if there is more to do.
  if (session.phase === 'idle') return;
  step.log('problem', step.actor(session.seatId), 'The session ended in the middle of its work.', {
    taskId: task.id,
    detail: why,
  });
  task.handoff ??=
    'The session before this one ended in the middle of its work. Its changes are in the folder. Look at them first, then carry on.';
  task.losses += 1;
  if (task.losses >= MAX_LOSSES) step.stick(task, 'session-lost', why);
}

/** Its terminal is open and the CLI in it has yet to take its prompt. */
function isWaitingToStart(session: WorkSession): boolean {
  return session.exact && !session.started;
}

/** The CLI stopped at a question of its own before it began. Only the user can answer that. */
export function neverStarted(task: OrchestratorTask): boolean {
  const { session } = task;
  return session !== null && session.phase === 'needs-you' && isWaitingToStart(session);
}

export function handleStatus(step: Step, task: OrchestratorTask, status: AgentStatus): void {
  const { session } = task;
  if (!session || session.phase === 'idle') return;
  // Work and silence are read from the screen, where a question looks like both.
  if (isWaitingToStart(session) && status !== 'needs-input') return;
  switch (status) {
    case 'working':
      session.phase = 'working';
      session.sawWork = true;
      session.quietSince = null;
      return;
    case 'needs-input':
      if (session.phase === 'needs-you') return;
      session.phase = 'needs-you';
      session.sawWork = true;
      session.quietSince = null;
      step.notify(
        'needs-you',
        `${step.actor(session.seatId).name} needs you`,
        `It is asking for something in its terminal, for ${task.id}.`,
        task.id,
      );
      return;
    case 'done':
    case 'idle':
      // A CLI with hooks says when it is done. One that only went quiet is thinking.
      if (!session.sawWork || (session.exact && status === 'idle')) return;
      session.phase = 'working';
      session.quietSince ??= step.now;
      if (session.exact) {
        step.emit({ type: 'readReport', taskId: task.id, sessionId: session.id });
      }
      return;
    case 'exited':
      // The terminal says so as well, with `sessionEnded`.
      return;
  }
}

/** The user typed into a session that was waiting, which settles whatever it waited for. */
export function handlePrompt(step: Step, task: OrchestratorTask): void {
  const { session } = task;
  if (!session) return;
  if (!session.started) {
    session.started = true;
    if (session.phase !== 'idle') {
      if (session.phase === 'needs-you') session.phase = 'working';
      session.sawWork = true;
      session.quietSince = null;
      return;
    }
  }
  if (session.phase !== 'idle') return;
  if (task.stage !== 'tests' && task.stage !== 'build') return;
  for (const question of step.s.questions) {
    if (question.taskId !== task.id || question.answer) continue;
    question.answer = { by: 'user', text: 'Answered in the terminal.', at: step.now };
    question.seen = true;
    step.log('answer', USER_ACTOR, 'Answered in the terminal.', {
      taskId: task.id,
      questionId: question.id,
    });
  }
  if (task.stuck) step.log('run', USER_ACTOR, `Took over ${task.id}.`, { taskId: task.id });
  task.stuck = null;
  task.message = null;
  session.phase = 'working';
  session.sawWork = true;
  session.quietSince = null;
  session.reminded = false;
  logResume(step, task, session.seatId);
}

export function tickSession(step: Step, task: OrchestratorTask): void {
  const { session } = task;
  if (!session) return;
  if (session.phase === 'starting') {
    if (step.now - session.startedAt < ORCHESTRATOR_TIMING.launchTimeoutMs) return;
    step.emit({ type: 'closeSession', sessionId: session.id, tabId: null, keepTab: false });
    loseSession(step, task, 'It did not start in time.');
    return;
  }
  if (session.phase === 'working' && isWaitingToStart(session)) {
    if (step.now - session.startedAt < ORCHESTRATOR_TIMING.startWatchMs) return;
    session.phase = 'needs-you';
    step.notify(
      'needs-you',
      `${step.actor(session.seatId).name} has not started`,
      `Look at its terminal, for ${task.id}. The CLI may be asking whether to trust this folder.`,
      task.id,
    );
    return;
  }
  if (session.phase !== 'working' || session.quietSince === null) return;
  const wait = session.exact ? ORCHESTRATOR_TIMING.stopGraceMs : ORCHESTRATOR_TIMING.quietMs;
  if (step.now - session.quietSince >= wait) {
    step.emit({ type: 'readReport', taskId: task.id, sessionId: session.id });
  }
}

/** The report was looked for and is not there. */
export function handleNoReport(step: Step, task: OrchestratorTask): void {
  const { session } = task;
  if (session?.phase !== 'working' || session.quietSince === null) return;
  if (isWaitingToStart(session)) return;
  const wait = session.exact ? ORCHESTRATOR_TIMING.stopGraceMs : ORCHESTRATOR_TIMING.staleMs;
  if (step.now - session.quietSince < wait) return;
  if (session.reminded) {
    session.phase = 'idle';
    session.quietSince = null;
    step.stick(task, 'no-report');
    return;
  }
  // Sent from here and not by the pump: the turn it belongs to is still open.
  session.reminded = true;
  session.quietSince = null;
  session.sawWork = false;
  step.emit({
    type: 'sendMessage',
    taskId: task.id,
    sessionId: session.id,
    text: REMINDER_MESSAGE,
  });
}

/** The test runs that belong to the run and not to one task: before the work, and after it. */
export function handleRunTests(step: Step, outcome: TestOutcome, detail: string): void {
  const { s } = step;
  s.jobId = null;
  if (s.baseline === 'running') {
    if (outcome === 'passed') {
      s.baseline = 'passed';
      step.log('test', RUNOVA_ACTOR, 'The tests pass before the work starts.', {
        result: 'passed',
      });
      return;
    }
    // Asked for again once the user resumes.
    s.baseline = 'pending';
    step.log('test', RUNOVA_ACTOR, 'The tests do not pass before the work starts.', {
      result: 'failed',
      detail,
    });
    if (outcome === 'broken') {
      step.pause('tests-broken', `The test command could not run. ${firstLine(detail)}`);
      return;
    }
    step.pause(
      'baseline-failed',
      'The tests already fail before any work, so a failing test would prove nothing. Fix them and resume, or go on without checking tests.',
    );
    return;
  }
  if (s.finalCheck.status !== 'running') return;
  const passed = outcome === 'passed';
  s.finalCheck = { status: passed ? 'passed' : 'failed', detail: passed ? '' : detail };
  step.log(
    'test',
    RUNOVA_ACTOR,
    passed ? 'All tests pass on the merged work.' : 'The tests fail on the merged work.',
    { result: s.finalCheck.status, detail: s.finalCheck.detail },
  );
}

export function handleTaskTests(
  step: Step,
  task: OrchestratorTask,
  outcome: TestOutcome,
  detail: string,
): void {
  const kind = task.job?.kind;
  task.job = null;
  if (outcome === 'broken') {
    step.log('test', RUNOVA_ACTOR, `The test command could not run for ${task.id}.`, {
      taskId: task.id,
      result: 'broken',
      detail,
    });
    step.pause('tests-broken', `The test command could not run. ${firstLine(detail)}`);
    return;
  }
  if (kind === 'red') handleRed(step, task, outcome, detail);
  else handleGreen(step, task, outcome, detail);
}

/** The tests were run with nothing built, so failing is what they should do. */
function handleRed(
  step: Step,
  task: OrchestratorTask,
  outcome: 'passed' | 'failed',
  detail: string,
): void {
  const checked = step.s.options.testCommand !== null;
  if (checked && outcome === 'passed') {
    task.redTries += 1;
    step.log('test', RUNOVA_ACTOR, `The new tests of ${task.id} pass with nothing built.`, {
      taskId: task.id,
      stage: 'tests',
      result: 'passed',
    });
    if (task.redTries >= MAX_RED_TRIES) {
      step.stick(task, 'tests-not-red');
      return;
    }
    step.setStage(task, 'tests');
    step.tell(task, testsNotRedMessage());
    return;
  }
  if (checked) {
    step.log('test', RUNOVA_ACTOR, `Saw the new tests of ${task.id} fail, as they should.`, {
      taskId: task.id,
      stage: 'tests',
      result: 'failed',
      detail,
    });
  }
  step.setStage(task, 'build');
  step.tell(task, testsSeenFailingMessage(checked ? detail : null));
  if (task.assignment?.build !== task.assignment?.tests) step.closeSession(task);
}

function handleGreen(
  step: Step,
  task: OrchestratorTask,
  outcome: 'passed' | 'failed',
  detail: string,
): void {
  if (outcome === 'passed') {
    if (step.s.options.testCommand !== null) {
      step.log('test', RUNOVA_ACTOR, `The tests of ${task.id} pass.`, {
        taskId: task.id,
        stage: 'build',
        result: 'passed',
      });
    }
    step.setStage(task, 'review');
    return;
  }
  task.greenTries += 1;
  step.log('test', RUNOVA_ACTOR, `The tests of ${task.id} fail.`, {
    taskId: task.id,
    stage: 'build',
    result: 'failed',
    detail,
  });
  if (task.greenTries >= MAX_GREEN_TRIES) {
    step.stick(task, 'tests-failing', detail);
    return;
  }
  step.setStage(task, 'build');
  step.tell(task, testsFailedMessage(detail));
}

export function handleReview(step: Step, task: OrchestratorTask, verdict: ReviewVerdict): void {
  const seatId = task.job?.seatId ?? HEAD_SEAT;
  const reviewer = step.actor(seatId);
  task.job = null;
  task.reviewFailures = 0;
  const notes = verdict.notes
    .map((item) => {
      const where = item.file ? `${item.file}${item.line ? `:${item.line}` : ''}: ` : '';
      return `- ${where}${item.note}`;
    })
    .join('\n');
  step.log(
    'review',
    reviewer,
    verdict.summary || (verdict.accepted ? `Accepted ${task.id}.` : `Sent ${task.id} back.`),
    {
      taskId: task.id,
      stage: 'review',
      detail: notes,
      result: verdict.accepted ? 'accept' : 'changes',
    },
  );
  if (verdict.accepted) {
    task.reviewedBy = seatId;
    step.setStage(task, 'merge');
    return;
  }
  task.reviewRounds += 1;
  if (task.reviewRounds >= step.s.options.maxReviewRounds) {
    step.stick(task, 'review-rounds', [verdict.summary, notes].filter(Boolean).join('\n'));
    return;
  }
  task.greenTries = 0;
  step.setStage(task, 'build');
  step.tell(task, reviewMessage(reviewer.name, verdict));
}

export function handleReviewFailed(step: Step, task: OrchestratorTask, error: string): void {
  const reviewer = step.actor(task.job?.seatId ?? HEAD_SEAT);
  task.job = null;
  task.reviewFailures += 1;
  step.log('problem', reviewer, `The review of ${task.id} gave no answer.`, {
    taskId: task.id,
    stage: 'review',
    detail: error,
  });
  if (task.reviewFailures >= MAX_LOSSES) step.stick(task, 'review-failed', error);
}

export function handleConflict(step: Step, task: OrchestratorTask, files: string[]): void {
  task.job = null;
  task.conflict = true;
  step.log('merge', RUNOVA_ACTOR, `${task.id} conflicts with work that was merged before it.`, {
    taskId: task.id,
    stage: 'merge',
    result: 'conflict',
    detail: files.join('\n'),
  });
  step.setStage(task, 'build');
  step.tell(task, conflictMessage(files));
}

/** The task that knows the files best brings the run up to date with the user's branch. */
export function handleLandConflict(step: Step, files: string[]): void {
  const { s } = step;
  const done = s.tasks
    .filter((task) => task.stage === 'done')
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  const task =
    done.find((item) => {
      const areas = item.assignment?.areas ?? [];
      return areas.length > 0 && areasOverlap(areas, files);
    }) ?? done[0];
  s.phase = 'ready';
  step.log('landing', RUNOVA_ACTOR, 'Your branch changed the same lines in the meantime.', {
    taskId: task?.id ?? null,
    result: 'conflict',
    detail: files.join('\n'),
  });
  if (!task) {
    s.landError = `Your branch changed the same lines: ${files.join(', ')}.`;
    return;
  }
  reopenTask(step, task, conflictMessage(files));
  task.conflict = true;
}

export function finishTask(step: Step, task: OrchestratorTask, commit: string | null): void {
  task.job = null;
  task.conflict = false;
  task.finishedAt = step.now;
  step.log(
    'merge',
    RUNOVA_ACTOR,
    step.s.lanes ? `Merged ${task.id} into the run.` : `${task.id} is done.`,
    {
      taskId: task.id,
      stage: 'merge',
      result: 'done',
      detail: commit ? `Commit ${commit}` : '',
    },
  );
  step.closeSession(task);
  step.setStage(task, 'done');
}

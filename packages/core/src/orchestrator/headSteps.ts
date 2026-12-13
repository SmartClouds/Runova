import { USER_ACTOR } from './activity.js';
import type { HeadAction, HeadAssignment, HeadDecision } from './decision.js';
import { answerMessage, correctionMessage, testsSeenFailingMessage } from './messages.js';
import { decisionProblems, memberByRef, parallelLimit } from './rules.js';
import {
  type HeadAgenda,
  isTaskActive,
  type OrchestrationState,
  type OrchestratorTask,
} from './state.js';
import { firstLine, type Step } from './step.js';
import { HEAD_SEAT } from './types.js';

/** What follows from the head's answers, and from the user's, which count the same or more. */

/** The turn's agenda without what was settled while the head was thinking. */
function stillOpen(state: OrchestrationState, agenda: HeadAgenda): HeadAgenda {
  return {
    ...agenda,
    tasks: agenda.tasks.filter((id) =>
      state.tasks.some((task) => task.id === id && task.stage === 'queued' && !task.assignment),
    ),
    questions: agenda.questions.filter((id) =>
      state.questions.some((question) => question.id === id && !question.answer),
    ),
    stuck: agenda.stuck.filter((id) => state.tasks.some((task) => task.id === id && task.stuck)),
  };
}

export function rejectHead(step: Step, problems: string[]): void {
  const { head } = step.s;
  head.rejected += 1;
  head.problems = problems;
  if (head.rejected < 2) return;
  step.pause('head-failed', `The head's answer could not be followed. ${problems.join(' ')}`);
}

export function handleDecision(step: Step, answer: HeadDecision): void {
  const { s } = step;
  const given = s.head.agenda;
  s.head.turnId = null;
  s.head.agenda = null;
  if (!given) return;
  const agenda = stillOpen(s, given);
  // A decision about something that was settled meanwhile is dropped, not held against the head.
  const settled = new Set(given.stuck.filter((id) => !agenda.stuck.includes(id)));
  const decision: HeadDecision = {
    ...answer,
    tasks: answer.tasks.filter((item) => !settled.has(item.id)),
    actions: answer.actions.filter((item) => !settled.has(item.task)),
  };
  const problems = decisionProblems(s, decision, {
    tasks: agenda.tasks,
    questions: agenda.questions,
    stuck: agenda.stuck,
    messages: agenda.messages.length,
  });
  if (problems.length > 0) {
    step.log('problem', step.head, 'The head answered with something that can not be done.', {
      detail: problems.join('\n'),
    });
    rejectHead(step, problems);
    return;
  }
  s.head.rejected = 0;
  s.head.problems = [];
  follow(step, decision, agenda);
}

function follow(step: Step, decision: HeadDecision, agenda: HeadAgenda): void {
  const { s, head } = step;
  if (decision.summary) s.head.summary = decision.summary;
  followParallel(step, decision, agenda.tasks.length > 0);
  for (const item of decision.decisions) {
    step.log('decision', head, item.title, { detail: item.why });
  }

  const acted = new Set(decision.actions.map((item) => item.task));
  for (const item of decision.tasks) {
    assign(step, item);
    const task = step.task(item.id);
    if (task?.stuck && !acted.has(task.id)) retryTask(step, task, '');
  }
  for (const item of decision.answers) {
    answerQuestion(step, item.question, 'head', item.answer, item.why);
  }
  for (const item of decision.escalate) escalate(step, item);
  for (const item of decision.actions) followAction(step, item);
  for (const item of decision.ask) {
    step.ask({
      taskId: step.task(item.task)?.id ?? null,
      from: HEAD_SEAT,
      fromName: s.team.head.name,
      to: 'user',
      text: item.question,
      options: item.options,
      why: '',
    });
  }

  for (const message of s.messages) {
    if (!agenda.messages.includes(message.id)) continue;
    message.seen = true;
    message.reply = decision.reply || null;
  }
  if (agenda.messages.length > 0) {
    step.log('message', head, firstLine(decision.reply), { detail: decision.reply });
  }
  for (const question of s.questions) {
    if (agenda.answered.includes(question.id)) question.seen = true;
  }
}

function followParallel(step: Step, decision: HeadDecision, planning: boolean): void {
  const { s, head } = step;
  const allowed = s.options.headDecidesParallel && s.lanes;
  if (planning) {
    step.log('plan', head, decision.summary || 'Divided the tasks.', { stage: 'plan' });
    s.parallel = {
      max: allowed ? (decision.parallel?.max ?? 1) : 1,
      why: decision.parallel?.why ?? '',
    };
  } else if (allowed && decision.parallel && decision.parallel.max !== s.parallel?.max) {
    s.parallel = { max: decision.parallel.max, why: decision.parallel.why };
  } else {
    return;
  }
  const limit = parallelLimit(s);
  step.log(
    'parallel',
    head,
    limit > 1 ? `Up to ${limit} tasks may run at once.` : 'Tasks run one at a time.',
    { detail: s.parallel.why, stage: planning ? 'plan' : null },
  );
}

function assign(step: Step, item: HeadAssignment): void {
  const { s, head } = step;
  const task = step.task(item.id);
  if (!task) return;
  const ref = (value: string | null) =>
    value?.toLowerCase() === HEAD_SEAT
      ? HEAD_SEAT
      : ((value && memberByRef(s.team, value)?.id) ?? null);
  const name = (id: string | null) =>
    id === HEAD_SEAT
      ? s.team.head.name
      : (s.team.members.find((member) => member.id === id)?.name ?? 'Nobody');
  const testFirst = s.options.testFirst && item.testFirst;
  const tests = testFirst ? ref(item.tests) || null : null;
  const build = ref(item.build);
  const review = ref(item.review);
  if (!build || !review) return;
  task.assignment = { tests, build, review, areas: item.areas, testFirst, why: item.why };
  step.log(
    'assignment',
    head,
    tests
      ? `${task.id}: ${name(tests)} writes the tests, ${name(build)} builds, ${name(review)} reviews.`
      : `${task.id}: ${name(build)} builds without new tests, ${name(review)} reviews.`,
    { taskId: task.id, detail: item.why, stage: 'plan' },
  );

  // Someone else takes over a task that was under way.
  const current = task.session?.seatId.split('#')[0];
  if (!isTaskActive(task) || !current) return;
  if (current === (task.stage === 'tests' ? tests : build)) return;
  task.handoff = [
    `${name(current)} worked on this before you. Their changes are in the folder. Look at them first.`,
    task.handoff,
  ]
    .filter(Boolean)
    .join('\n\n');
  step.closeSession(task);
}

function escalate(step: Step, item: HeadDecision['escalate'][number]): void {
  const question = step.question(item.question);
  if (!question || question.answer || question.to === 'user') return;
  question.to = 'user';
  question.why = item.why;
  if (item.options.length > 0) question.options = item.options;
  step.log('message', step.head, `Passed ${question.id} on to you.`, {
    taskId: question.taskId,
    detail: item.why,
    result: 'escalated',
    questionId: question.id,
  });
  step.tellUserAbout(question);
}

function followAction(step: Step, action: HeadAction): void {
  const task = step.task(action.task);
  if (!task) return;
  const decided = (summary: string) =>
    step.log('decision', step.head, summary, { taskId: task.id, detail: action.note });
  switch (action.type) {
    case 'retry':
      decided(`Try ${task.id} again.`);
      retryTask(step, task, action.note);
      return;
    case 'skip-tests':
      decided(`${task.id} goes on without seeing its tests fail.`);
      task.stuck = null;
      step.setStage(task, 'build');
      step.tell(task, testsSeenFailingMessage(null));
      return;
    case 'accept':
      decided(`Accepted ${task.id} over the review.`);
      task.stuck = null;
      step.setStage(task, 'merge');
      return;
    case 'block':
      decided(`Set ${task.id} aside.`);
      blockTask(step, task);
      return;
    case 'reopen':
      decided(`Reopened ${task.id}.`);
      reopenTask(step, task, action.note);
      return;
  }
}

export function retryTask(step: Step, task: OrchestratorTask, note: string): void {
  const reason = task.stuck?.reason;
  task.stuck = null;
  task.redTries = 0;
  task.greenTries = 0;
  task.reviewFailures = 0;
  task.losses = 0;
  // Merging or asking for the review again needs no work from the agent.
  if (reason === 'review-failed' || (reason === 'merge-failed' && !note.trim())) return;
  if (reason === 'merge-failed') step.setStage(task, 'build');
  task.reviewRounds = 0;
  if (reason === 'too-many-sessions') task.sessions = 0;
  if (task.stage === 'check-red') step.setStage(task, 'tests');
  if (task.stage === 'check-green' || task.stage === 'review') step.setStage(task, 'build');
  step.tell(task, note || 'Try again, and carry on with the task.');
}

export function blockTask(step: Step, task: OrchestratorTask): void {
  step.cancelJob(task);
  step.closeSession(task, true);
  task.stuck = null;
  task.message = null;
  task.finishedAt = step.now;
  step.setStage(task, 'blocked');
  for (const question of step.s.questions) {
    if (question.taskId !== task.id || question.answer) continue;
    question.answer = { by: 'user', text: 'The task was set aside.', at: step.now };
    question.seen = true;
  }
}

export function reopenTask(step: Step, task: OrchestratorTask, note: string): void {
  Object.assign(task, {
    stuck: null,
    job: null,
    conflict: false,
    redTries: 0,
    greenTries: 0,
    reviewRounds: 0,
    reviewFailures: 0,
    sessions: 0,
    losses: 0,
    finishedAt: null,
    message: null,
    handoff: note || null,
  } satisfies Partial<OrchestratorTask>);
  // It goes through the queue like any other, so it still keeps out of the others' files. Its
  // tests exist already, so it starts from the code.
  if (task.assignment) task.assignment = { ...task.assignment, tests: null };
  task.stage = 'queued';
  if (step.s.phase === 'ready' || step.s.phase === 'checking') step.s.phase = 'running';
}

export function answerQuestion(
  step: Step,
  questionId: string,
  by: 'head' | 'user',
  text: string,
  why = '',
): void {
  const { s } = step;
  const question = step.question(questionId);
  const answer = text.trim();
  if (!question || !answer) return;
  // The user's word stands: the head does not answer over it.
  if (question.answer && by === 'head') return;
  const corrects = question.answer !== null;
  question.answer = { by, text: answer, at: step.now };
  step.log(
    corrects ? 'correction' : 'answer',
    by === 'head' ? step.head : USER_ACTOR,
    firstLine(answer),
    {
      taskId: question.taskId,
      detail: why ? `${answer}\n\nWhy: ${why}` : answer,
      questionId,
    },
  );
  if (question.from === HEAD_SEAT) {
    question.seen = false;
    return;
  }
  const task = step.task(question.taskId);
  if (!task || task.stage === 'blocked') return;
  if (task.stage === 'done') {
    s.messages.push({
      id: `M${s.messages.length + 1}`,
      text: `I changed the answer to ${question.id} after ${task.id} was merged. The question: ${question.text} The answer now: ${answer} Reopen the task if that changes its work.`,
      at: step.now,
      seen: false,
      reply: null,
    });
    return;
  }
  if (task.stage !== 'tests' && task.stage !== 'build') {
    // It was already being checked or reviewed, so its agent looks at it again.
    step.cancelJob(task);
    step.setStage(task, 'build');
  }
  step.tell(
    task,
    corrects ? correctionMessage(question.text, answer) : answerMessage(question.text, answer),
  );
}

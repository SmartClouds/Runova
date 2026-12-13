import { describe, expect, it } from 'vitest';
import { type ActivityEntry, taskStory } from './activity.js';
import { type HeadDecision, parseHeadDecision } from './decision.js';
import type { OrchestratorEffect, OrchestratorEvent, RunTaskInput } from './events.js';
import { headAgenda } from './pump.js';
import { parseReport } from './report.js';
import { startBlocker } from './rules.js';
import { createOrchestration, reduceOrchestration, runInbox } from './runner.js';
import {
  ORCHESTRATOR_TIMING,
  type OrchestrationState,
  type OrchestratorOptions,
  type OrchestratorTask,
} from './state.js';
import type { AgentTeam, TeamMember } from './types.js';

const T0 = 1_780_000_000_000;

function member(id: string, duties: TeamMember['duties'], copies = 1): TeamMember {
  return {
    id,
    name: id.charAt(0).toUpperCase() + id.slice(1),
    role: id,
    duties,
    cliId: 'claude-code',
    model: 'sonnet',
    effort: null,
    instructions: '',
    copies,
  };
}

function teamOf(...members: TeamMember[]): AgentTeam {
  return {
    id: 't',
    name: 'Team',
    description: '',
    head: { name: 'Opus', cliId: 'claude-code', model: 'opus', effort: null, instructions: '' },
    members,
  };
}

const PAIR = teamOf(member('builder', ['tests', 'build'], 2), member('reviewer', ['review']));

function tasks(...items: (string | [string, string[]])[]): RunTaskInput[] {
  return items.map((item) => {
    const [id, depends] = typeof item === 'string' ? [item, []] : item;
    return { id, title: `Title ${id}`, file: `${id}.md`, depends };
  });
}

/** Drives a run by hand: every test says what each agent, test run and review answered. */
class Run {
  state: OrchestrationState;
  now = T0;
  effects: OrchestratorEffect[] = [];
  entries: ActivityEntry[] = [];

  constructor(
    options: {
      team?: AgentTeam;
      tasks?: RunTaskInput[];
      options?: Partial<OrchestratorOptions>;
      lanes?: boolean;
      goal?: string;
    } = {},
  ) {
    this.state = createOrchestration({
      id: 'r1',
      projectId: 'p1',
      title: 'The run',
      goal: options.goal ?? null,
      docsFolder: 'docs',
      team: options.team ?? PAIR,
      options: { approvePlan: false, testCommand: 'npm test', ...options.options },
      lanes: options.lanes ?? true,
      tasks: options.goal ? [] : (options.tasks ?? tasks('T001')),
      now: T0,
    });
  }

  send(event: OrchestratorEvent): OrchestratorEffect[] {
    const before = JSON.stringify(this.state);
    const result = reduceOrchestration(this.state, event, this.now);
    expect(JSON.stringify(this.state), 'the reducer changed the state it was given').toBe(before);
    this.state = result.state;
    this.effects = result.effects;
    for (const effect of result.effects) {
      if (effect.type === 'log') this.entries.push(effect.entry);
    }
    return result.effects;
  }

  later(ms: number): this {
    this.now += ms;
    return this;
  }

  task(id = 'T001'): OrchestratorTask {
    const task = this.state.tasks.find((item) => item.id === id);
    if (!task) throw new Error(`no ${id}`);
    return task;
  }

  stages(): Record<string, string> {
    return Object.fromEntries(this.state.tasks.map((task) => [task.id, task.stage]));
  }

  of<T extends OrchestratorEffect['type']>(type: T) {
    return this.effects.filter(
      (effect): effect is Extract<OrchestratorEffect, { type: T }> => effect.type === type,
    );
  }

  start(): this {
    this.send({ type: 'start' });
    return this;
  }

  head(answer: Record<string, unknown>): this {
    const parsed = parseHeadDecision(JSON.stringify(answer));
    if (!parsed.ok) throw new Error(parsed.error);
    this.headAnswers(parsed.decision);
    return this;
  }

  headAnswers(decision: HeadDecision): void {
    const { turnId } = this.state.head;
    if (!turnId) throw new Error('the head is not thinking');
    this.send({ type: 'headAnswered', turnId, decision });
  }

  /** The head gives every task to the pair, each with a folder of its own. */
  plan(patch: Record<string, unknown> = {}, perTask: Record<string, object> = {}): this {
    return this.head({
      summary: 'Split between the builders.',
      parallel: { max: 2, why: 'They touch different folders.' },
      tasks: this.state.tasks.map((task) => ({
        id: task.id,
        tests: 'builder',
        build: 'builder',
        review: 'reviewer',
        areas: [`src/${task.id}`],
        why: 'Fits.',
        ...perTask[task.id],
      })),
      ...patch,
    });
  }

  baseline(outcome: 'passed' | 'failed' | 'broken' = 'passed', detail = ''): this {
    this.send({ type: 'testsRan', jobId: this.state.jobId ?? '', outcome, detail });
    return this;
  }

  /** The terminal is there. The CLI in it has not taken its prompt yet. */
  open(id = 'T001', exact = true): string {
    const { session } = this.task(id);
    if (!session) throw new Error(`${id} has no session`);
    this.send({ type: 'launching', sessionId: session.id });
    this.send({ type: 'launched', sessionId: session.id, tabId: `tab-${session.id}`, exact });
    return session.id;
  }

  launch(id = 'T001', exact = true): this {
    const { session } = this.task(id);
    if (!session) throw new Error(`${id} has no session`);
    this.open(id, exact);
    if (exact) this.send({ type: 'promptSubmitted', sessionId: session.id });
    this.send({ type: 'agentStatus', sessionId: session.id, status: 'working' });
    return this;
  }

  report(id: string, outcome: string, body = '', summary = 'Did it.'): this {
    const report = parseReport(`---\noutcome: ${outcome}\nsummary: ${summary}\n---\n${body}`);
    const { session } = this.task(id);
    if (!report || !session) throw new Error('nothing to report');
    // Every message Runova types starts a turn, and the CLI says so.
    this.send({ type: 'agentStatus', sessionId: session.id, status: 'working' });
    this.send({ type: 'agentStatus', sessionId: session.id, status: 'done' });
    expect(this.of('readReport')).toHaveLength(1);
    this.send({ type: 'reported', sessionId: session.id, report });
    return this;
  }

  tests(id: string, outcome: 'passed' | 'failed' | 'broken', detail = 'output'): this {
    this.send({ type: 'testsRan', jobId: this.task(id).job?.id ?? '', outcome, detail });
    return this;
  }

  review(id: string, accepted: boolean, notes: string[] = []): this {
    this.send({
      type: 'reviewed',
      jobId: this.task(id).job?.id ?? '',
      verdict: {
        accepted,
        summary: accepted ? 'Good.' : 'Not yet.',
        notes: notes.map((note) => ({ file: 'a.ts', line: 3, note })),
      },
    });
    return this;
  }

  merge(id: string): this {
    this.send({ type: 'merged', jobId: this.task(id).job?.id ?? '', commit: 'abc123' });
    return this;
  }

  /** From a live tests session to a build waiting for its review. */
  built(id: string): this {
    return this.launch(id)
      .report(id, 'tests-ready')
      .tests(id, 'failed')
      .report(id, 'done')
      .tests(id, 'passed');
  }
}

describe('a task from start to landing', () => {
  it('goes tests, red, build, green, review, merge, and the run ends ready to land', () => {
    const run = new Run().start();
    expect(run.of('runHead')[0].agenda.tasks).toEqual(['T001']);
    expect(run.of('runTests')).toMatchObject([{ kind: 'baseline', taskId: null }]);

    run.plan();
    expect(run.stages()).toEqual({ T001: 'queued' });
    run.baseline();
    expect(run.task().stage).toBe('tests');
    expect(run.of('startSession')).toHaveLength(1);
    expect(run.of('setTaskStatus')).toMatchObject([{ status: 'in-progress' }]);

    run.launch().report('T001', 'tests-ready');
    expect(run.of('runTests')).toMatchObject([{ kind: 'red', taskId: 'T001' }]);
    run.tests('T001', 'failed', '1 failed');
    expect(run.task().stage).toBe('build');
    expect(run.of('sendMessage')[0].text).toContain('saw them fail');
    expect(run.of('startSession')).toHaveLength(0);

    run.report('T001', 'done');
    expect(run.of('runTests')).toMatchObject([{ kind: 'green' }]);
    run.tests('T001', 'passed');
    expect(run.of('runReview')).toMatchObject([{ seatId: 'reviewer#1' }]);
    run.review('T001', true);
    expect(run.of('merge')).toHaveLength(1);
    run.merge('T001');
    expect(run.of('setTaskStatus')).toMatchObject([{ status: 'done' }]);
    expect(run.of('closeSession')).toMatchObject([{ keepTab: false }]);
    expect(run.of('runTests')).toMatchObject([{ kind: 'final', taskId: null }]);

    run.baseline('passed');
    expect(run.state.phase).toBe('ready');
    expect(runInbox(run.state).map((item) => item.kind)).toEqual(['ready']);
    run.send({ type: 'land' });
    expect(run.of('land')).toHaveLength(1);
    run.send({ type: 'landed', commit: 'def', branch: 'main' });
    expect(run.state).toMatchObject({ phase: 'complete', landing: { branch: 'main' } });

    const story = taskStory(run.entries, 'T001');
    expect(story.plannedBy?.name).toBe('Opus');
    expect(story.testsBy.map((by) => by.name)).toEqual(['Builder 1']);
    expect(story.builtBy.map((by) => by.name)).toEqual(['Builder 1']);
    expect(story.reviews).toMatchObject([{ by: { name: 'Reviewer' }, result: 'accept' }]);
    expect(story.mergedAt).toBe(T0);
    expect(new Set(run.entries.map((entry) => entry.id)).size).toBe(run.entries.length);
  });

  it('waits for the user to approve the plan, and plans again with their note', () => {
    const run = new Run({ options: { approvePlan: true } }).start().baseline().plan();
    expect(run.state.phase).toBe('approval');
    expect(run.of('notify')).toMatchObject([{ kind: 'plan' }]);
    expect(run.task().session).toBeNull();

    run.send({ type: 'planRejected', note: 'Use one builder.' });
    expect(run.of('runHead')[0].agenda).toMatchObject({ tasks: ['T001'], messages: ['M1'] });
    run.plan({ reply: 'Done.' });
    expect(run.state.messages[0].reply).toBe('Done.');
    run.send({ type: 'planApproved' });
    expect(run.task().stage).toBe('tests');
  });

  it('builds without new tests when the head gives a reason, and refuses without one', () => {
    const run = new Run().start().baseline();
    run.plan({}, { T001: { tests: null, testFirst: false, why: '' } });
    expect(run.state.head.problems[0]).toContain('without saying why');
    run.plan({}, { T001: { tests: null, testFirst: false, why: 'Only docs.' } });
    expect(run.task().stage).toBe('build');
    expect(run.entries.some((e) => e.kind === 'assignment' && e.detail === 'Only docs.')).toBe(
      true,
    );
  });

  it('hands the tests to one agent and the code to another', () => {
    const team = teamOf(member('tester', ['tests']), member('builder', ['build']));
    const run = new Run({ team }).start().baseline();
    run.plan({}, { T001: { tests: 'tester', review: 'head' } });
    expect(run.task().session?.seatId).toBe('tester#1');
    run.launch().report('T001', 'tests-ready').tests('T001', 'failed');
    expect(run.of('closeSession')).toHaveLength(1);
    expect(run.of('startSession')).toHaveLength(1);
    expect(run.task().session?.seatId).toBe('builder#1');
    expect(run.task().handoff).toContain('saw them fail');
    run.launch().report('T001', 'done').tests('T001', 'passed');
    expect(run.of('runReview')).toMatchObject([{ seatId: 'head' }]);
  });
});

describe('working in parallel', () => {
  const three = () => tasks('T001', 'T002', ['T003', ['T001']]);

  it('runs two tasks at once when the head allows it, and holds the one that depends', () => {
    const run = new Run({ tasks: three() }).start().baseline().plan();
    expect(run.stages()).toEqual({ T001: 'tests', T002: 'tests', T003: 'queued' });
    expect(run.task('T001').session?.seatId).not.toBe(run.task('T002').session?.seatId);
    expect(run.entries.some((e) => e.summary === 'T002 runs beside T001.')).toBe(true);
    expect(startBlocker(run.state, run.task('T003'))).toBe('Waits for T001.');

    run.built('T001').review('T001', true).merge('T001');
    expect(run.task('T003').stage).toBe('tests');
  });

  it('runs one at a time when the user switched it off, without worktrees, or by the head', () => {
    const cases = [
      new Run({ tasks: three(), options: { headDecidesParallel: false } })
        .start()
        .baseline()
        .plan(),
      new Run({ tasks: three(), lanes: false }).start().baseline().plan(),
      new Run({ tasks: three() })
        .start()
        .baseline()
        .plan({ parallel: { max: 1, why: 'Risky.' } }),
      new Run({ tasks: three(), options: { maxParallel: 1 } }).start().baseline().plan(),
    ];
    for (const run of cases) {
      expect(run.stages()).toEqual({ T001: 'tests', T002: 'queued', T003: 'queued' });
    }
  });

  it('keeps tasks that touch the same files apart', () => {
    const run = new Run({ tasks: tasks('T001', 'T002') }).start().baseline();
    run.plan({}, { T002: { areas: ['src/T001/deep/file.ts'] } });
    expect(run.task('T002').stage).toBe('queued');
    expect(startBlocker(run.state, run.task('T002'))).toBe('Touches the same files as T001.');
  });

  it('waits for a free agent without holding a place', () => {
    const team = teamOf(member('builder', ['tests', 'build']));
    const run = new Run({ team, tasks: tasks('T001', 'T002') }).start().baseline();
    run.plan({}, { T001: { review: 'head' }, T002: { review: 'head' } });
    expect(run.stages()).toEqual({ T001: 'tests', T002: 'queued' });
    run.built('T001').review('T001', true).merge('T001');
    expect(run.task('T002').stage).toBe('tests');
  });

  it('merges one task at a time', () => {
    const run = new Run({ tasks: tasks('T001', 'T002') }).start().baseline().plan();
    run.built('T001').built('T002');
    // One reviewer: the second review waits for the first.
    expect(run.task('T002').job).toBeNull();
    run.review('T001', true);
    run.review('T002', true);
    expect(run.task('T001').job?.kind).toBe('merge');
    expect(run.task('T002')).toMatchObject({ stage: 'merge', job: null });
    run.merge('T001');
    expect(run.of('merge')).toMatchObject([{ taskId: 'T002' }]);
  });

  it('lets another task start while one waits for the user', () => {
    const run = new Run({ tasks: tasks('T001', 'T002') }).start().baseline();
    run.plan({ parallel: { max: 1, why: '' } });
    expect(run.task('T002').stage).toBe('queued');
    run.launch().report('T001', 'question', '## Question\nWhich one?');
    run.head({ summary: 'Ask.', escalate: [{ question: 'Q1', why: 'Taste.' }] });
    expect(run.task('T002').stage).toBe('tests');
  });
});

describe('review', () => {
  it('is never done by an agent that wrote the task', () => {
    const team = teamOf(member('sonnet', ['tests', 'build', 'review'], 2));
    const run = new Run({ team }).start().baseline();
    const own = { tests: 'sonnet', build: 'sonnet', review: 'sonnet' };
    run.plan({}, { T001: own }).built('T001');
    expect(run.task().builtBy).toEqual(['sonnet#1']);
    expect(run.of('runReview')).toMatchObject([{ seatId: 'sonnet#2' }]);

    const single = new Run({ team: teamOf(member('sonnet', ['tests', 'build', 'review'])) })
      .start()
      .baseline()
      .plan({}, { T001: own });
    expect(single.state.head.problems[0]).toContain('who also writes it');
  });

  it('does not leave two builders waiting for each other', () => {
    const team = teamOf(member('sonnet', ['tests', 'build', 'review'], 2));
    const own = { tests: 'sonnet', build: 'sonnet', review: 'sonnet' };
    const run = new Run({ team, tasks: tasks('T001', 'T002') }).start().baseline();
    run.plan({}, { T001: own, T002: own }).built('T001').built('T002');
    expect(run.task('T001').job?.seatId).toBe('sonnet#2');
    expect(run.task('T002').job?.seatId).toBe('sonnet#1');
  });

  it('goes back with the notes, then to the head once the rounds are used up', () => {
    const run = new Run({ options: { maxReviewRounds: 2 } }).start().baseline().plan();
    run.built('T001').review('T001', false, ['Off by one']);
    expect(run.task().stage).toBe('build');
    expect(run.of('sendMessage')[0].text).toContain('- a.ts:3: Off by one');
    run.report('T001', 'done').tests('T001', 'passed').review('T001', false, ['Still wrong']);
    expect(run.task().stuck?.reason).toBe('review-rounds');
    expect(run.of('runHead')[0].agenda.stuck).toEqual(['T001']);
    run.head({
      actions: [{ type: 'accept', task: 'T001', note: 'The point is a matter of taste.' }],
    });
    expect(run.task().stage).toBe('merge');
  });

  it('asks again once when the review gives no answer, then asks the head', () => {
    const run = new Run().start().baseline().plan().built('T001');
    run.send({ type: 'reviewFailed', jobId: run.task().job?.id ?? '', error: 'No JSON.' });
    expect(run.of('runReview')).toHaveLength(1);
    run.send({ type: 'reviewFailed', jobId: run.task().job?.id ?? '', error: 'No JSON.' });
    expect(run.task().stuck?.reason).toBe('review-failed');
  });
});

describe('tests', () => {
  it('sends tests that pass with nothing built back, then asks the head', () => {
    const run = new Run().start().baseline().plan().launch();
    run.report('T001', 'tests-ready').tests('T001', 'passed');
    expect(run.task().stage).toBe('tests');
    expect(run.of('sendMessage')[0].text).toContain('can not fail proves nothing');
    run.report('T001', 'tests-ready').tests('T001', 'passed');
    expect(run.task().stuck?.reason).toBe('tests-not-red');
    run.head({ actions: [{ type: 'skip-tests', task: 'T001', note: 'It only renames.' }] });
    expect(run.task()).toMatchObject({ stage: 'build', stuck: null });
    expect(run.of('sendMessage')).toHaveLength(1);
  });

  it('gives a failing build three tries', () => {
    const run = new Run().start().baseline().plan().launch();
    run.report('T001', 'tests-ready').tests('T001', 'failed');
    run.report('T001', 'done').tests('T001', 'failed', 'boom');
    expect(run.of('sendMessage')[0].text).toContain('boom');
    run.report('T001', 'done').tests('T001', 'failed');
    run.report('T001', 'done').tests('T001', 'failed', 'still');
    expect(run.task().stuck).toEqual({ reason: 'tests-failing', detail: 'still' });
    run.head({ actions: [{ type: 'retry', task: 'T001', note: 'Look at the parser.' }] });
    expect(run.of('sendMessage')[0].text).toBe('Look at the parser.');
  });

  it('pauses when the tests fail before any work, and can go on without them', () => {
    const run = new Run().start().plan().baseline('failed', 'red already');
    expect(run.state.paused?.reason).toBe('baseline-failed');
    expect(run.task().session).toBeNull();
    run.send({ type: 'resume' });
    expect(run.of('runTests')).toMatchObject([{ kind: 'baseline' }]);
    run.baseline('broken', 'npm: not found');
    expect(run.state.paused?.detail).toContain('npm: not found');
    run.send({ type: 'resume', withoutTests: true });
    expect(run.task().stage).toBe('tests');
    // The job still commits the work, and nothing claims the tests were seen failing.
    run.launch().report('T001', 'tests-ready').tests('T001', 'passed');
    expect(run.task().stage).toBe('build');
    expect(run.entries.some((e) => e.summary.startsWith('Saw the new tests'))).toBe(false);
  });
});

describe('questions', () => {
  it('go to the head, and the answer goes back to the agent', () => {
    const run = new Run().start().baseline().plan().launch();
    run.report('T001', 'question', '## Question\nWhich port?\n\nOptions:\n- 80\n- 8080');
    expect(run.state.questions).toMatchObject([{ id: 'Q1', to: 'head', options: ['80', '8080'] }]);
    expect(run.of('runHead')[0].agenda.questions).toEqual(['Q1']);
    expect(run.of('sendMessage')).toHaveLength(0);
    run.head({ answers: [{ question: 'Q1', answer: '8080', why: 'It needs no rights.' }] });
    expect(run.of('sendMessage')[0].text).toContain('The answer: 8080');
    expect(taskStory(run.entries, 'T001').questions).toMatchObject([
      { by: { name: 'Builder 1' }, answers: [{ by: { name: 'Opus' } }] },
    ]);
  });

  it('reach the user when the head passes them on, and the user can correct an answer', () => {
    const run = new Run().start().baseline().plan().launch();
    run.report('T001', 'question', '## Question\nWhich color?');
    run.head({ escalate: [{ question: 'Q1', why: 'Taste.', options: ['Red'] }] });
    expect(run.of('notify')).toMatchObject([{ kind: 'question' }]);
    expect(runInbox(run.state)).toMatchObject([{ kind: 'question', id: 'Q1' }]);
    expect(headAgenda(run.state).questions).toEqual([]);

    run.send({ type: 'userAnswered', questionId: 'Q1', text: 'Red' });
    expect(run.of('sendMessage')[0].text).toContain('Red');
    run.report('T001', 'tests-ready');
    run.send({ type: 'userAnswered', questionId: 'Q1', text: 'Blue' });
    // It was being checked, so that check is dropped and the agent changes its work.
    expect(run.of('cancelJob')).toHaveLength(1);
    expect(run.of('sendMessage')[0].text).toContain('The answer is now: Blue');
    expect(run.entries.slice(-2).map((entry) => [entry.kind, entry.result])).toEqual([
      ['correction', null],
      ['work', 'started'],
    ]);
  });

  it('keeps the word of the user when both answer', () => {
    const run = new Run().start().baseline().plan().launch();
    run.report('T001', 'question', '## Question\nWhich?');
    run.send({ type: 'userAnswered', questionId: 'Q1', text: 'Mine' });
    run.head({ answers: [{ question: 'Q1', answer: 'Theirs' }] });
    expect(run.state.questions[0].answer).toMatchObject({ by: 'user', text: 'Mine' });
    expect(run.state.head.problems).toEqual([]);
  });

  it('tells the head when an answer changes after the task was merged', () => {
    const run = new Run({ tasks: tasks('T001', 'T002') }).start().baseline().plan().launch();
    run.report('T001', 'question', '## Question\nWhich?');
    run.head({ answers: [{ question: 'Q1', answer: 'A' }] });
    run.report('T001', 'tests-ready').tests('T001', 'failed');
    run.report('T001', 'done').tests('T001', 'passed').review('T001', true).merge('T001');
    run.send({ type: 'userAnswered', questionId: 'Q1', text: 'B' });
    expect(run.of('runHead')[0].agenda.messages).toEqual(['M1']);
    run.head({
      reply: 'Reopening it.',
      actions: [{ type: 'reopen', task: 'T001', note: 'The answer is B.' }],
    });
    expect(run.task()).toMatchObject({ stage: 'build', handoff: 'The answer is B.' });
  });

  it('counts a question as answered when the user types into the terminal', () => {
    const run = new Run().start().baseline().plan().launch();
    run.report('T001', 'question', '## Question\nWhich?');
    run.send({ type: 'promptSubmitted', sessionId: run.task().session?.id ?? '' });
    expect(run.state.questions[0].answer?.by).toBe('user');
    expect(run.task().session?.phase).toBe('working');
  });

  it('holds the plan while the head asks the user about it', () => {
    const run = new Run().start().baseline();
    run.head({ ask: [{ question: 'Web or desktop?', options: ['Web', 'Desktop'] }] });
    expect(run.state.phase).toBe('planning');
    expect(run.of('runHead')).toHaveLength(0);
    run.send({ type: 'userAnswered', questionId: 'Q1', text: 'Web' });
    expect(run.of('runHead')[0].agenda).toMatchObject({ tasks: ['T001'], answered: ['Q1'] });
  });
});

describe('the head', () => {
  it('gets an answer that breaks a rule back once, then the run pauses', () => {
    const run = new Run().start().baseline();
    run.plan({}, { T001: { build: 'nobody' } });
    expect(run.state.head.problems[0]).toContain('nobody');
    expect(run.of('runHead')).toHaveLength(1);
    run.plan({}, { T001: { build: 'reviewer' } });
    expect(run.state.paused?.reason).toBe('head-failed');
    expect(run.task().assignment).toBeNull();
    run.send({ type: 'resume' });
    expect(run.of('runHead')).toHaveLength(1);
    run.plan();
    expect(run.task().stage).toBe('tests');
  });

  it('has to name the files before anything runs side by side', () => {
    const run = new Run({ tasks: tasks('T001', 'T002') }).start().baseline();
    run.plan({}, { T002: { areas: [] } });
    expect(run.state.head.problems[0]).toContain('Add areas to T002');
  });

  it('has to deal with everything it was asked', () => {
    const run = new Run().start().baseline();
    run.head({ summary: 'Looks nice.' });
    expect(run.state.head.problems).toEqual(['These tasks are not given to anyone: T001.']);
    run.plan().launch().report('T001', 'blocked', '', 'No database here.');
    run.send({ type: 'userMessage', text: 'How is it going?' });
    run.head({ summary: 'Hm.' });
    expect(run.state.head.problems).toEqual([
      'Decide what happens with T001: an action, or ask the user.',
    ]);
    run.head({ actions: [{ type: 'retry', task: 'T001', note: 'Use SQLite.' }], reply: 'Fine.' });
    expect(run.task().stuck).toBeNull();
    expect(run.state.messages[0].reply).toBe('Fine.');
  });

  it('can give a stuck task to someone else', () => {
    const team = teamOf(
      member('builder', ['tests', 'build']),
      member('expert', ['tests', 'build']),
      member('reviewer', ['review']),
    );
    const run = new Run({ team }).start().baseline().plan().launch();
    run.report('T001', 'blocked', '', 'Too hard.');
    run.plan({}, { T001: { tests: 'expert', build: 'expert' } });
    expect(run.of('closeSession')).toHaveLength(1);
    expect(run.task()).toMatchObject({ stuck: null, session: { seatId: 'expert#1' } });
    expect(run.task().handoff).toContain('Builder worked on this before you');
  });

  it('finishes with what it can when a task is set aside', () => {
    const run = new Run({ tasks: tasks('T001', ['T002', ['T001']]) }).start().baseline().plan();
    run.launch().report('T001', 'blocked', '', 'No access.');
    run.head({ actions: [{ type: 'block', task: 'T001', note: 'Needs a key.' }] });
    expect(run.stages()).toEqual({ T001: 'blocked', T002: 'queued' });
    expect(run.state.phase).toBe('complete');
  });
});

describe('sessions', () => {
  it('carry on in a fresh one when the context runs out', () => {
    const run = new Run().start().baseline().plan().launch();
    const first = run.task().session?.id;
    run.report('T001', 'continue', '## Next step\nWrite the second test.');
    expect(run.of('closeSession')).toMatchObject([{ sessionId: first }]);
    expect(run.task().session).toMatchObject({ no: 2, phase: 'preparing', seatId: 'builder#1' });
    expect(run.task().handoff).toContain('Write the second test.');
  });

  it('stop at the limit of sessions', () => {
    const run = new Run({ options: { maxSessionsPerTask: 1 } }).start().baseline().plan().launch();
    run.report('T001', 'continue', 'more');
    expect(run.task().stuck?.reason).toBe('too-many-sessions');
  });

  it('are reminded once when they stop without a report', () => {
    const run = new Run().start().baseline().plan().launch();
    const sessionId = run.task().session?.id ?? '';
    run.send({ type: 'agentStatus', sessionId, status: 'done' });
    run.send({ type: 'noReport', sessionId });
    expect(run.of('sendMessage')).toHaveLength(0);
    run.later(ORCHESTRATOR_TIMING.stopGraceMs).send({ type: 'tick' });
    expect(run.of('readReport')).toHaveLength(1);
    run.send({ type: 'noReport', sessionId });
    expect(run.of('sendMessage')[0].text).toContain('without a report');
    run.send({ type: 'agentStatus', sessionId, status: 'working' });
    run.send({ type: 'agentStatus', sessionId, status: 'done' });
    run.later(ORCHESTRATOR_TIMING.stopGraceMs).send({ type: 'noReport', sessionId });
    expect(run.task().stuck?.reason).toBe('no-report');
  });

  it('of a CLI without hooks are read only after a long quiet', () => {
    const run = new Run().start().baseline().plan().launch('T001', false);
    const sessionId = run.task().session?.id ?? '';
    run.send({ type: 'agentStatus', sessionId, status: 'done' });
    expect(run.of('readReport')).toHaveLength(0);
    run.later(ORCHESTRATOR_TIMING.quietMs).send({ type: 'tick' });
    expect(run.of('readReport')).toHaveLength(1);
    run.send({ type: 'noReport', sessionId });
    expect(run.of('sendMessage')).toHaveLength(0);
    run.send({ type: 'agentStatus', sessionId, status: 'working' });
    expect(run.task().session?.quietSince).toBeNull();
  });

  it('that end are started again, once', () => {
    const run = new Run().start().baseline().plan().launch();
    run.send({ type: 'sessionEnded', sessionId: run.task().session?.id ?? '' });
    expect(run.of('startSession')).toHaveLength(1);
    run.send({
      type: 'launchFailed',
      sessionId: run.task().session?.id ?? '',
      error: 'No such CLI.',
    });
    expect(run.task().stuck).toEqual({ reason: 'session-lost', detail: 'No such CLI.' });
  });

  it('that come up after being given up on are closed', () => {
    const run = new Run().start().baseline().plan();
    const late = run.task().session?.id ?? '';
    // Making the folder ready has no limit here. Starting the CLI has.
    run.later(ORCHESTRATOR_TIMING.launchTimeoutMs * 10).send({ type: 'tick' });
    expect(run.task().session?.id).toBe(late);
    run.send({ type: 'launching', sessionId: late });
    run.later(ORCHESTRATOR_TIMING.launchTimeoutMs).send({ type: 'tick' });
    expect(run.task().session?.id).not.toBe(late);
    run.send({ type: 'launched', sessionId: late, tabId: 'tab-late', exact: true });
    expect(run.of('closeSession')).toMatchObject([{ tabId: 'tab-late' }]);
  });

  it('tell the user when the CLI itself asks for something', () => {
    const run = new Run().start().baseline().plan().launch();
    const sessionId = run.task().session?.id ?? '';
    run.send({ type: 'agentStatus', sessionId, status: 'needs-input' });
    run.send({ type: 'agentStatus', sessionId, status: 'needs-input' });
    expect(run.of('notify')).toHaveLength(0);
    expect(runInbox(run.state)).toMatchObject([{ kind: 'session', taskId: 'T001' }]);
    run.send({ type: 'agentStatus', sessionId, status: 'working' });
    expect(runInbox(run.state)).toEqual([]);
  });

  it('that only go quiet to think are left alone, however long that takes', () => {
    const run = new Run().start().baseline().plan().launch();
    const sessionId = run.task().session?.id ?? '';
    // The screen did not change for a while. A CLI with hooks says it when it is done.
    run.send({ type: 'agentStatus', sessionId, status: 'idle' });
    expect(run.of('readReport')).toEqual([]);
    run.later(ORCHESTRATOR_TIMING.staleMs).send({ type: 'tick' });
    expect(run.effects).toEqual([]);
    run.send({ type: 'noReport', sessionId });
    expect(run.of('sendMessage')).toEqual([]);
    // Without hooks a quiet screen is all there is to go by.
    const plain = new Run().start().baseline().plan().launch('T001', false);
    plain.send({ type: 'agentStatus', sessionId: plain.task().session?.id ?? '', status: 'idle' });
    plain.later(ORCHESTRATOR_TIMING.quietMs).send({ type: 'tick' });
    expect(plain.of('readReport')).toHaveLength(1);
  });

  it('that stop at a question of the CLI before they start are never typed at', () => {
    const run = new Run().start().baseline().plan();
    const sessionId = run.open();
    // The question fills the screen and then nothing moves, which looks like work that ended.
    run.send({ type: 'agentStatus', sessionId, status: 'working' });
    run.send({ type: 'agentStatus', sessionId, status: 'idle' });
    expect(run.of('readReport')).toEqual([]);
    const all: OrchestratorEffect[] = [];
    for (let i = 0; i < 4; i += 1) {
      run.later(ORCHESTRATOR_TIMING.startWatchMs / 2);
      all.push(...run.send({ type: 'tick' }), ...run.send({ type: 'noReport', sessionId }));
    }
    expect(all.filter((effect) => effect.type === 'sendMessage')).toEqual([]);
    expect(all.filter((effect) => effect.type === 'notify')).toMatchObject([
      { body: expect.stringContaining('trust this folder') },
    ]);
    expect(runInbox(run.state)).toMatchObject([
      { kind: 'session', taskId: 'T001', text: expect.stringContaining('has not started') },
    ]);

    // Moving the choice up and down redraws the question. That is no start either.
    run.send({ type: 'agentStatus', sessionId, status: 'working' });
    expect(runInbox(run.state)).toHaveLength(1);
    run.send({ type: 'promptSubmitted', sessionId });
    expect(runInbox(run.state)).toEqual([]);
    expect(run.task().session).toMatchObject({ phase: 'working', started: true });
    run.report('T001', 'tests-ready');
    expect(run.task().stage).toBe('check-red');
  });

  it('that never started can be started again, and that is not held against the task', () => {
    const run = new Run().start().baseline().plan();
    const sessionId = run.open();
    run.send({ type: 'userRetried', taskId: 'T001', note: '' });
    expect(run.task().session?.id, 'it is still coming up').toBe(sessionId);
    run.later(ORCHESTRATOR_TIMING.startWatchMs).send({ type: 'tick' });
    run.send({ type: 'userRetried', taskId: 'T001', note: '' });
    expect(run.of('closeSession')).toMatchObject([{ sessionId, keepTab: false }]);
    expect(run.of('startSession')).toHaveLength(1);
    expect(run.task()).toMatchObject({ sessions: 1, losses: 0, stuck: null, stage: 'tests' });
    expect(run.task().session?.id).not.toBe(sessionId);
  });
});

describe('merging', () => {
  it('sends a conflict back to the agent, then checks and reviews it again', () => {
    const run = new Run().start().baseline().plan().built('T001').review('T001', true);
    run.send({ type: 'conflicted', jobId: run.task().job?.id ?? '', files: ['src/a.ts'] });
    expect(run.task()).toMatchObject({ stage: 'build', conflict: true });
    expect(run.of('sendMessage')[0].text).toContain('- src/a.ts');
    run.report('T001', 'done').tests('T001', 'passed').review('T001', true).merge('T001');
    expect(run.task()).toMatchObject({ stage: 'done', conflict: false });
  });

  it('asks the head when a merge fails, and a retry merges again', () => {
    const run = new Run().start().baseline().plan().built('T001').review('T001', true);
    run.send({ type: 'mergeFailed', jobId: run.task().job?.id ?? '', error: 'Locked.' });
    expect(run.task().stuck?.reason).toBe('merge-failed');
    run.head({ actions: [{ type: 'retry', task: 'T001' }] });
    expect(run.of('merge')).toHaveLength(1);
  });

  it('sends a failed merge back to the agent when the head says what to change', () => {
    const run = new Run().start().baseline().plan().built('T001').review('T001', true);
    run.send({ type: 'mergeFailed', jobId: run.task().job?.id ?? '', error: 'In the way.' });
    run.head({ actions: [{ type: 'retry', task: 'T001', note: 'Remove the lock file.' }] });
    expect(run.of('merge')).toEqual([]);
    expect(run.task().stage).toBe('build');
    expect(run.of('sendMessage')[0]?.text).toContain('Remove the lock file.');
    run.report('T001', 'done').tests('T001', 'passed').review('T001', true);
    expect(run.of('merge')).toHaveLength(1);
  });

  it('lands by itself only when everything is done and the tests pass', () => {
    const end = (final: 'passed' | 'failed') =>
      new Run({ options: { autoLand: true } })
        .start()
        .baseline()
        .plan()
        .built('T001')
        .review('T001', true)
        .merge('T001')
        .baseline(final, 'bad');
    expect(end('passed').state.phase).toBe('landing');
    expect(end('failed').state).toMatchObject({ phase: 'ready', finalCheck: { detail: 'bad' } });
  });

  it('gives a conflict with the branch of the user to the task that knows the files', () => {
    const run = new Run({ tasks: tasks('T001', 'T002') }).start().baseline().plan();
    run.built('T001').review('T001', true).merge('T001');
    run.built('T002').review('T002', true).merge('T002').baseline();
    run.send({ type: 'land' });
    run.send({ type: 'landConflicted', files: ['src/T001/a.ts'] });
    expect(run.stages()).toEqual({ T001: 'build', T002: 'done' });
    expect(run.task('T001')).toMatchObject({ conflict: true });
    expect(run.task('T001').handoff).toContain('- src/T001/a.ts');
    run.launch('T001').report('T001', 'done').tests('T001', 'passed');
    run.review('T001', true).merge('T001').baseline();
    expect(run.state.phase).toBe('ready');
  });

  it('can be landed again after it failed', () => {
    const run = new Run({ options: { testCommand: null } }).start().plan();
    run.launch().report('T001', 'tests-ready').tests('T001', 'passed');
    run.report('T001', 'done').tests('T001', 'passed').review('T001', true).merge('T001');
    run.send({ type: 'land' });
    run.send({ type: 'landFailed', error: 'You have staged changes.' });
    expect(runInbox(run.state)).toMatchObject([{ text: 'You have staged changes.' }]);
    run.send({ type: 'land' });
    expect(run.of('land')).toHaveLength(1);
  });
});

describe('a goal', () => {
  it('is broken down first, with questions to the user on the way', () => {
    const run = new Run({ goal: 'Add a parser' }).start();
    const ask = run.of('breakDown')[0].jobId;
    run.send({
      type: 'breakDownAsked',
      jobId: ask,
      questions: [{ question: 'Which format?', options: ['JSON'] }],
    });
    expect(run.of('breakDown')).toHaveLength(0);
    run.send({ type: 'userAnswered', questionId: 'Q1', text: 'JSON' });
    const again = run.of('breakDown')[0].jobId;
    run.send({ type: 'brokenDown', jobId: ask, summary: '', tasks: tasks('T009') });
    expect(run.state.tasks).toEqual([]);
    run.send({ type: 'brokenDown', jobId: again, summary: 'Two parts.', tasks: tasks('T001') });
    expect(run.of('runHead')[0].agenda).toMatchObject({ tasks: ['T001'], answered: [] });
  });
});

describe('the user', () => {
  it('pauses without losing what comes in, and nothing starts until they resume', () => {
    const run = new Run().start().baseline().plan().launch();
    run.send({ type: 'pause' });
    run.report('T001', 'tests-ready');
    expect(run.of('runTests')).toHaveLength(0);
    expect(run.task().stage).toBe('check-red');
    run.send({ type: 'resume' });
    expect(run.of('runTests')).toHaveLength(1);
  });

  it('stops everything', () => {
    const run = new Run({ tasks: tasks('T001', 'T002') }).start().baseline().plan();
    run.launch('T001').launch('T002').report('T002', 'tests-ready');
    run.send({ type: 'stop' });
    expect(run.of('closeSession')).toHaveLength(2);
    expect(run.of('cancelJob')).toHaveLength(1);
    expect(run.of('setTaskStatus').map((effect) => effect.status)).toEqual(['todo', 'todo']);
    expect(run.send({ type: 'resume' })).toEqual([]);
    expect(run.state.phase).toBe('stopped');
  });

  it('sets a token limit that pauses the run and can be raised by resuming', () => {
    const run = new Run({ options: { tokenLimit: 100 } }).start().baseline().plan();
    run.send({ type: 'tokensUsed', taskId: 'T001', tokens: 120 });
    expect(run.state.paused?.reason).toBe('token-limit');
    expect(run.task().tokens).toBe(120);
    run.send({ type: 'resume' });
    run.send({ type: 'tokensUsed', taskId: null, tokens: 50 });
    expect(run.state.paused).toBeNull();
  });

  it('retries, sets aside and reopens tasks', () => {
    const run = new Run({ tasks: tasks('T001', 'T002') }).start().baseline().plan().launch();
    run.send({ type: 'userRetried', taskId: 'T001', note: 'x' });
    expect(run.task().message).toBeNull();
    run.send({ type: 'userSkipped', taskId: 'T001' });
    expect(run.task().stage).toBe('blocked');
    run.send({ type: 'userRetried', taskId: 'T001', note: 'Again, please.' });
    expect(run.task()).toMatchObject({ stage: 'build', handoff: 'Again, please.' });
  });
});

describe('a restart', () => {
  it('pauses, and carries on from every state without doing anything twice', () => {
    const run = new Run({ tasks: tasks('T001', 'T002') }).start().baseline().plan();
    run.launch('T001').launch('T002').report('T001', 'tests-ready');
    const alive = run.task('T001').session?.id ?? '';
    run.send({ type: 'appRestarted', alive: [alive] });
    expect(run.state.paused?.reason).toBe('restart');
    expect(run.effects.filter((e) => e.type !== 'log' && e.type !== 'notify')).toEqual([]);
    run.send({ type: 'resume' });
    expect(run.of('runTests')).toMatchObject([{ kind: 'red', taskId: 'T001' }]);
    expect(run.of('startSession')).toMatchObject([{ taskId: 'T002' }]);
    expect(run.task('T002')).toMatchObject({ sessions: 1, losses: 0 });
    expect(run.task('T002').handoff).toContain('Runova was closed');
  });

  it('asks the head again, and leaves an idle or finished run alone', () => {
    const run = new Run().start().baseline();
    const before = run.state.head.turnId;
    run.send({ type: 'appRestarted', alive: [] });
    run.send({ type: 'resume' });
    expect(run.of('runHead')).toHaveLength(1);
    expect(run.state.head.turnId).not.toBe(before);

    const waiting = new Run({ options: { approvePlan: true } }).start().baseline().plan();
    waiting.send({ type: 'appRestarted', alive: [] });
    expect(waiting.state.paused).toBeNull();
    expect(waiting.state.phase).toBe('approval');
  });
});

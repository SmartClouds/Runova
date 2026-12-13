import { describe, expect, it } from 'vitest';
import { createOrchestration, runInbox } from './runner.js';
import type {
  OrchestrationState,
  OrchestratorTask,
  RunQuestion,
  TaskAssignment,
  WorkSession,
} from './state.js';
import { TEAM_PRESETS } from './team.js';
import {
  decisionKey,
  headConversation,
  inboxCard,
  memberName,
  PAUSE_TITLES,
  runDuration,
  runPhaseText,
  runSeatStatus,
  runTaskStatus,
  seatCli,
  stageProgress,
  tasksInOrder,
  teamSize,
  tokensText,
} from './text.js';

const T0 = 1_780_000_000_000;
const MIN = 60_000;

const assignment: TaskAssignment = {
  tests: 'builder',
  build: 'builder',
  review: 'head',
  areas: [],
  testFirst: true,
  why: '',
};

const session = (patch: Partial<WorkSession> = {}): WorkSession => ({
  id: 's1',
  tabId: 'tab-1',
  seatId: 'builder#1',
  no: 1,
  phase: 'working',
  startedAt: T0,
  exact: true,
  started: true,
  sawWork: true,
  quietSince: null,
  reminded: false,
  contextTokens: null,
  ...patch,
});

/** A run of "Opus leads, Sonnet builds" with these tasks, as far along as each says. */
function run(
  tasks: (Partial<OrchestratorTask> & { id: string })[],
  patch: Partial<OrchestrationState> = {},
): OrchestrationState {
  const state = createOrchestration({
    id: 'r1',
    projectId: 'p1',
    title: 'The run',
    goal: null,
    docsFolder: 'docs',
    team: TEAM_PRESETS[0],
    options: {},
    lanes: true,
    tasks: tasks.map(({ id, depends }) => ({
      id,
      title: `Title ${id}`,
      file: `${id}.md`,
      depends: depends ?? [],
    })),
    now: T0,
  });
  return {
    ...state,
    phase: 'running',
    tasks: state.tasks.map((task, index) => ({ ...task, assignment, ...tasks[index] })),
    ...patch,
  };
}

const question: RunQuestion = {
  id: 'Q1',
  taskId: 'T001',
  from: 'builder#1',
  fromName: 'Sonnet 1',
  to: 'head',
  text: 'Which port?',
  options: [],
  why: '',
  askedAt: T0,
  answer: null,
  seen: false,
};

describe('runPhaseText', () => {
  it('says paused over whatever the run was at, and not once it is over', () => {
    expect(runPhaseText('running')).toEqual({ label: 'Working', tone: 'primary', live: true });
    expect(runPhaseText('approval', true)).toEqual({ label: 'Paused', tone: 'warning' });
    expect(runPhaseText('complete', true).label).toBe('Finished');
    expect(runPhaseText('stopped', true).label).toBe('Stopped');
  });

  it('has a title for every reason to pause', () => {
    for (const title of Object.values(PAUSE_TITLES)) expect(title).toMatch(/^[A-Z].+[^.]$/);
  });
});

describe('runTaskStatus', () => {
  it('says what a task waits for before what it is doing', () => {
    const state = run(
      [
        { id: 'T001', stage: 'build', session: session({ phase: 'idle' }) },
        { id: 'T002', depends: ['T001'] },
        { id: 'T003', stage: 'tests', session: session({ phase: 'needs-you' }) },
        { id: 'T004', stage: 'review', stuck: { reason: 'review-rounds', detail: '' } },
        { id: 'T005', stage: 'build', conflict: true },
        { id: 'T006', stage: 'blocked' },
      ],
      { questions: [question] },
    );
    expect(state.tasks.map((task) => runTaskStatus(state, task).label)).toEqual([
      'Asks Opus',
      'After T001',
      'Needs you',
      'Stuck',
      'Solving a conflict',
      'Set aside',
    ]);
    const passedOn = { ...state, questions: [{ ...question, to: 'user' as const }] };
    expect(runTaskStatus(passedOn, state.tasks[0])).toEqual({ label: 'Asks you', tone: 'warning' });
  });

  it('does not say a stopped run is still at it', () => {
    const state = run([{ id: 'T001', stage: 'build' }], { phase: 'stopped' });
    expect(runTaskStatus(state, state.tasks[0])).toEqual({
      label: 'Not finished',
      tone: 'neutral',
    });
  });
});

describe('stageProgress', () => {
  const states = (stage: OrchestratorTask['stage'], testFirst = true) =>
    stageProgress({ stage, assignment: { ...assignment, testFirst } }).map((step) => step.state);

  it('shows what is behind a task', () => {
    expect(states('check-green')).toEqual(['done', 'now', 'next', 'next']);
    expect(states('done')).toEqual(['done', 'done', 'done', 'done']);
    expect(states('queued')).toEqual(['next', 'next', 'next', 'next']);
  });

  it('leaves out tests a task does not have', () => {
    expect(states('build', false)[0]).toBe('skipped');
  });
});

describe('runSeatStatus', () => {
  it('tells what each agent is at', () => {
    const job = { id: 'j', kind: 'review' as const, seatId: 'head', startedAt: T0 };
    const state = run([
      { id: 'T001', stage: 'tests', session: session() },
      { id: 'T002', stage: 'review', job },
    ]);
    expect(runSeatStatus(state, 'builder#1')).toEqual({
      text: 'Writing tests for T001',
      tone: 'primary',
      taskId: 'T001',
      tabId: 'tab-1',
      live: true,
    });
    expect(runSeatStatus(state, 'builder#2').text).toBe('Free');
    expect(runSeatStatus(state, 'head').text).toBe('Reviewing T002');
    expect(runSeatStatus({ ...state, phase: 'complete' }, 'builder#1').text).toBe('');
  });

  it.each([
    ['needs-you', 'Needs you on T001'],
    ['preparing', 'Getting ready for T001'],
    ['idle', 'Waits on T001'],
  ] as const)('puts a session that is %s in words', (phase, text) => {
    const state = run([{ id: 'T001', stage: 'build', session: session({ phase }) }]);
    expect(runSeatStatus(state, 'builder#1').text).toBe(text);
  });

  it('says what waits for the user, and nothing while nothing does', () => {
    expect(runSeatStatus(run([{ id: 'T001' }]), 'you').text).toBe('');
    expect(runSeatStatus(run([{ id: 'T001' }], { phase: 'approval' }), 'you')).toMatchObject({
      text: '1 thing waits for you',
      tone: 'warning',
    });
  });
});

describe('names', () => {
  it('finds members, seats and the head, and shows an id it does not know', () => {
    const state = run([{ id: 'T001' }]);
    expect(
      ['builder', 'builder#2', 'head', 'gone', null].map((id) => memberName(state, id)),
    ).toEqual(['Sonnet', 'Sonnet 2', 'Opus', 'gone', 'Nobody']);
    expect(seatCli(state, 'builder#1')).toBe('claude-code');
    expect(seatCli(state, 'gone')).toBeNull();
    expect(teamSize(state.team)).toBe('Opus and 2 agents');
  });
});

it('puts tasks after what they need, and gives up on a loop', () => {
  const item = (id: string, ...depends: string[]) => ({ id, depends });
  const order = tasksInOrder([item('T003', 'T002'), item('T010'), item('T002', 'T010')]);
  expect(order.map((task) => task.id)).toEqual(['T010', 'T002', 'T003']);
  expect(tasksInOrder([item('A', 'B'), item('B', 'A')])).toHaveLength(2);
});

it('writes a duration and a number of tokens the way a person says them', () => {
  expect([5_000, 12 * MIN, 60 * MIN, 135 * MIN].map(runDuration)).toEqual([
    'under a minute',
    '12 min',
    '1 h',
    '2 h 15 min',
  ]);
  expect(tokensText(0)).toBeNull();
  expect(tokensText(132_796)).toBe('132.8K tokens');
});

describe('inboxCard', () => {
  const cards = (state: OrchestrationState) =>
    runInbox(state).map((item) => inboxCard(state, item));

  it('shows a plan as who does what, in the order it can be done', () => {
    const state = run(
      [
        {
          id: 'T002',
          depends: ['T001'],
          assignment: { ...assignment, testFirst: false, why: 'Docs.' },
        },
        { id: 'T001' },
      ],
      {
        phase: 'approval',
        parallel: { max: 2, why: 'No shared files.' },
      },
    );
    state.head.summary = 'Two tasks.';
    expect(cards(state)).toEqual([
      {
        kind: 'plan',
        id: 'plan',
        taskId: null,
        tone: 'warning',
        title: 'Opus has a plan for 2 tasks',
        description: 'Two tasks.',
        detail: null,
        plan: {
          together: 'Up to 2 tasks run side by side.',
          why: 'No shared files.',
          tasks: [
            {
              id: 'T001',
              title: 'Title T001',
              after: [],
              why: '',
              tests: 'Sonnet',
              build: 'Sonnet',
              review: 'Opus',
            },
            {
              id: 'T002',
              title: 'Title T002',
              after: ['T001'],
              why: 'Docs.',
              tests: null,
              build: 'Sonnet',
              review: 'Opus',
            },
          ],
        },
      },
    ]);
  });

  it('shows a question with who asked, why it was passed on and its options', () => {
    const asked = {
      ...question,
      to: 'user' as const,
      why: 'Your call.',
      options: ['8080', '9090'],
    };
    const state = run([{ id: 'T001', stage: 'build' }], { questions: [asked] });
    expect(cards(state)).toMatchObject([
      {
        kind: 'question',
        id: 'Q1',
        title: 'Sonnet 1 asks about T001',
        asker: 'Sonnet 1',
        description: 'Opus passed this on: Your call.',
        detail: 'Which port?',
        options: ['8080', '9090'],
      },
    ]);
    const own = { ...asked, taskId: null, fromName: 'Opus', why: '' };
    expect(cards(run([{ id: 'T001' }], { questions: [own] }))[0]).toMatchObject({
      title: 'Opus asks',
      description: null,
    });
  });

  it('points at the terminal of an agent that waits, and says when it never started', () => {
    const waiting = (started: boolean) =>
      cards(
        run([{ id: 'T001', stage: 'tests', session: session({ phase: 'needs-you', started }) }]),
      )[0];
    expect(waiting(true)).toMatchObject({ kind: 'session', tabId: 'tab-1', canStartAgain: false });
    expect(waiting(false)).toMatchObject({
      title: expect.stringContaining('has not started'),
      description: 'For T001. Answer it there, and the agent goes on by itself.',
      canStartAgain: true,
    });
  });

  it.each([
    ['restart', 'Resume', false],
    ['baseline-failed', 'Try again', true],
    ['tests-broken', 'Try again', true],
    ['token-limit', 'Go on anyway', false],
  ] as const)('says how to go on after a pause for %s', (reason, action, withoutTests) => {
    const state = run([{ id: 'T001' }], { paused: { reason, detail: 'Why.', at: T0 } });
    const [card] = cards(state);
    expect(card).toMatchObject({
      kind: 'paused',
      title: PAUSE_TITLES[reason],
      action,
      withoutTests,
    });
    expect(card?.detail).toBe(
      reason === 'restart'
        ? 'Nothing is lost. The work is in its folders, and the agents carry on from there.'
        : 'Why.',
    );
  });

  it('says whether the merged work passed, and what can land', () => {
    const ready = (status: 'passed' | 'failed' | 'none', patch = {}) =>
      cards(
        run(
          [
            { id: 'T001', stage: 'done' },
            { id: 'T002', stage: 'blocked' },
          ],
          {
            phase: 'ready',
            finalCheck: { status, detail: 'Output.' },
            ...patch,
          },
        ),
      )[0];
    expect(ready('passed')).toMatchObject({
      kind: 'ready',
      tone: 'primary',
      title: '1 of 2 tasks can land',
      description:
        'All tests pass on the merged work. Landing puts it on the branch you are on. Nothing is pushed.',
      detail: null,
      action: 'Land the work',
    });
    expect(ready('failed')).toMatchObject({
      tone: 'destructive',
      detail: 'Output.',
      action: 'Land anyway',
    });
    expect(ready('none')).toMatchObject({
      description: expect.stringContaining('No tests were run'),
    });
    expect(ready('passed', { landError: 'Commit first.' })).toMatchObject({
      detail: 'Commit first.',
      error: true,
    });
  });
});

describe('headConversation', () => {
  it('puts messages, replies and answers in the order they were said', () => {
    const answer = { by: 'head' as const, text: 'Use 8080.', at: T0 + 2 };
    const state = run([{ id: 'T001' }], {
      messages: [
        { id: 'M1', text: 'Hurry', at: T0 + 1, seen: true, reply: 'Will do.' },
        { id: 'M2', text: 'More', at: T0 + 3, seen: false, reply: null },
      ],
      questions: [
        { ...question, answer },
        { ...question, id: 'Q2' },
      ],
    });
    expect(headConversation(state)).toEqual([
      { id: 'M1', at: T0 + 1, mine: true, by: 'You', text: 'Hurry', waiting: false },
      { id: 'M1-reply', at: T0 + 1, mine: false, by: 'Opus', text: 'Will do.', waiting: false },
      {
        id: 'Q1',
        at: T0 + 2,
        mine: false,
        by: 'Opus',
        text: 'Sonnet 1 asked: Which port?\n\nUse 8080.',
        waiting: false,
      },
      { id: 'M2', at: T0 + 3, mine: true, by: 'You', text: 'More', waiting: true },
    ]);
  });
});

describe('decisionKey', () => {
  it('changes with what a person would decide on, and with nothing else', () => {
    const plan = run([{ id: 'T001' }, { id: 'T002' }], { phase: 'approval' });
    const key = decisionKey(plan);
    expect(key).toMatch(/^[a-z0-9]+$/);
    expect(decisionKey({ ...plan, tokens: 99, seq: 400 })).toBe(key);
    const other = { ...plan.tasks[0], assignment: { ...assignment, build: 'other' } };
    expect(decisionKey({ ...plan, tasks: [other, plan.tasks[1]] })).not.toBe(key);
    expect(decisionKey({ ...plan, parallel: { max: 2, why: '' } })).not.toBe(key);

    const ready = { ...plan, phase: 'ready' as const };
    const passed = { ...ready, finalCheck: { status: 'passed' as const, detail: '' } };
    const failed = { ...ready, finalCheck: { status: 'failed' as const, detail: '' } };
    expect(new Set([plan, ready, passed, failed].map(decisionKey)).size).toBe(4);
  });
});

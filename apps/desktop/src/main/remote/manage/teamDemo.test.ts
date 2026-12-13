import {
  type ActivityActor,
  type AgentTeam,
  createOrchestration,
  DEFAULT_ORCHESTRATOR_OPTIONS,
  type OrchestrationState,
  type OrchestratorTask,
  RUNOVA_ACTOR,
  runInbox,
  TEAM_PRESETS,
  USER_ACTOR,
  type WorkSession,
} from '@runova/core';
import { MANAGE_METHODS } from '@runova/protocol';
import { expect, it } from 'vitest';
import type {
  OrchestratorRunView,
  RunRecord,
  StoredActivity,
} from '../../../shared/orchestratorTypes';
import { type ManageTeamDeps, teamMethods } from './teamMethods';

/**
 * The demo computer's team (E170). The phone's demo (E119) answers from a file, and this writes
 * it with the code that answers a real phone, so the demo is never of another age than the app.
 * The phone moves the times, which are all before `NOW`, to the day it is looked at.
 */

const FILE = '../../../../../mobile/core/crates/ffi/src/demo/answers/teams.json';
/** The same as `DEMO_NOW` in the core's `demo/answers.rs`. */
const NOW = 1_780_000_000_000;
const MIN = 60_000;
const T0 = NOW - 64 * MIN;
const PROJECT = 'northwind-shop';

const preset = TEAM_PRESETS[2] as AgentTeam;
const team: AgentTeam = {
  ...preset,
  id: 'shop-crew',
  name: 'Shop crew',
  head: { ...preset.head, name: 'Opus' },
  members: preset.members.map((member) =>
    member.id === 'builder' ? { ...member, name: 'Sonnet' } : member,
  ),
};

const agent = (
  seatId: string,
  name: string,
  role: string,
  model: string,
  effort: ActivityActor['effort'],
): ActivityActor => ({ kind: 'agent', seatId, name, role, cliId: 'claude-code', model, effort });
const opus: ActivityActor = { ...agent('head', 'Opus', 'Head', 'opus', 'high'), kind: 'head' };
const tester1 = agent('tester#1', 'Tester 1', 'Test engineer', 'sonnet', 'high');
const tester2 = agent('tester#2', 'Tester 2', 'Test engineer', 'sonnet', 'high');
const sonnet1 = agent('builder#1', 'Sonnet 1', 'Software engineer', 'sonnet', 'medium');
const sonnet2 = agent('builder#2', 'Sonnet 2', 'Software engineer', 'sonnet', 'medium');
const reviewer = agent('reviewer#1', 'Reviewer', 'Code reviewer', 'opus', 'medium');

const log: StoredActivity[] = [];
function add(
  minute: number,
  actor: ActivityActor,
  kind: StoredActivity['kind'],
  taskId: string | null,
  summary: string,
  rest: Partial<StoredActivity> = {},
): void {
  const seq = log.length + 1;
  log.push({
    seq,
    id: `pay-by-card:${seq}`,
    runId: 'pay-by-card',
    projectId: PROJECT,
    at: T0 + minute * MIN,
    taskId,
    actor,
    kind,
    summary,
    detail: '',
    stage: null,
    result: null,
    questionId: null,
    ...rest,
  });
}
const started = (minute: number, actor: ActivityActor, taskId: string, stage: string) =>
  add(minute, actor, stage === 'review' ? 'review' : 'work', taskId, `Started on ${taskId}.`, {
    stage,
    result: 'started',
  });
const finished = (
  minute: number,
  actor: ActivityActor,
  taskId: string,
  stage: string,
  summary: string,
  detail = '',
) => add(minute, actor, 'work', taskId, summary, { stage, result: 'finished', detail });
const tested = (minute: number, taskId: string, stage: string, passed: boolean) =>
  add(
    minute,
    RUNOVA_ACTOR,
    'test',
    taskId,
    passed
      ? `The tests of ${taskId} pass.`
      : `Saw the new tests of ${taskId} fail, as they should.`,
    { stage, result: passed ? 'passed' : 'failed' },
  );
const reviewed = (minute: number, taskId: string, accepted: boolean, summary: string) =>
  add(minute, reviewer, 'review', taskId, summary, {
    stage: 'review',
    result: accepted ? 'accept' : 'changes',
  });
const merged = (minute: number, taskId: string) =>
  add(minute, RUNOVA_ACTOR, 'merge', taskId, `Merged ${taskId} into the run.`, { result: 'done' });

const GOAL =
  'Let customers pay by card, keep their cart when they sign in, and send them a receipt.';
const PARALLEL =
  'T012, T013 and T016 share no files. The receipt and the order page wait for payments.';

add(0, USER_ACTOR, 'run', null, 'Started the team on a goal.', { detail: GOAL });
add(2, opus, 'plan', null, 'Split the goal into five tasks.');
add(2.1, opus, 'parallel', null, 'Up to 3 tasks may run at once.', { detail: PARALLEL });
add(
  2.2,
  opus,
  'assignment',
  'T012',
  'T012: Tester writes the tests, Sonnet builds, Reviewer reviews.',
);
add(
  2.3,
  opus,
  'assignment',
  'T013',
  'T013: Tester writes the tests, Sonnet builds, Reviewer reviews.',
);
add(5, USER_ACTOR, 'plan', null, 'Approved the plan.', { result: 'approved' });
started(5.2, tester1, 'T013', 'tests');
started(5.4, tester2, 'T012', 'tests');
finished(10, tester2, 'T012', 'tests', 'Wrote 4 tests for the cart.');
tested(10.6, 'T012', 'tests', false);
started(10.8, sonnet2, 'T012', 'build');
finished(
  12,
  tester1,
  'T013',
  'tests',
  'Wrote 9 tests for card payments.',
  'They cover a good card, a declined card, and a payment sent twice.',
);
tested(12.7, 'T013', 'tests', false);
started(13, sonnet1, 'T013', 'build');
const ASKED = 'Should a declined card keep the order or drop it?';
const ANSWER = 'Keep it as unpaid for a day, so the customer can try another card.';
add(17, sonnet1, 'question', 'T013', ASKED, { questionId: 'Q1', detail: ASKED });
add(18, opus, 'answer', 'T013', ANSWER, { questionId: 'Q1', detail: ANSWER });
add(18.2, sonnet1, 'work', 'T013', 'Went on with T013.', { stage: 'build', result: 'resumed' });
finished(20, sonnet2, 'T012', 'build', 'The cart moves to the account on sign-in.');
add(20.1, sonnet2, 'decision', 'T012', 'Keep the higher count of each product', {
  detail: 'A customer who added something twice would rather see it twice than not at all.',
});
tested(20.7, 'T012', 'build', true);
started(21, reviewer, 'T012', 'review');
reviewed(
  25,
  'T012',
  false,
  'Signing in on two tabs at once merges the cart twice. Add a test for it.',
);
started(25.5, sonnet2, 'T012', 'build');
finished(31, sonnet2, 'T012', 'build', 'The merge now happens once.');
tested(31.7, 'T012', 'build', true);
started(32, reviewer, 'T012', 'review');
finished(33, sonnet1, 'T013', 'build', 'Card payments work, and can be tried again.');
tested(33.8, 'T013', 'build', true);
reviewed(35, 'T012', true, 'The new test fails without the fix, and the code is easy to follow.');
merged(35.4, 'T012');
started(35.6, reviewer, 'T013', 'review');
reviewed(41, 'T013', true, 'Good error handling. One name could be clearer, noted for later.');
merged(41.5, 'T013');
add(
  42,
  opus,
  'assignment',
  'T014',
  'T014: Tester writes the tests, Sonnet builds, Reviewer reviews.',
);
add(
  42,
  opus,
  'assignment',
  'T015',
  'T015: Tester writes the tests, Sonnet builds, Reviewer reviews.',
);
add(42.1, opus, 'decision', 'T016', 'T016 has nothing to test, so it goes straight to writing.');
started(42.2, tester1, 'T014', 'tests');
started(42.4, tester2, 'T015', 'tests');
finished(48, tester1, 'T014', 'tests', 'Wrote 5 tests for the receipt.');
tested(48.6, 'T014', 'tests', false);
started(49, sonnet1, 'T014', 'build');
finished(49, tester2, 'T015', 'tests', 'Wrote 6 tests for the order page.');
tested(49.5, 'T015', 'tests', false);
started(49.8, sonnet2, 'T015', 'build');
add(55, USER_ACTOR, 'message', null, 'Keep the receipt plain, no pictures.');
const ADDRESS =
  'Which address should receipts come from? The bank only sends from a domain that is confirmed.';
add(59, sonnet1, 'question', 'T014', ADDRESS, { questionId: 'Q2', detail: ADDRESS });

const assigned = (why: string, testFirst = true) => ({
  assignment: {
    tests: testFirst ? 'tester' : null,
    build: 'builder',
    review: 'reviewer',
    areas: [],
    testFirst,
    why,
  },
});
const session = (seatId: string, tabId: string, phase: WorkSession['phase']): WorkSession => ({
  id: tabId,
  tabId,
  seatId,
  no: 1,
  phase,
  startedAt: T0 + 49 * MIN,
  exact: true,
  started: true,
  sawWork: true,
  quietSince: null,
  reminded: false,
  contextTokens: null,
});

const TASKS: [string, string, string[], Partial<OrchestratorTask>][] = [
  [
    'T012',
    'Keep the cart when a customer signs in',
    [],
    { stage: 'done', ...assigned('It stays inside src/cart.') },
  ],
  [
    'T013',
    'Take card payments',
    [],
    { stage: 'done', ...assigned('The largest one, so it starts first.') },
  ],
  [
    'T014',
    'Send a receipt by email',
    ['T013'],
    {
      stage: 'build',
      session: session('builder#1', 'term-shop-claude', 'idle'),
      ...assigned('Reads the payment, so it waits for T013.'),
    },
  ],
  [
    'T015',
    'Show the order on the account page',
    ['T013'],
    {
      stage: 'build',
      session: session('builder#2', 'term-shop-claude', 'working'),
      ...assigned('Reads the payment, so it waits for T013.'),
    },
  ],
  [
    'T016',
    'Write the help page about payments',
    [],
    assigned('Only words, nothing to test.', false),
  ],
];

function run(): OrchestrationState {
  const base = createOrchestration({
    id: 'pay-by-card',
    projectId: PROJECT,
    title: 'Let customers pay by card',
    goal: GOAL,
    docsFolder: 'docs',
    team,
    options: { testCommand: 'pnpm test', maxParallel: 3 },
    lanes: true,
    tasks: TASKS.map(([id, title, depends]) => ({ id, title, depends, file: `${id}.md` })),
    now: T0,
  });
  return {
    ...base,
    phase: 'running',
    tokens: 1_120_000,
    parallel: { max: 3, why: PARALLEL },
    head: {
      ...base.head,
      summary:
        'Payments and the cart are in. The receipt waits for the address you want to send it from, and the order page is being built.',
    },
    tasks: base.tasks.map((task, index) => ({ ...task, ...TASKS[index]?.[3] })),
    messages: [
      {
        id: 'M1',
        text: 'Keep the receipt plain, no pictures.',
        at: T0 + 55 * MIN,
        seen: true,
        reply: 'Noted. I told Sonnet 1, and the tests check for plain text only.',
      },
    ],
    questions: [
      {
        id: 'Q1',
        taskId: 'T013',
        from: 'builder#1',
        fromName: 'Sonnet 1',
        to: 'head',
        text: ASKED,
        options: [],
        why: '',
        askedAt: T0 + 17 * MIN,
        answer: { by: 'head', text: ANSWER, at: T0 + 18 * MIN },
        seen: true,
      },
      {
        id: 'Q2',
        taskId: 'T014',
        from: 'builder#1',
        fromName: 'Sonnet 1',
        to: 'user',
        text: ADDRESS,
        options: ['orders@northwind.example', 'hello@northwind.example'],
        why: 'Only you know which address customers should see.',
        askedAt: T0 + 59 * MIN,
        answer: null,
        seen: false,
      },
    ],
  };
}

const past = (
  id: string,
  title: string,
  phase: RunRecord['phase'],
  ago: number,
  length: number,
  firstTask: number,
  names: string[],
  done: number,
  tokens: number,
): RunRecord => ({
  id,
  projectId: id === 'faster-api' ? 'northwind-api' : PROJECT,
  title,
  goal: null,
  team,
  phase,
  tasks: names.map((name, index) => ({
    id: `T${String(firstTask + index).padStart(3, '0')}`,
    title: name,
    stage: index < done ? 'done' : 'queued',
  })),
  tokens,
  createdAt: NOW - ago * MIN,
  endedAt: NOW - (ago - length) * MIN,
});

const history = [
  past(
    'search-filters',
    'Search products by colour and size',
    'complete',
    1_500,
    74,
    1,
    ['Store colours and sizes', 'Filter the search', 'Show the filters'],
    3,
    1_830_000,
  ),
  past(
    'image-service',
    'Move to the new image service',
    'stopped',
    4_300,
    22,
    4,
    ['Upload to the new service', 'Move the old pictures'],
    1,
    410_000,
  ),
  past(
    'faster-api',
    'Faster product pages',
    'complete',
    9_000,
    128,
    6,
    ['Find the slow queries', 'Add the indexes', 'Cache the prices'],
    3,
    3_200_000,
  ),
];

const state = run();
const view: OrchestratorRunView = { state, inbox: runInbox(state), kept: [] };
const deps: ManageTeamDeps = {
  now: () => NOW,
  projects: async () => [
    { id: PROJECT, name: PROJECT },
    { id: 'northwind-api', name: 'northwind-api' },
  ],
  live: () => [view],
  feed: () =>
    [
      ['head', 'Reading docs/tasks/T014.md'],
      ['T015', 'Edit src/account/OrderPage.tsx'],
      ['T015', '$ pnpm vitest run src/account'],
    ].map(([source, line]) => ({
      runId: state.id,
      source: source ?? '',
      line: line ?? '',
      at: NOW,
    })),
  send: () => undefined,
  start: async () => ({ ok: true, run: view }),
  activity: {
    runs: () => history,
    run: (id) => history.find((one) => one.id === id) ?? null,
    forRun: (id) => (id === state.id ? log : []),
    query: ({ kinds }) => ({
      entries: log.filter((entry) => !kinds || kinds.includes(entry.kind)).reverse(),
      next: null,
    }),
    people: () =>
      [opus, sonnet1, sonnet2, tester1, tester2, reviewer].map(({ name, kind }) => ({
        name,
        kind,
        entries: 1,
      })),
  },
  teams: async () => [team],
  settings: async () => ({
    teamId: team.id,
    worktrees: true,
    options: { ...DEFAULT_ORCHESTRATOR_OPTIONS, testCommand: 'pnpm test' },
    commandsChosen: true,
  }),
  prepare: async () => ({
    worktreesBlocker: null,
    branch: 'main',
    uncommitted: [],
    claudeTrusts: true,
    commands: { test: null, setup: null },
  }),
  tasks: async () =>
    state.tasks.map(({ id, title, depends, stage }) => ({
      id,
      title,
      depends,
      status: stage === 'done' ? 'done' : 'todo',
    })),
};

it('writes the team of the demo computer', async () => {
  const methods = teamMethods(deps);
  const call = async (name: string, params: unknown = {}) =>
    JSON.parse(JSON.stringify(await methods[name]?.(params, {} as never))) as Record<
      string,
      unknown
    >;
  const one = { runId: state.id };
  const each = async (names: string[], read: (name: string) => Promise<unknown>) =>
    Object.fromEntries(await Promise.all(names.map(async (name) => [name, await read(name)])));
  const ok = (message: string) => ({ result: { ok: true, message } });

  const answers: Record<string, unknown> = {
    'teams.runs': { result: await call('teams.runs') },
    'teams.run': {
      result: await call('teams.run', one),
      by: 'runId',
      cases: await each(
        history.map((past) => past.id),
        (runId) => call('teams.run', { runId }),
      ),
    },
    'teams.task': {
      result: await call('teams.task', { ...one, taskId: 'T012' }),
      by: 'taskId',
      cases: Object.assign(
        {},
        ...(await Promise.all(
          [state, ...history].map((run) =>
            each(
              run.tasks.map((task) => task.id),
              (taskId) => call('teams.task', { runId: run.id, taskId }),
            ),
          ),
        )),
      ),
    },
    'teams.log': {
      result: await call('teams.log'),
      by: 'filter',
      cases: await each(
        ['decisions', 'questions', 'work', 'tests', 'reviews', 'problems'],
        (filter) => call('teams.log', { filter }),
      ),
    },
    'teams.people': { result: await call('teams.people') },
    'teams.setup': { result: await call('teams.setup', { projectId: PROJECT }) },
    'teams.answer': ok('Your answer is on its way.'),
    'teams.message': ok('Sent.'),
    'teams.rejectPlan': ok('The plan is being changed.'),
    'teams.pause': ok('The team starts nothing new until you go on.'),
    'teams.skip': ok('The task is set aside.'),
    'teams.start': { result: { ok: true, message: 'The team started.', runId: state.id } },
    'teams.approve': ok('The team starts working.'),
    'teams.resume': ok('The team goes on.'),
    'teams.retry': ok('The task is tried again.'),
    'teams.stop': ok('The run is stopped.'),
    'teams.land': ok('The work is being landed.'),
  };
  const named = Object.keys(MANAGE_METHODS).filter((name) => name.startsWith('teams.'));
  expect(Object.keys(answers).sort()).toEqual(named.sort());
  expect(JSON.stringify(answers)).not.toMatch(/[A-Z]:\\|\/home\/|arc13/i);
  await expect(`${JSON.stringify(answers, null, 1)}\n`).toMatchFileSnapshot(FILE);
});

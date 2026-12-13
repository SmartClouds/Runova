import {
  type ActivityActor,
  type ActivityEntry,
  type AgentTeam,
  createOrchestration,
  DEFAULT_ORCHESTRATOR_OPTIONS,
  decisionKey,
  type OrchestrationState,
  type OrchestratorTask,
  RUNOVA_ACTOR,
  reduceOrchestration,
  runInbox,
  TEAM_PRESETS,
  type WorkSession,
} from '@runova/core';
import { MANAGE_METHODS, type ManageScope, parseManageMessage } from '@runova/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  OrchestratorFeedEvent,
  OrchestratorRunView,
  OrchestratorStartResult,
  RunRecord,
  StoredActivity,
} from '../../../shared/orchestratorTypes';
import { createManageSession, ManageError, type ManagePhone } from './session';
import { type ManageTeamDeps, teamMethods } from './teamMethods';

/** What a phone sees of a team, and what it may do to one (E169). */

const T0 = 1_780_000_000_000;
const MIN = 60_000;
const NOW = T0 + 30 * MIN;
const team = TEAM_PRESETS[0] as AgentTeam;

const sonnet: ActivityActor = {
  kind: 'agent',
  seatId: 'builder#1',
  name: 'Sonnet 1',
  role: 'Builder',
  cliId: 'claude-code',
  model: 'sonnet',
  effort: 'medium',
};
const opus: ActivityActor = {
  ...sonnet,
  kind: 'head',
  seatId: 'head',
  name: 'Opus',
  role: 'Head',
  model: 'opus',
  effort: 'high',
};

const session: WorkSession = {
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
};

const assignment = {
  tests: 'builder',
  build: 'builder',
  review: 'head',
  areas: [],
  testFirst: true,
  why: 'Small.',
};

function state(
  patch: Partial<OrchestrationState> = {},
  tasks: Partial<OrchestratorTask>[] = [{ stage: 'build', session }, {}],
): OrchestrationState {
  const base = createOrchestration({
    id: 'run1',
    projectId: 'p1',
    title: 'Pay by card',
    goal: 'Let customers pay.',
    docsFolder: 'docs',
    team,
    options: {},
    lanes: true,
    tasks: tasks.map((_, index) => ({
      id: `T00${index + 1}`,
      title: `Task ${index + 1}`,
      file: `T00${index + 1}.md`,
      depends: [],
    })),
    now: T0,
  });
  return {
    ...base,
    phase: 'running',
    tasks: base.tasks.map((task, index) => ({ ...task, assignment, ...tasks[index] })),
    ...patch,
  };
}

const viewOf = (run: OrchestrationState): OrchestratorRunView => ({
  state: run,
  inbox: runInbox(run),
  kept: [],
});

const entry = (no: number, patch: Partial<ActivityEntry>): StoredActivity => ({
  seq: no,
  id: `run1:${no}`,
  runId: 'run1',
  projectId: 'p1',
  at: T0 + no * MIN,
  taskId: 'T001',
  actor: sonnet,
  kind: 'work',
  summary: `Step ${no}`,
  detail: '',
  stage: 'build',
  result: null,
  questionId: null,
  ...patch,
});

const said = (kind: 'question' | 'answer', text: string) => ({
  kind,
  questionId: 'Q1',
  summary: text,
  detail: text,
});

const LOG: StoredActivity[] = [
  entry(1, { actor: opus, kind: 'assignment', summary: 'T001: Sonnet builds.', stage: null }),
  entry(2, { result: 'started', stage: 'tests' }),
  entry(6, { result: 'finished', stage: 'tests' }),
  entry(7, { actor: RUNOVA_ACTOR, kind: 'test', stage: 'tests', result: 'failed' }),
  entry(8, said('question', 'Which port?')),
  entry(9, { actor: opus, ...said('answer', 'Use 8080.') }),
  entry(10, { result: 'started' }),
];

const old: RunRecord = {
  id: 'old1',
  projectId: 'p2',
  title: 'An old one',
  goal: null,
  team,
  phase: 'complete',
  tasks: [{ id: 'T009', title: 'Nine', stage: 'done' }],
  tokens: 1_500_000,
  createdAt: T0 - 600 * MIN,
  endedAt: T0 - 500 * MIN,
};

let live: OrchestratorRunView[];
let deps: ReturnType<typeof makeDeps>;

const PREPARED = {
  worktreesBlocker: null as string | null,
  branch: 'main',
  uncommitted: ['a.ts'],
  claudeTrusts: true,
  commands: { test: null, setup: null },
};

function makeDeps() {
  return {
    now: () => NOW,
    projects: vi.fn(async () => [
      { id: 'p1', name: 'Shop' },
      { id: 'p2', name: 'Blog' },
    ]),
    live: vi.fn(() => live),
    feed: vi.fn((): OrchestratorFeedEvent[] => [
      { runId: 'run1', source: 'head', line: 'Reading src', at: T0 },
      { runId: 'run1', source: 'T001', line: 'x'.repeat(5_000), at: T0 },
    ]),
    send: vi.fn((_runId: string, _action: unknown) => undefined as void),
    start: vi.fn(
      async (): Promise<OrchestratorStartResult> => ({
        ok: true,
        run: viewOf(state({ id: 'new1' })),
      }),
    ),
    activity: {
      runs: vi.fn(() => [old]),
      run: vi.fn((id: string) => (id === 'old1' ? old : null)),
      forRun: vi.fn((id: string) => (id === 'run1' ? LOG : [])),
      query: vi.fn(() => ({ entries: LOG, next: 4 as number | null })),
      people: vi.fn(() => [{ name: 'Sonnet 1', kind: 'agent' as const, entries: 4 }]),
    },
    teams: vi.fn(async () => [{ ...team, id: 'mine', name: 'My team' }]),
    settings: vi.fn(async () => ({
      teamId: 'mine',
      worktrees: true,
      options: { ...DEFAULT_ORCHESTRATOR_OPTIONS, testCommand: 'pnpm test' },
      commandsChosen: true,
    })),
    prepare: vi.fn(async () => PREPARED),
    tasks: vi.fn(async () => [
      { id: 'T001', title: 'Done one', status: 'done', depends: [] },
      { id: 'T002', title: 'Open one', status: 'todo', depends: ['T001'] },
    ]),
  } satisfies ManageTeamDeps;
}

beforeEach(() => {
  live = [viewOf(state())];
  deps = makeDeps();
});

/** What goes over the link is JSON, so that is what is looked at. */
// biome-ignore lint/suspicious/noExplicitAny: a phone gets plain JSON
const call = async (name: string, params: unknown = {}): Promise<any> => {
  const method = teamMethods(deps)[name];
  if (!method) throw new Error(`no ${name}`);
  return JSON.parse(JSON.stringify(await method(params, {} as never)));
};

const refused = async (name: string, params: unknown): Promise<void> => {
  const error = await call(name, params).catch((e: unknown) => e);
  expect(error, `${name} ${JSON.stringify(params)}`).toBeInstanceOf(ManageError);
  expect((error as ManageError).code).toBe('bad-params');
};

it('answers every method of the table, and nothing else', () => {
  const named = Object.keys(MANAGE_METHODS).filter((name) => name.startsWith('teams.'));
  expect(Object.keys(teamMethods(deps)).sort()).toEqual(named.sort());
});

describe('teams.runs', () => {
  it('lists the live ones first, with what waits and which project it is', async () => {
    live = [viewOf(state({ phase: 'approval' }))];
    expect(await call('teams.runs')).toEqual({
      runs: [
        {
          id: 'run1',
          projectId: 'p1',
          projectName: 'Shop',
          title: 'Pay by card',
          team: 'Opus and 2 agents',
          status: { label: 'The plan waits for you', tone: 'warning', live: false },
          over: false,
          waiting: 1,
          done: 0,
          total: 2,
          tokens: null,
          createdAt: T0,
          endedAt: null,
        },
        expect.objectContaining({
          id: 'old1',
          projectName: 'Blog',
          status: { label: 'Finished', tone: 'success', live: false },
          over: true,
          waiting: 0,
          done: 1,
          tokens: '1.5M tokens',
        }),
      ],
    });
    expect(deps.activity.runs).toHaveBeenCalledWith(null, expect.any(Number));
  });

  it('puts a run that waits for the user before one that does not', async () => {
    const waiting = state({ id: 'run2', phase: 'ready', createdAt: T0 - MIN });
    live = [viewOf(state()), viewOf(waiting)];
    const { runs } = await call('teams.runs');
    expect(runs.map((run: { id: string }) => run.id)).toEqual(['run2', 'run1', 'old1']);
  });

  it('says that a project is gone rather than nothing', async () => {
    deps.projects.mockResolvedValue([]);
    expect((await call('teams.runs')).runs[0].projectName).toBe('A removed project');
  });
});

describe('teams.run', () => {
  it('shows a live run: what waits, the tasks and the talk with the head', async () => {
    const question = {
      id: 'Q2',
      taskId: 'T001',
      from: 'builder#1',
      fromName: 'Sonnet 1',
      to: 'user' as const,
      text: 'Euros?',
      options: ['Yes', 'No'],
      why: 'Your call.',
      askedAt: T0,
      answer: null,
      seen: false,
    };
    const run = state({
      questions: [question],
      messages: [{ id: 'M1', text: 'Hurry', at: T0, seen: true, reply: 'Will do.' }],
    });
    live = [viewOf(run)];
    const shown = await call('teams.run', { runId: 'run1' });
    expect(shown).toMatchObject({
      run: { id: 'run1', waiting: 1 },
      goal: 'Let customers pay.',
      key: decisionKey(run),
      cards: [{ kind: 'question', title: 'Sonnet 1 asks about T001', options: ['Yes', 'No'] }],
      tasks: [
        {
          id: 'T001',
          title: 'Task 1',
          who: 'Sonnet builds, Opus reviews',
          status: { label: 'Asks you', tone: 'warning', live: false },
          steps: ['done', 'now', 'next', 'next'],
        },
        { id: 'T002' },
      ],
      head: { name: 'Opus', status: 'Listening', live: false },
      can: { pause: true, resume: false, stop: true, write: true },
    });
    expect(shown.head.talk.map((line: { by: string }) => line.by)).toEqual(['You', 'Opus']);
    expect(shown.feed[0]).toEqual({ source: 'Opus', line: 'Reading src' });
    expect(shown.feed[1].line.length).toBeLessThanOrEqual(300);
  });

  it('draws the timeline in whole parts of ten thousand, so a phone only places it', async () => {
    const { timeline } = await call('teams.run', { runId: 'run1' });
    const row = timeline.rows.find((one: { id: string }) => one.id === 'builder#1');
    expect(row).toMatchObject({
      name: 'Sonnet 1',
      pick: expect.stringContaining('Sonnet'),
      status: { label: 'Building T001', tone: 'primary', live: true },
      tabId: 'tab-1',
      bars: [
        { taskId: 'T001', stage: 'tests', live: false, label: 'Sonnet 1, tests T001, 4 min' },
        { taskId: 'T001', stage: 'build', live: true, to: 10_000 },
      ],
    });
    expect(row.marks.map((mark: { kind: string }) => mark.kind)).toEqual(['red', 'question']);
    type Part = { from?: number; to?: number; at?: number };
    const parts: Part[] = timeline.rows.flatMap((one: { bars: Part[]; marks: Part[] }) => [
      ...one.bars,
      ...one.marks,
    ]);
    const places = parts.flatMap(({ from, to, at }) => [from, to, at]).filter((n) => n != null);
    expect(places.length).toBeGreaterThan(4);
    for (const place of places) {
      expect(Number.isInteger(place) && place >= 0 && place <= 10_000).toBe(true);
    }
    expect(timeline.times[0]).toEqual({ at: 0, time: T0 });
  });

  it('shows a run from long ago out of the history, with nothing to do to it', async () => {
    const shown = await call('teams.run', { runId: 'old1' });
    expect(shown).toMatchObject({
      run: { id: 'old1', over: true },
      key: null,
      cards: [],
      tasks: [{ id: 'T009', status: { label: 'Done', tone: 'success', live: false } }],
      can: { pause: false, resume: false, stop: false, write: false },
      feed: [],
    });
  });

  it('cuts what is too long for a phone, and says that it did', async () => {
    const detail = 'y'.repeat(50_000);
    live = [viewOf(state({ paused: { reason: 'tests-broken', detail, at: T0 } }))];
    const { cards } = await call('teams.run', { runId: 'run1' });
    expect(cards[0].detail.length).toBeLessThan(5_000);
    expect(cards[0].detail).toMatch(/There is more on the computer\.$/);
  });

  it('says so when the run is gone, and refuses what is no run id', async () => {
    await expect(call('teams.run', { runId: 'gone' })).rejects.toThrow('That run is gone.');
    for (const runId of ['../../etc', "x' OR '1'='1", '', null, 7]) {
      await refused('teams.run', { runId });
    }
  });
});

describe('teams.task', () => {
  it('tells who planned, tested, asked and answered, and what can be done', async () => {
    const shown = await call('teams.task', { runId: 'run1', taskId: 'T001' });
    expect(shown).toMatchObject({
      id: 'T001',
      title: 'Task 1',
      plannedBy: { name: 'Opus', pick: expect.stringContaining('Opus') },
      builtBy: [{ name: 'Sonnet 1' }],
      questions: [
        {
          id: 'Q1',
          by: 'Sonnet 1',
          text: 'Which port?',
          answers: [{ by: 'Opus', text: 'Use 8080.', correction: false }],
        },
      ],
      can: { retry: false, reopen: false, skip: true, correct: true },
      tabId: 'tab-1',
      stuck: null,
    });
  });

  it('offers to try a stuck task again, and to open a finished one', async () => {
    const stuck = { reason: 'review-rounds' as const, detail: 'Three times.' };
    live = [viewOf(state({}, [{ stage: 'review', stuck }, { stage: 'done' }]))];
    const first = await call('teams.task', { runId: 'run1', taskId: 'T001' });
    expect(first).toMatchObject({ stuck: 'Three times.', can: { retry: true, reopen: false } });
    const second = await call('teams.task', { runId: 'run1', taskId: 'T002' });
    expect(second.can).toEqual({ retry: false, reopen: true, skip: false, correct: true });
  });

  it('leaves nothing to do on a run that is over', async () => {
    live = [viewOf(state({ phase: 'stopped' }))];
    const { can } = await call('teams.task', { runId: 'run1', taskId: 'T001' });
    expect(can).toEqual({ retry: false, reopen: false, skip: false, correct: false });
  });

  it('refuses a task that is not in the run, and what is no task id', async () => {
    await expect(call('teams.task', { runId: 'run1', taskId: 'T999' })).rejects.toThrow(
      'T999 is not part of that run.',
    );
    for (const taskId of ['T1', '../T001', "T001' --", null]) {
      await refused('teams.task', { runId: 'run1', taskId });
    }
  });
});

describe('teams.log', () => {
  it('gives pages of what happened, with the words for each kind', async () => {
    const page = await call('teams.log', { filter: 'tests', before: 40 });
    expect(page.next).toBe(4);
    expect(page.entries[3]).toEqual({
      id: 'run1:7',
      runId: 'run1',
      projectName: 'Shop',
      taskId: 'T001',
      at: T0 + 7 * MIN,
      by: 'Runova',
      kind: 'Tests',
      summary: 'Step 7',
      detail: null,
    });
    expect(deps.activity.query).toHaveBeenCalledWith(
      expect.objectContaining({ kinds: ['test'], before: 40, limit: 50 }),
    );
  });

  it('hands hostile search text on as text', async () => {
    const hostile = { text: "'; DROP TABLE activity; -- 100%_", actor: "Robert'); --" };
    await call('teams.log', { ...hostile, projectId: 'p1', runId: 'run1' });
    expect(deps.activity.query).toHaveBeenCalledWith(
      expect.objectContaining({ ...hostile, projectId: 'p1', runId: 'run1' }),
    );
  });

  it('refuses a filter it does not know, a search that is too long and a bad page', async () => {
    await refused('teams.log', { filter: 'everything' });
    await refused('teams.log', { filter: '__proto__' });
    await refused('teams.log', { text: 'x'.repeat(501) });
    await refused('teams.log', { before: -1 });
    await refused('teams.log', { runId: 'a b' });
  });

  it('names who can be searched for', async () => {
    expect(await call('teams.people', { projectId: 'p1' })).toEqual([
      { name: 'Sonnet 1', kind: 'agent' },
    ]);
  });
});

describe('acting on a run', () => {
  const paused = { paused: { reason: 'tests-broken' as const, detail: '', at: T0 } };
  const asked = {
    questions: [
      {
        id: 'Q1',
        taskId: 'T001',
        from: 'builder#1',
        fromName: 'Sonnet 1',
        to: 'user' as const,
        text: 'Euros?',
        options: [],
        why: '',
        askedAt: T0,
        answer: null,
        seen: false,
      },
    ],
  };
  const stuckTask = [
    { stage: 'build' as const, stuck: { reason: 'blocked' as const, detail: '' } },
  ];

  it.each([
    ['teams.message', { text: ' Hurry ' }, { type: 'userMessage', text: 'Hurry' }, state()],
    [
      'teams.rejectPlan',
      { note: 'Less.' },
      { type: 'planRejected', note: 'Less.' },
      state({ phase: 'approval' }),
    ],
    ['teams.pause', {}, { type: 'pause' }, state()],
    ['teams.stop', {}, { type: 'stop' }, state()],
    ['teams.skip', { taskId: 'T001' }, { type: 'userSkipped', taskId: 'T001' }, state()],
    [
      'teams.retry',
      { taskId: 'T001' },
      { type: 'userRetried', taskId: 'T001', note: '' },
      state({}, stuckTask),
    ],
    [
      'teams.answer',
      { questionId: 'Q1', text: 'Yes' },
      { type: 'userAnswered', questionId: 'Q1', text: 'Yes' },
      state(asked),
    ],
    ['teams.resume', { withoutTests: true }, { type: 'resume', withoutTests: true }, state(paused)],
    ['teams.resume', {}, { type: 'resume' }, state(paused)],
  ])('%s does what the same button does on the computer', async (name, params, action, now) => {
    live = [viewOf(now)];
    const answer = await call(name, { runId: 'run1', ...params });
    expect(answer).toEqual({ ok: true, message: expect.stringMatching(/\.$/) });
    expect(deps.send).toHaveBeenCalledExactlyOnceWith('run1', action);
  });

  it.each([
    ['teams.pause', {}, { paused: { reason: 'user' as const, detail: '', at: T0 } }],
    ['teams.resume', {}, {}],
    ['teams.rejectPlan', { note: 'Less.' }, {}],
    ['teams.answer', { questionId: 'Q7', text: 'Yes' }, {}],
    ['teams.retry', { taskId: 'T001' }, {}],
    ['teams.skip', { taskId: 'T009' }, {}],
  ])(
    '%s says so when that is not possible now, such as after a second tap',
    async (name, params, patch) => {
      live = [viewOf(state(patch))];
      expect(await call(name, { runId: 'run1', ...params })).toEqual({
        ok: false,
        message: 'The run has moved on, so that is not possible now.',
      });
      expect(deps.send).not.toHaveBeenCalled();
    },
  );

  it('never sends anything to a run that is over or gone', async () => {
    live = [viewOf(state({ phase: 'complete' }))];
    expect((await call('teams.message', { runId: 'run1', text: 'Hi' })).ok).toBe(false);
    await expect(call('teams.stop', { runId: 'gone' })).rejects.toThrow('That run is gone.');
    expect((await call('teams.stop', { runId: 'old1' })).message).toBe('That run is over.');
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('refuses empty or enormous words, and ids that are none', async () => {
    await refused('teams.message', { runId: 'run1', text: '  ' });
    await refused('teams.message', { runId: 'run1', text: 'x'.repeat(20_001) });
    await refused('teams.answer', { runId: 'run1', questionId: 'Q1; DROP', text: 'x' });
    await refused('teams.skip', { runId: 'run1', taskId: 'all' });
    await refused('teams.rejectPlan', { runId: 'run1', note: '' });
    expect(deps.send).not.toHaveBeenCalled();
  });
});

describe('deciding on what was on screen', () => {
  it.each([
    ['teams.approve', 'approval', 'planApproved'],
    ['teams.land', 'ready', 'land'],
  ] as const)('%s goes through with the mark of what was shown', async (name, phase, type) => {
    live = [viewOf(state({ phase }))];
    const { key } = await call('teams.run', { runId: 'run1' });
    expect((await call(name, { runId: 'run1', key })).ok).toBe(true);
    expect(deps.send).toHaveBeenCalledExactlyOnceWith('run1', { type });
  });

  it('refuses when the plan changed in the meantime', async () => {
    live = [viewOf(state({ phase: 'approval' }))];
    const { key } = await call('teams.run', { runId: 'run1' });
    live = [viewOf(state({ phase: 'approval', parallel: { max: 3, why: 'Now three.' } }))];
    expect(await call('teams.approve', { runId: 'run1', key })).toEqual({
      ok: false,
      message: 'The plan changed since you opened it. Look at it again.',
    });
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('refuses when there is nothing to decide any more', async () => {
    const key = decisionKey(state());
    expect((await call('teams.approve', { runId: 'run1', key })).message).toBe(
      'The plan is not waiting for you any more.',
    );
    expect((await call('teams.land', { runId: 'run1', key })).message).toBe(
      'There is nothing to land right now.',
    );
    await refused('teams.land', { runId: 'run1' });
    expect(deps.send).not.toHaveBeenCalled();
  });
});

describe('teams.setup', () => {
  it('offers the saved teams before the ready-made ones, and only open tasks', async () => {
    const setup = await call('teams.setup', { projectId: 'p1' });
    expect(setup.teams[0]).toEqual({
      id: 'mine',
      name: 'My team',
      description: team.description,
      members: 'Opus leads Sonnet ×2',
      notes: [expect.stringContaining('does not see 1 changed file (a.ts)')],
    });
    expect(setup.teams).toHaveLength(1 + TEAM_PRESETS.length);
    expect(setup).toMatchObject({
      teamId: 'mine',
      tasks: [{ id: 'T002', title: 'Open one', depends: ['T001'] }],
      testCommand: 'pnpm test',
      parallelBlocker: null,
      options: { headDecidesParallel: true, approvePlan: true, testFirst: true, autoLand: false },
    });
  });

  it('says why nothing can run in parallel', async () => {
    const worktreesBlocker = 'This project is not a git repository.';
    deps.prepare.mockResolvedValue({ ...PREPARED, worktreesBlocker });
    const setup = await call('teams.setup', { projectId: 'p1' });
    expect(setup.parallelBlocker).toBe(worktreesBlocker);
    // The team works in the folder itself then, where uncommitted work is there to see.
    expect(setup.teams[0].notes).toEqual([]);
  });

  it('refuses a project it does not have', async () => {
    await expect(call('teams.setup', { projectId: 'p9' })).rejects.toThrow(
      'That project is no longer in Runova.',
    );
  });
});

describe('teams.start', () => {
  const options = {
    headDecidesParallel: false,
    maxParallel: 2,
    approvePlan: true,
    testFirst: true,
    autoLand: false,
  };

  it('starts with the choices from the phone over what the computer last used', async () => {
    const input = { projectId: 'p1', goal: ' A shop ', teamId: 'mine', options };
    expect(await call('teams.start', input)).toEqual({
      ok: true,
      message: 'The team started.',
      runId: 'new1',
    });
    expect(deps.start).toHaveBeenCalledExactlyOnceWith({
      projectId: 'p1',
      goal: 'A shop',
      taskIds: null,
      team: expect.objectContaining({ id: 'mine' }),
      worktrees: true,
      options: expect.objectContaining({ ...options, testCommand: 'pnpm test' }),
    });
  });

  it('passes on why a team can not start', async () => {
    const error = 'A team is already working on this project.';
    deps.start.mockResolvedValue({ ok: false, error });
    const input = { projectId: 'p1', taskIds: ['T002'], teamId: team.id, options };
    expect(await call('teams.start', input)).toEqual({ ok: false, message: error });
  });

  it('never takes a command, a team or anything else made up on the phone', async () => {
    const input = { projectId: 'p1', goal: 'x', teamId: 'mine', options };
    await refused('teams.start', { ...input, options: { ...options, testCommand: 'calc' } });
    await refused('teams.start', { ...input, options: { ...options, setupCommand: 'calc' } });
    await refused('teams.start', { ...input, options: { ...options, maxParallel: 99 } });
    await refused('teams.start', { ...input, team });
    await refused('teams.start', { ...input, teamId: 'other' });
    await refused('teams.start', { ...input, goal: '', taskIds: [] });
    await refused('teams.start', { ...input, goal: undefined, taskIds: ['T1'] });
    expect(deps.start).not.toHaveBeenCalled();
  });
});

describe('against the real rules of a run', () => {
  beforeEach(() => {
    deps.send.mockImplementation((runId, action) => {
      live = live.map((view) =>
        view.state.id === runId
          ? viewOf(reduceOrchestration(view.state, action as never, NOW).state)
          : view,
      );
    });
  });
  const phase = () => live[0]?.state.phase;
  const run = { runId: 'run1' };

  it('approves a plan once', async () => {
    live = [viewOf(state({ phase: 'approval' }, [{}, {}]))];
    const { key, cards } = await call('teams.run', run);
    expect(cards[0].kind).toBe('plan');
    expect((await call('teams.approve', { ...run, key })).ok).toBe(true);
    expect(phase()).toBe('running');
    const again = await call('teams.approve', { ...run, key });
    expect(again).toEqual({ ok: false, message: 'The plan is not waiting for you any more.' });
  });

  it('pauses, refuses to pause twice, and goes on', async () => {
    expect((await call('teams.pause', run)).ok).toBe(true);
    expect((await call('teams.run', run)).can).toMatchObject({ pause: false, resume: true });
    expect((await call('teams.pause', run)).ok).toBe(false);
    expect((await call('teams.resume', run)).ok).toBe(true);
    expect((await call('teams.resume', run)).ok).toBe(false);
  });

  it('takes an answer and shows it in the talk', async () => {
    const asked = {
      id: 'Q1',
      taskId: 'T001',
      from: 'builder#1',
      fromName: 'Sonnet 1',
      to: 'user' as const,
      text: 'Which port?',
      options: [],
      why: '',
      askedAt: T0,
      answer: null,
      seen: false,
    };
    live = [viewOf(state({ questions: [asked] }))];
    expect((await call('teams.runs')).runs[0].waiting).toBe(1);
    await call('teams.answer', { ...run, questionId: 'Q1', text: '8080' });
    const shown = await call('teams.run', run);
    expect(shown.cards).toEqual([]);
    expect(shown.head.talk[0]).toMatchObject({ by: 'You', mine: true });
    // An answer can be changed later, but not one to a question nobody asked.
    expect((await call('teams.answer', { ...run, questionId: 'Q1', text: '9090' })).ok).toBe(true);
    expect((await call('teams.answer', { ...run, questionId: 'Q9', text: 'x' })).ok).toBe(false);
  });

  it('tries only a task again that is stuck, and sets one aside once', async () => {
    const stuck = { reason: 'blocked' as const, detail: 'No key.' };
    live = [viewOf(state({}, [{ stage: 'build', stuck }, { stage: 'build' }]))];
    expect((await call('teams.retry', { ...run, taskId: 'T002' })).ok).toBe(false);
    expect((await call('teams.retry', { ...run, taskId: 'T001', note: 'Use a fake.' })).ok).toBe(
      true,
    );
    expect((await call('teams.skip', { ...run, taskId: 'T002' })).ok).toBe(true);
    expect((await call('teams.skip', { ...run, taskId: 'T002' })).ok).toBe(false);
  });

  it('lands once, and stops for good', async () => {
    live = [viewOf(state({ phase: 'ready' }, [{ stage: 'done' }]))];
    const { key } = await call('teams.run', run);
    expect((await call('teams.land', { ...run, key })).ok).toBe(true);
    expect(phase()).toBe('landing');
    expect((await call('teams.land', { ...run, key })).ok).toBe(false);
    expect((await call('teams.stop', run)).ok).toBe(true);
    expect((await call('teams.stop', run)).message).toBe('That run is over.');
  });
});

describe('over the link', () => {
  const TEAMS = Object.keys(MANAGE_METHODS).filter((name) => name.startsWith('teams.'));

  async function ask(scopes: ManageScope[], name: string, params: unknown = { runId: 'run1' }) {
    const sent: string[] = [];
    let listener: (data: Buffer, isBinary: boolean) => void = () => undefined;
    const audit = vi.fn();
    const phone: ManagePhone = { key: 'k', name: 'Runova app', scopes };
    createManageSession({
      link: {
        bufferedAmount: 0,
        send: (data) => sent.push(String(data)),
        close: () => undefined,
        onMessage: (next) => {
          listener = next;
        },
        onClose: () => undefined,
      },
      phone,
      deviceName: 'Desk',
      methods: { calls: teamMethods(deps), streams: {} },
      audit,
    });
    listener(Buffer.from(JSON.stringify({ t: 'rpc-call', id: 1, m: name, p: params })), false);
    await vi.waitFor(() => expect(sent.some((text) => text.includes('rpc-result'))).toBe(true));
    const text = sent.find((one) => one.includes('rpc-result')) as string;
    return { answer: parseManageMessage(text), audit };
  }

  it.each(TEAMS)('%s is closed to a phone without the permission for tasks', async (name) => {
    const everythingElse: ManageScope[] = ['core', 'terminal', 'git', 'vault', 'deploy', 'control'];
    const { answer, audit } = await ask(everythingElse, name);
    expect(answer).toMatchObject({ ok: false, code: 'forbidden' });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'forbidden' }));
    expect(deps.send).not.toHaveBeenCalled();
    expect(deps.start).not.toHaveBeenCalled();
  });

  it('writes down what a phone did to a team, and not what it only read', async () => {
    const stop = await ask(['core', 'tasks'], 'teams.stop');
    expect(stop.answer).toMatchObject({ ok: true });
    expect(stop.audit).toHaveBeenCalledWith({
      phone: 'Runova app',
      method: 'teams.stop',
      risk: 'danger',
      outcome: 'ok',
    });
    const read = await ask(['core', 'tasks'], 'teams.run');
    expect(read.answer).toMatchObject({ ok: true });
    expect(read.audit).not.toHaveBeenCalled();
  });
});

/** What the phone's core reads in its own tests, so the two can not grow apart. */
const VECTORS = '../../../../../../packages/protocol/test-vectors/teams-v1.json';

it('gives what the shared examples hold', async () => {
  const one = { runId: 'run1' };
  const show = async (patch: Partial<OrchestrationState>, tasks?: Partial<OrchestratorTask>[]) => {
    live = [viewOf(state(patch, tasks))];
    return call('teams.run', one);
  };
  const question = {
    id: 'Q2',
    taskId: 'T001',
    from: 'builder#1',
    fromName: 'Sonnet 1',
    to: 'user' as const,
    text: 'Euros or dollars?',
    options: ['Euros', 'Dollars'],
    why: 'Only you know.',
    askedAt: T0 + 8 * MIN,
    answer: null,
    seen: false,
  };
  const asking = {
    questions: [question],
    messages: [{ id: 'M1', text: 'Hurry', at: T0 + 2 * MIN, seen: true, reply: 'Will do.' }],
    tokens: 132_796,
  };
  const waiting = { ...session, phase: 'needs-you' as const, started: false };
  const stuck = { reason: 'blocked' as const, detail: 'No key for the bank.' };
  const examples = {
    question: await show(asking),
    runs: await call('teams.runs'),
    task: await call('teams.task', { ...one, taskId: 'T001' }),
    log: await call('teams.log', {}),
    plan: await show({ phase: 'approval', parallel: { max: 2, why: 'No shared files.' } }, [
      {},
      {},
    ]),
    session: await show({}, [{ stage: 'tests', session: waiting }]),
    stuck: await show({}, [{ stage: 'build', stuck }]),
    paused: await show({ paused: { reason: 'tests-broken', detail: 'No pnpm.', at: T0 } }),
    ready: await show({ phase: 'ready', landError: 'Commit first.' }, [{ stage: 'done' }]),
    past: await call('teams.run', { runId: 'old1' }),
    people: await call('teams.people', {}),
    setup: await call('teams.setup', { projectId: 'p1' }),
    done: await call('teams.stop', one),
    refused: await call('teams.pause', { runId: 'old1' }),
    started: await call('teams.start', {
      projectId: 'p1',
      goal: 'A shop',
      teamId: 'mine',
      options: {
        headDecidesParallel: true,
        maxParallel: 3,
        approvePlan: true,
        testFirst: true,
        autoLand: false,
      },
    }),
  };
  await expect(`${JSON.stringify(examples, null, 1)}\n`).toMatchFileSnapshot(VECTORS);
});

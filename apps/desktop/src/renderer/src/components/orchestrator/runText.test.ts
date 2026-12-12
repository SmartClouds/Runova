import type { OrchestratorTask } from '@runova/core';
import { describe, expect, it } from 'vitest';
import {
  duration,
  inOrder,
  mergeRuns,
  runInfo,
  seatStatus,
  stageProgress,
  taskStatus,
} from './runText';
import { assigned, MIN, record, session, state, T0, view } from './testing/fixtures';

const question = {
  id: 'Q1',
  taskId: 'T001',
  from: 'builder#1',
  fromName: 'Sonnet 1',
  to: 'head' as const,
  text: 'Which port?',
  options: [],
  why: '',
  askedAt: T0,
  answer: null,
  seen: false,
};

describe('taskStatus', () => {
  it('says what a task waits for before what it is doing', () => {
    const run = state({
      tasks: [
        assigned('T001', { stage: 'build', session: session({ phase: 'idle' }) }),
        assigned('T002', { depends: ['T001'] }),
        assigned('T003', { stage: 'tests', session: session({ phase: 'needs-you' }) }),
        assigned('T004', { stage: 'review', stuck: { reason: 'review-rounds', detail: '' } }),
      ],
      questions: [question],
    });
    expect(run.tasks.map((task) => taskStatus(run, task).label)).toEqual([
      'Asks Opus',
      'After T001',
      'Needs you',
      'Stuck',
    ]);
    const passedOn = { ...run, questions: [{ ...question, to: 'user' as const }] };
    expect(taskStatus(passedOn, run.tasks[0] as OrchestratorTask).label).toBe('Asks you something');
  });

  it('does not say a stopped run is still at it', () => {
    const task = assigned('T001', { stage: 'build' });
    const run = state({ phase: 'stopped', tasks: [task] });
    expect(taskStatus(run, task)).toEqual({ label: 'Not finished', tone: 'neutral' });
  });
});

describe('stageProgress', () => {
  const states = (task: OrchestratorTask) => stageProgress(task).map((step) => step.state);

  it('shows what is behind a task', () => {
    const building = assigned('T001', { stage: 'check-green' });
    expect(states(building)).toEqual(['done', 'now', 'next', 'next']);
    const done = assigned('T001', { stage: 'done' });
    expect(states(done)).toEqual(['done', 'done', 'done', 'done']);
  });

  it('leaves out tests a task does not have', () => {
    const docs = assigned('T001', { stage: 'build' });
    if (docs.assignment) docs.assignment.testFirst = false;
    expect(states(docs)[0]).toBe('skipped');
  });
});

describe('seatStatus', () => {
  it('tells what each agent is at', () => {
    const run = state({
      tasks: [
        assigned('T001', { stage: 'tests', session: session() }),
        assigned('T002', {
          stage: 'review',
          job: { id: 'j', kind: 'review', seatId: 'head', startedAt: T0 },
        }),
      ],
    });
    expect(seatStatus(run, 'builder#1')).toMatchObject({
      text: 'Writing tests for T001',
      tabId: 'tab-1',
      live: true,
    });
    expect(seatStatus(run, 'builder#2').text).toBe('Free');
    expect(seatStatus(run, 'head').text).toBe('Reviewing T002');
    expect(seatStatus({ ...run, phase: 'complete' }, 'builder#1').text).toBe('');
  });
});

describe('runs', () => {
  it('lists each run once, the live ones first', () => {
    const live = view({ createdAt: T0 - 90 * MIN });
    const list = mergeRuns([live], [record(), record({ id: 'run1' })]);
    expect(list.map((run) => [run.id, run.over])).toEqual([
      ['run1', false],
      ['old1', true],
    ]);
  });

  it('does not call a run live that nothing is running', () => {
    expect(runInfo(record({ phase: 'running', endedAt: null }))).toMatchObject({
      over: true,
      status: { label: 'Not finished' },
    });
  });

  it('puts tasks after what they need, and gives up on a loop', () => {
    const item = (id: string, ...depends: string[]) => ({ id, depends });
    const order = inOrder([item('T003', 'T002'), item('T010'), item('T002', 'T010')]);
    expect(order.map((task) => task.id)).toEqual(['T010', 'T002', 'T003']);
    expect(inOrder([item('A', 'B'), item('B', 'A')])).toHaveLength(2);
  });
});

it('writes a duration the way a person says it', () => {
  expect([5_000, 12 * MIN, 60 * MIN, 135 * MIN].map(duration)).toEqual([
    'under a minute',
    '12 min',
    '1 h',
    '2 h 15 min',
  ]);
});

describe('the row of the user', () => {
  it('says what waits for them, and nothing while nothing does', () => {
    expect(seatStatus(state(), 'you').text).toBe('');
    expect(seatStatus(state({ phase: 'approval' }), 'you')).toMatchObject({
      text: '1 thing waits for you',
      tone: 'warning',
    });
  });
});

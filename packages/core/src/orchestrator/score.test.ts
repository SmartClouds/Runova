import { describe, expect, it } from 'vitest';
import { type ActivityActor, type ActivityEntry, RUNOVA_ACTOR, USER_ACTOR } from './activity.js';
import { MARK_LABELS, runScore, scoreScale, scoreTimes } from './score.js';
import { TEAM_PRESETS } from './team.js';
import { barText } from './text.js';
import type { AgentTeam } from './types.js';

const MIN = 60_000;
const team = TEAM_PRESETS[0] as AgentTeam;

const opus: ActivityActor = {
  kind: 'head',
  seatId: 'head',
  name: 'Opus',
  role: 'Head',
  cliId: 'claude-code',
  model: 'opus',
  effort: 'high',
};
const sonnet = (copy: number): ActivityActor => ({
  ...opus,
  kind: 'agent',
  seatId: `builder#${copy}`,
  name: `Sonnet ${copy}`,
  role: 'Builder',
  model: 'sonnet',
});

/** Entries written as `[minute, what]`, numbered in the order they are given. */
function log(...items: [number, Partial<ActivityEntry>][]): ActivityEntry[] {
  return items.map(([minute, patch], index) => ({
    id: `r1:${index + 1}`,
    runId: 'r1',
    projectId: 'p1',
    at: minute * MIN,
    taskId: 'T001',
    actor: RUNOVA_ACTOR,
    kind: 'work',
    summary: '',
    detail: '',
    stage: null,
    result: null,
    questionId: null,
    ...patch,
  }));
}

const one = sonnet(1);
const two = sonnet(2);
const work = (actor: ActivityActor, stage: string, result: string, taskId = 'T001') => ({
  actor,
  stage,
  result,
  taskId,
});

function row(score: ReturnType<typeof runScore>, id: string) {
  const found = score.rows.find((item) => item.id === id);
  if (!found) throw new Error(`no row ${id}`);
  return found;
}

const bars = (score: ReturnType<typeof runScore>, id: string) =>
  row(score, id).bars.map((bar) => [
    bar.taskId,
    bar.stage,
    bar.start / MIN,
    bar.end === null ? null : bar.end / MIN,
    bar.result,
  ]);

describe('runScore', () => {
  it('gives everyone on the team a row, the head first, also before anything happened', () => {
    const score = runScore([], team, { start: 5 * MIN, now: 6 * MIN, over: false });
    expect(score.rows.map((item) => item.name)).toEqual(['Opus', 'Sonnet 1', 'Sonnet 2']);
    expect(score.rows[1]?.pick).toBe('Claude Code, Sonnet 5.5, Medium');
    expect([score.start, score.end]).toEqual([5 * MIN, 6 * MIN]);
  });

  it('draws each stretch of work on the row of who did it, side by side', () => {
    const score = runScore(
      log(
        [0, work(one, 'tests', 'started')],
        [1, work(two, 'tests', 'started', 'T002')],
        [4, work(one, 'tests', 'finished')],
        [5, work(one, 'build', 'started')],
        [9, work(one, 'build', 'finished')],
        [10, { actor: opus, kind: 'review', stage: 'review', result: 'started' }],
        [12, { actor: opus, kind: 'review', stage: 'review', result: 'accept' }],
      ),
      team,
      { start: 0, now: 13 * MIN, over: false },
    );
    expect(bars(score, 'builder#1')).toEqual([
      ['T001', 'tests', 0, 4, 'finished'],
      ['T001', 'build', 5, 9, 'finished'],
    ]);
    expect(bars(score, 'builder#2')).toEqual([['T002', 'tests', 1, null, null]]);
    expect(bars(score, 'head')).toEqual([['T001', 'review', 10, 12, 'accept']]);
  });

  it('stops a bar while the agent waits for an answer and starts another when it goes on', () => {
    const score = runScore(
      log(
        [0, work(one, 'build', 'started')],
        [2, { actor: one, kind: 'question', questionId: 'Q1', summary: 'Which port?' }],
        [7, { actor: opus, kind: 'answer', questionId: 'Q1', summary: '8080' }],
        [7, work(one, 'build', 'resumed')],
        [9, work(one, 'build', 'finished')],
      ),
      team,
      { start: 0, now: 9 * MIN, over: false },
    );
    expect(bars(score, 'builder#1')).toEqual([
      ['T001', 'build', 0, 2, 'question'],
      ['T001', 'build', 7, 9, 'finished'],
    ]);
    expect(row(score, 'builder#1').marks).toEqual([
      expect.objectContaining({ kind: 'question', at: 2 * MIN, label: 'Which port?' }),
    ]);
    expect(row(score, 'head').marks).toEqual([expect.objectContaining({ kind: 'answer' })]);
  });

  it('puts test runs and the merge on the row of who worked on the task last', () => {
    const score = runScore(
      log(
        [0, work(one, 'tests', 'started')],
        [1, work(one, 'tests', 'finished')],
        [2, { kind: 'test', stage: 'tests', result: 'failed' }],
        [3, work(two, 'build', 'started')],
        [4, work(two, 'build', 'finished')],
        [5, { kind: 'test', stage: 'build', result: 'failed' }],
        [6, { kind: 'test', stage: 'build', result: 'passed' }],
        [7, { actor: opus, kind: 'review', stage: 'review', result: 'started' }],
        [8, { actor: opus, kind: 'review', stage: 'review', result: 'accept' }],
        [9, { kind: 'merge', result: 'done' }],
      ),
      team,
      { start: 0, now: 9 * MIN, over: true },
    );
    expect(row(score, 'builder#1').marks.map((mark) => mark.kind)).toEqual(['red']);
    // Failing is right for new tests, and a setback for finished code.
    expect(row(score, 'builder#2').marks.map((mark) => mark.kind)).toEqual([
      'setback',
      'green',
      'merged',
    ]);
  });

  it('marks a review that sent the work back, on the line of who reviewed it', () => {
    const review = { actor: opus, kind: 'review', stage: 'review' } as const;
    const score = runScore(
      log(
        [0, { ...review, result: 'started' }],
        [2, { ...review, result: 'changes', summary: 'An empty cart breaks it.' }],
        [4, { ...review, result: 'started' }],
        [5, { ...review, result: 'accept', summary: 'Good now.' }],
      ),
      team,
      { start: 0, now: 5 * MIN, over: true },
    );
    expect(row(score, 'head').bars.map((bar) => bar.result)).toEqual(['changes', 'accept']);
    expect(row(score, 'head').marks).toEqual([
      expect.objectContaining({ kind: 'setback', at: 2 * MIN, label: 'An empty cart breaks it.' }),
    ]);
  });

  it('gives the user a row once they did something, and draws a burst of decisions once', () => {
    const score = runScore(
      log(
        [0, { actor: opus, kind: 'assignment', summary: 'Sonnet builds T001.' }],
        [0, { actor: opus, kind: 'assignment', summary: 'Sonnet builds T002.', taskId: 'T002' }],
        [3, { actor: USER_ACTOR, kind: 'plan', summary: 'Approved the plan.', taskId: null }],
      ),
      team,
      { start: 0, now: 3 * MIN, over: false },
    );
    expect(score.rows.map((item) => item.id)).toEqual(['you', 'head', 'builder#1', 'builder#2']);
    expect(row(score, 'head').marks).toHaveLength(1);
    expect(row(score, 'head').marks[0]).toMatchObject({ kind: 'plan', count: 2 });
  });

  it('ends what was open when a session is lost, the run stops or the app was closed', () => {
    const lost = runScore(
      log(
        [0, work(one, 'build', 'started')],
        [2, { actor: one, kind: 'problem', summary: 'The session ended.' }],
        [3, work(one, 'build', 'started')],
      ),
      team,
      { start: 0, now: 5 * MIN, over: true },
    );
    expect(bars(lost, 'builder#1')).toEqual([
      ['T001', 'build', 0, 2, 'problem'],
      ['T001', 'build', 3, 5, null],
    ]);

    const closed = runScore(
      log(
        [0, work(one, 'build', 'started')],
        [4, { actor: opus, kind: 'message', taskId: null }],
        [600, { kind: 'problem', taskId: null, result: 'restart' }],
        [601, work(one, 'build', 'started')],
      ),
      team,
      { start: 0, now: 602 * MIN, over: false },
    );
    expect(bars(closed, 'builder#1')).toEqual([
      ['T001', 'build', 0, 4, null],
      ['T001', 'build', 601, null, null],
    ]);
  });

  it('keeps a row for an agent the team no longer has', () => {
    const gone = { ...one, seatId: 'old#1', name: 'Old hand' };
    const score = runScore(log([0, work(gone, 'build', 'started')]), team, {
      start: 0,
      now: MIN,
      over: false,
    });
    expect(score.rows.at(-1)).toMatchObject({ id: 'old#1', name: 'Old hand' });
  });
});

describe('scoreScale', () => {
  const scoreOf = (items: [number, Partial<ActivityEntry>][], now: number) =>
    runScore(log(...items), team, { start: 0, now: now * MIN, over: false });

  it('places a moment between the start and the end', () => {
    const scale = scoreScale(scoreOf([[0, work(one, 'build', 'started')]], 10));
    expect(scale.rests).toEqual([]);
    expect(scale.at(0)).toBe(0);
    expect(scale.at(5 * MIN)).toBeCloseTo(0.5);
    expect(scale.at(10 * MIN)).toBe(1);
    expect(scale.at(99 * MIN)).toBe(1);
  });

  it('folds a long stretch in which nobody worked', () => {
    const score = scoreOf(
      [
        [0, work(one, 'build', 'started')],
        [10, work(one, 'build', 'finished')],
        [610, work(one, 'build', 'started')],
        [620, work(one, 'build', 'finished')],
      ],
      620,
    );
    const { rests, at } = scoreScale(score);
    expect(rests.map((rest) => [rest.start / MIN, rest.end / MIN])).toEqual([[10, 610]]);
    const width = at(610 * MIN) - at(10 * MIN);
    expect(width).toBeGreaterThan(0);
    expect(width).toBeLessThan(0.1);
    expect(at(10 * MIN)).toBeCloseTo(1 - at(610 * MIN));
  });

  it('survives a run that has only just begun', () => {
    const scale = scoreScale(scoreOf([], 0));
    expect(scale.at(0)).toBe(0);
  });
});

describe('barText', () => {
  it('reads a stretch of work out loud', () => {
    const entries = log(
      [0, work(one, 'tests', 'started')],
      [12, work(one, 'tests', 'finished')],
      [13, { kind: 'review', actor: opus, result: 'started', stage: 'review' }],
    );
    const score = runScore(entries, team, { start: 0, now: 20 * MIN, over: false });
    const tests = row(score, 'builder#1');
    const review = row(score, 'head');
    expect(barText(tests, tests.bars[0], score.end)).toBe('Sonnet 1, tests T001, 12 min');
    expect(barText(review, review.bars[0], score.end)).toBe('Opus, reviewing T001, 7 min so far');
  });

  it('has a word for every kind of mark', () => {
    expect(Object.values(MARK_LABELS).every((label) => /^[A-Z]/.test(label))).toBe(true);
    expect(MARK_LABELS.red).toBe('New tests fail, as they should');
  });
});

describe('scoreTimes', () => {
  it('picks round times that do not touch, starting where the run does', () => {
    const start = Date.UTC(2026, 11, 13, 10, 3);
    const score = { start, end: start + 50 * MIN, rows: [] };
    const at = (time: number) => (time - start) / (50 * MIN);
    const times = scoreTimes(score, at);
    expect(times[0]).toBe(start);
    expect(times.length).toBeGreaterThan(3);
    expect(times.length).toBeLessThanOrEqual(7);
    for (const time of times.slice(1)) expect((time / MIN) % 5).toBe(0);
    for (let i = 1; i < times.length; i += 1) {
      expect(at(times[i]) - at(times[i - 1])).toBeGreaterThanOrEqual(0.09);
    }
  });

  it('copes with a run that has no length and one of many days', () => {
    expect(scoreTimes({ start: 5, end: 5, rows: [] }, () => 0)).toEqual([5]);
    const week = 7 * 24 * 60 * MIN;
    expect(scoreTimes({ start: 0, end: week, rows: [] }, (t) => t / week).length).toBeLessThan(10);
  });
});

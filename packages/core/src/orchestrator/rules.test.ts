import { describe, expect, it } from 'vitest';
import { parseHeadDecision } from './decision.js';
import { areasOverlap, decisionProblems } from './rules.js';
import { createOrchestration } from './runner.js';
import { TEAM_PRESETS } from './team.js';

describe('areasOverlap', () => {
  it('sees a shared file, a folder inside another, and a glob', () => {
    expect(areasOverlap(['src/api'], ['src/api/users.ts'])).toBe(true);
    expect(areasOverlap(['src/api/*.ts'], ['src/api/users.ts'])).toBe(true);
    expect(areasOverlap(['a.ts', 'src/ui'], ['docs', 'SRC\\ui\\button.tsx'])).toBe(true);
    expect(areasOverlap(['**/*.ts'], ['docs/a.md'])).toBe(true);
    expect(areasOverlap(['.'], ['docs'])).toBe(true);
  });

  it('keeps neighbours apart, even with names that start the same', () => {
    expect(areasOverlap(['src/api'], ['src/ui'])).toBe(false);
    expect(areasOverlap(['src/api'], ['src/api-client'])).toBe(false);
    expect(areasOverlap(['./src/a/'], ['/src/b'])).toBe(false);
  });

  it('treats a task that names nothing as touching everything', () => {
    expect(areasOverlap([], ['src'])).toBe(true);
    expect(areasOverlap(['src'], [])).toBe(true);
  });
});

describe('decisionProblems', () => {
  const state = createOrchestration({
    id: 'r1',
    projectId: 'p1',
    title: 'Run',
    goal: null,
    docsFolder: 'docs',
    team: TEAM_PRESETS[2],
    lanes: true,
    tasks: [
      { id: 'T001', title: 'One', file: 'T001.md', depends: [] },
      { id: 'T002', title: 'Two', file: 'T002.md', depends: [] },
    ],
    now: 1,
  });
  state.tasks[0].stage = 'build';

  function problems(answer: object, agenda: { questions?: string[]; stuck?: string[] } = {}) {
    const parsed = parseHeadDecision(JSON.stringify(answer));
    if (!parsed.ok) throw new Error(parsed.error);
    return decisionProblems(state, parsed.decision, {
      tasks: [],
      questions: agenda.questions ?? [],
      stuck: agenda.stuck ?? [],
      messages: 0,
    });
  }

  it('names what is not there: a task, a question, an agent', () => {
    expect(
      problems({
        tasks: [{ id: 'T009', build: 'builder' }],
        answers: [{ question: 'Q7', answer: 'Yes' }],
        actions: [{ type: 'retry', task: 'T008' }],
      }),
    ).toEqual([
      'T009 is not a task of this run.',
      'There is no question Q7.',
      'T008 is not a task of this run.',
    ]);
    expect(problems({ tasks: [{ id: 'T002', tests: 'tester', build: 'ghost' }] })).toEqual([
      'T002 names ghost for build, who is not on the team.',
      'T002 has nobody for review.',
    ]);
  });

  it('leaves work that is under way alone, and open questions open', () => {
    expect(problems({ tasks: [{ id: 'T001', build: 'builder' }] })[0]).toContain('under way');
    expect(problems({}, { questions: ['Q1'] })).toEqual(['Answer or escalate Q1.']);
  });

  it('allows each action only where it makes sense, with a reason', () => {
    const action = (type: string, note = 'Because.', task = 'T001') =>
      problems({ actions: [{ type, task, note }] });
    expect(action('reopen')).toEqual(['T001 is not finished, so there is nothing to reopen.']);
    expect(action('retry')).toEqual(['T001 is not waiting on you, so retry does not apply.']);
    expect(action('block', '')).toEqual(['Say why you chose block for T001.']);
    expect(action('block')).toEqual([]);

    state.tasks[0].stuck = { reason: 'tests-failing', detail: '' };
    expect(action('accept')[0]).toContain('can not be accepted');
    expect(action('skip-tests')[0]).toContain('not stuck on its tests');
    expect(action('retry', '')).toEqual([]);
    state.tasks[0].stuck = null;
  });
});

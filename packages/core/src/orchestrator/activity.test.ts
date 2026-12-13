import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_FILTERS,
  ACTIVITY_KINDS,
  type ActivityActor,
  type ActivityEntry,
  filterKinds,
  RUNOVA_ACTOR,
  renderActivityMarkdown,
  taskStory,
  USER_ACTOR,
} from './activity.js';

const T0 = Date.UTC(2026, 11, 13, 10);
const opus: ActivityActor = {
  kind: 'head',
  seatId: 'head',
  name: 'Opus',
  role: 'Head',
  cliId: 'claude-code',
  model: 'opus',
  effort: 'high',
};
const sonnet: ActivityActor = {
  ...opus,
  kind: 'agent',
  seatId: 'builder#1',
  name: 'Sonnet 1',
  role: 'Builder',
  model: 'sonnet',
  effort: null,
};

let no = 0;
function entry(patch: Partial<ActivityEntry>): ActivityEntry {
  no += 1;
  return {
    id: `r1:${no}`,
    runId: 'r1',
    projectId: 'p1',
    at: T0 + no,
    taskId: 'T001',
    actor: RUNOVA_ACTOR,
    kind: 'work',
    summary: '',
    detail: '',
    stage: null,
    result: null,
    questionId: null,
    ...patch,
  };
}

const history = [
  entry({ kind: 'assignment', actor: opus, summary: 'Sonnet builds it.' }),
  entry({ kind: 'work', actor: sonnet, stage: 'tests', result: 'started' }),
  entry({ kind: 'question', actor: sonnet, questionId: 'Q1', detail: 'Which port?' }),
  entry({ kind: 'answer', actor: opus, questionId: 'Q1', detail: '8080' }),
  entry({ kind: 'correction', actor: USER_ACTOR, questionId: 'Q1', detail: 'No, 9090' }),
  entry({ kind: 'work', actor: sonnet, stage: 'tests', result: 'finished' }),
  entry({ kind: 'work', actor: sonnet, stage: 'build', result: 'finished' }),
  entry({ kind: 'decision', actor: sonnet, summary: 'Used a map', detail: 'Lookups are hot' }),
  entry({ kind: 'review', actor: opus, result: 'started' }),
  entry({ kind: 'review', actor: opus, result: 'changes', summary: 'Missing a check' }),
  entry({ kind: 'review', actor: opus, result: 'accept', summary: 'Good' }),
  entry({ kind: 'merge', result: 'conflict' }),
  entry({ kind: 'merge', result: 'done' }),
  entry({ kind: 'work', actor: sonnet, stage: 'build', taskId: 'T002' }),
];

describe('taskStory', () => {
  it('answers who planned, tested, built, asked, answered, reviewed and when it merged', () => {
    const story = taskStory(history, 'T001');
    expect(story.plannedBy).toEqual({
      name: 'Opus',
      kind: 'head',
      pick: 'Claude Code, Opus 5.5, High',
    });
    expect(story.testsBy.map((by) => by.name)).toEqual(['Sonnet 1']);
    expect(story.builtBy).toHaveLength(1);
    expect(story.questions).toEqual([
      expect.objectContaining({
        id: 'Q1',
        text: 'Which port?',
        answers: [
          expect.objectContaining({ text: '8080', correction: false }),
          expect.objectContaining({ text: 'No, 9090', correction: true, by: expect.anything() }),
        ],
      }),
    ]);
    expect(story.reviews.map((review) => review.result)).toEqual(['changes', 'accept']);
    expect(story.decisions[0]).toMatchObject({ text: 'Used a map', why: 'Lookups are hot' });
    expect(story.mergedAt).toBe(history[12].at);
  });

  it('puts entries of the same millisecond in the order they were written', () => {
    const at = T0;
    const story = taskStory(
      [
        entry({ id: 'r1:10', at, kind: 'answer', questionId: 'Q9', detail: 'yes' }),
        entry({ id: 'r1:9', at, kind: 'question', questionId: 'Q9', detail: 'ok?' }),
      ],
      'T001',
    );
    expect(story.questions[0].answers).toHaveLength(1);
  });
});

describe('renderActivityMarkdown', () => {
  it('writes each story and then the timeline', () => {
    const text = renderActivityMarkdown({
      title: 'Add the parser',
      entries: history,
      taskTitles: { T001: 'Parse\nit' },
    });
    expect(text).toContain('# Add the parser');
    expect(text).toContain('## T001 Parse it');
    expect(text).toContain('- Planned by: Opus (Claude Code, Opus 5.5, High)');
    expect(text).toContain('- Q1, asked by Sonnet 1 (Claude Code, Sonnet 5.5): Which port?');
    expect(text).toContain('  - Corrected by You: No, 9090');
    expect(text).toContain(
      '- Reviewed by: Opus (Claude Code, Opus 5.5, High), sent back: Missing a check',
    );
    expect(text).toContain('## Timeline');
    expect(text).toContain('> Lookups are hot');
  });
});

describe('the filters of the log', () => {
  it('cover every kind but the run itself, each once', () => {
    const covered = Object.values(ACTIVITY_FILTERS).flatMap((filter) => [...filter.kinds]);
    expect(covered.toSorted()).toEqual(ACTIVITY_KINDS.filter((kind) => kind !== 'run').toSorted());
    expect(filterKinds('all')).toEqual([]);
    expect(filterKinds('questions')).toContain('correction');
  });
});

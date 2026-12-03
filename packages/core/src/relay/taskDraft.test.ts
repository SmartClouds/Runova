import { describe, expect, it } from 'vitest';
import {
  buildTaskDraftPrompt,
  parseTaskDraft,
  type TaskDraftContext,
  type TaskDraftFields,
} from './taskDraft.js';

const context: TaskDraftContext = {
  milestones: [
    { id: 'M001', title: 'Foundation green' },
    { id: 'M003', title: 'Public site parity' },
  ],
  tasks: [
    { id: 'T001', title: 'Import charts' },
    { id: 'T002', title: 'Ward view' },
  ],
  labels: ['api', 'ui'],
  agents: ['claude-code', 'codex-cli'],
};

const empty: TaskDraftFields = {
  title: '',
  priority: null,
  size: null,
  milestone: null,
  labels: [],
  depends: [],
  agent: null,
  due: null,
  spec: '## Goal\n\n\n\n## Scope\n\n',
};

function answer(fields: Record<string, unknown>): string {
  return JSON.stringify(fields);
}

describe('buildTaskDraftPrompt', () => {
  const prompt = buildTaskDraftPrompt({
    request: 'Add CSV export to the reports page, high priority',
    current: { ...empty, title: 'Export', labels: ['csv'] },
    today: '2026-12-03',
    ...context,
  });

  it('carries the request and the form as it is now', () => {
    expect(prompt).toContain('Add CSV export to the reports page, high priority');
    expect(prompt).toContain('"title": "Export"');
    expect(prompt).toContain('"labels": [\n    "csv"\n  ]');
  });

  it('lists the milestones, tasks, labels and agents it may pick from', () => {
    expect(prompt).toContain('M001 Foundation green');
    expect(prompt).toContain('M003 Public site parity');
    expect(prompt).toContain('T002 Ward view');
    expect(prompt).toContain('api, ui');
    expect(prompt).toContain('claude-code, codex-cli');
    expect(prompt).toContain('2026-12-03');
  });

  it('asks for one JSON object and nothing else, written in English', () => {
    expect(prompt).toMatch(/do not use any tools/i);
    expect(prompt).toMatch(/single JSON object/i);
    expect(prompt).toMatch(/English/);
    for (const key of [
      'title',
      'priority',
      'size',
      'milestone',
      'depends',
      'agent',
      'due',
      'spec',
    ]) {
      expect(prompt).toContain(`"${key}"`);
    }
  });

  it('says when the board has nothing to pick from', () => {
    const bare = buildTaskDraftPrompt({
      request: 'x',
      current: empty,
      today: '2026-12-03',
      milestones: [],
      tasks: [],
      labels: [],
      agents: [],
    });
    expect(bare).toContain('Milestones: none');
    expect(bare).toContain('Existing tasks: none');
  });
});

describe('parseTaskDraft', () => {
  it('reads a plain answer', () => {
    const result = parseTaskDraft(
      answer({
        title: 'Export reports as CSV',
        priority: 'p1',
        size: 'm',
        milestone: 'M003',
        labels: ['csv', 'reports'],
        depends: ['T001'],
        agent: 'claude-code',
        due: '2026-12-20',
        spec: '## Goal\n\nUsers can download reports.',
      }),
      context,
    );
    expect(result).toEqual({
      ok: true,
      draft: {
        title: 'Export reports as CSV',
        priority: 'p1',
        size: 'm',
        milestone: 'M003',
        labels: ['csv', 'reports'],
        depends: ['T001'],
        agent: 'claude-code',
        due: '2026-12-20',
        spec: '## Goal\n\nUsers can download reports.',
      },
    });
  });

  it('reads an answer wrapped in a fence and a sentence', () => {
    const result = parseTaskDraft(
      `Here is the task:\n\`\`\`json\n${answer({ title: 'Fenced' })}\n\`\`\`\nDone.`,
      context,
    );
    expect(result.ok && result.draft.title).toBe('Fenced');
  });

  it('takes loose words for priority and size', () => {
    const result = parseTaskDraft(answer({ title: 'T', priority: 'High', size: 'Large' }), context);
    expect(result.ok && [result.draft.priority, result.draft.size]).toEqual(['p1', 'l']);
  });

  it('drops a milestone, dependency or agent the board does not have', () => {
    const result = parseTaskDraft(
      answer({
        title: 'T',
        milestone: 'm009',
        depends: 't002, T404',
        agent: 'made-up-cli',
        priority: 'urgent-ish',
      }),
      context,
    );
    expect(result.ok && result.draft).toMatchObject({
      milestone: null,
      depends: ['T002'],
      agent: null,
      priority: null,
    });
  });

  it('matches a milestone written in lower case', () => {
    const result = parseTaskDraft(answer({ title: 'T', milestone: 'm001' }), context);
    expect(result.ok && result.draft.milestone).toBe('M001');
  });

  it('keeps only a due date written as YYYY-MM-DD', () => {
    const good = parseTaskDraft(answer({ title: 'T', due: '2027-01-05' }), context);
    const bad = parseTaskDraft(answer({ title: 'T', due: 'next Friday' }), context);
    expect(good.ok && good.draft.due).toBe('2027-01-05');
    expect(bad.ok && bad.draft.due).toBeNull();
  });

  it('fills what the answer leaves out with nothing', () => {
    const result = parseTaskDraft(answer({ title: 'Only a title' }), context);
    expect(result.ok && result.draft).toEqual({
      title: 'Only a title',
      priority: null,
      size: null,
      milestone: null,
      labels: [],
      depends: [],
      agent: null,
      due: null,
      spec: '',
    });
  });

  it('trims labels and the title to what a task file takes', () => {
    const labels = Array.from({ length: 40 }, (_, index) => `label-${index}-${'x'.repeat(80)}`);
    const result = parseTaskDraft(
      answer({ title: 'y'.repeat(400), labels: [...labels, '  ', 'ui', 'ui'] }),
      context,
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.draft.title).toHaveLength(300);
    expect(result.draft.labels).toHaveLength(30);
    expect(result.draft.labels.every((label) => label.length <= 60)).toBe(true);
  });

  it('takes labels given as one comma separated string, without repeats', () => {
    const result = parseTaskDraft(answer({ title: 'T', labels: 'api, ui, api' }), context);
    expect(result.ok && result.draft.labels).toEqual(['api', 'ui']);
  });

  it('fails when there is no JSON, bad JSON or no title', () => {
    expect(parseTaskDraft('I could not do that.', context)).toEqual({
      ok: false,
      error: 'The answer had no JSON task in it.',
    });
    expect(parseTaskDraft('{ title: oops }', context)).toEqual({
      ok: false,
      error: 'The answer had JSON in it that could not be read.',
    });
    expect(parseTaskDraft(answer({ title: '  ', priority: 'p1' }), context)).toEqual({
      ok: false,
      error: 'The answer gave the task no title.',
    });
  });
});

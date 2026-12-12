import { describe, expect, it } from 'vitest';
import { parseReport, REPORT_LIMIT, REPORT_TEMPLATE, renderReport } from './report.js';

describe('parseReport', () => {
  it('reads the outcome, the summary, the decisions and the body', () => {
    const report = parseReport(
      [
        '---',
        'outcome: done',
        'summary: Added the parser and its tests.',
        '---',
        '',
        '## What I did',
        'Wrote `parse.ts`.',
        '',
        '## Decisions',
        '- Kept the old format: callers still send it',
        '- Plain one',
        '',
        '## Next step',
        'Nothing left.',
      ].join('\n'),
    );
    expect(report).toEqual({
      outcome: 'done',
      summary: 'Added the parser and its tests.',
      question: '',
      options: [],
      decisions: [
        { title: 'Kept the old format', why: 'callers still send it' },
        { title: 'Plain one', why: '' },
      ],
      body: expect.stringContaining('Wrote `parse.ts`.'),
    });
  });

  it('reads a question with its options', () => {
    const report = parseReport(
      '---\noutcome: question\nsummary: Need a choice\n---\n## Question\nWhich database?\n\nOptions:\n- SQLite\n- Postgres\n',
    );
    expect(report).toMatchObject({
      outcome: 'question',
      question: 'Which database?',
      options: ['SQLite', 'Postgres'],
    });
  });

  it('takes the summary as the question when the section is missing', () => {
    expect(parseReport('---\noutcome: question\nsummary: Which port?\n---\n')).toMatchObject({
      outcome: 'question',
      question: 'Which port?',
    });
  });

  it('accepts loose spelling of an outcome', () => {
    const outcome = (value: string) => parseReport(`---\noutcome: ${value}\n---\n`)?.outcome;
    expect(outcome('Tests ready')).toBe('tests-ready');
    expect(outcome('tests_ready')).toBe('tests-ready');
    expect(outcome('DONE')).toBe('done');
    expect(outcome('"blocked"')).toBe('blocked');
  });

  it('is null without an outcome it knows, so the agent is asked again', () => {
    expect(parseReport('')).toBeNull();
    expect(parseReport('all done!')).toBeNull();
    expect(parseReport('---\noutcome: maybe\n---\n')).toBeNull();
    expect(parseReport(REPORT_TEMPLATE)).toBeNull();
  });

  it('keeps a summary YAML would refuse', () => {
    expect(
      parseReport('\r\n---\r\noutcome: done\r\nsummary: Fixed: the "bug" # 4\r\n---\r\n'),
    ).toMatchObject({ outcome: 'done', summary: 'Fixed: the "bug" # 4' });
  });

  it('cuts a body that is far too long', () => {
    const report = parseReport(`---\noutcome: done\n---\n${'x'.repeat(REPORT_LIMIT * 2)}`);
    expect(report?.body.length).toBe(REPORT_LIMIT);
  });
});

describe('renderReport', () => {
  it('writes what parseReport reads', () => {
    const text = renderReport({
      outcome: 'question',
      summary: 'Two lines\n---\noutcome: done',
      details: 'Looked at it.\n## Question\nNot this one',
      decisions: [
        { title: 'Use a map', why: 'Lookups\nby key' },
        { title: 'Plain', why: '' },
      ],
      question: 'Map or list?',
      options: ['Map', ' ', 'List'],
    });
    expect(parseReport(text)).toMatchObject({
      outcome: 'question',
      summary: 'Two lines --- outcome: done',
      question: 'Map or list?',
      options: ['Map', 'List'],
      decisions: [
        { title: 'Use a map', why: 'Lookups by key' },
        { title: 'Plain', why: '' },
      ],
    });
  });

  it('leaves out the sections with nothing in them', () => {
    expect(renderReport({ outcome: 'done', summary: 'Built it.' })).toBe(
      '---\noutcome: done\nsummary: Built it.\n---\n\n\n',
    );
  });
});

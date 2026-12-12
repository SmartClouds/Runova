import { describe, expect, it } from 'vitest';
import {
  HEAD_DECISION_SHAPE,
  parseHeadDecision,
  parseReviewVerdict,
  REVIEW_VERDICT_SHAPE,
} from './decision.js';

function decision(value: unknown) {
  const result = parseHeadDecision(typeof value === 'string' ? value : JSON.stringify(value));
  if (!result.ok) throw new Error(result.error);
  return result.decision;
}

describe('parseHeadDecision', () => {
  it('reads its own example', () => {
    const parsed = decision(HEAD_DECISION_SHAPE);
    expect(parsed.parallel).toEqual({ max: 2, why: expect.any(String) });
    expect(parsed.tasks[0]).toMatchObject({
      id: 'T001',
      areas: ['src/api', 'src/shared/types.ts'],
    });
    expect(parsed.actions[0].type).toBe('retry');
  });

  it('finds the JSON inside a fence and a sentence', () => {
    expect(decision('Here you go:\n```json\n{"summary":"ok"}\n```\nBye').summary).toBe('ok');
  });

  it('fills in what is missing and keeps the good entries of a list', () => {
    const parsed = decision({
      tasks: [{ id: ' t001 ', build: 'builder' }, { build: 'x' }, 'nonsense'],
      actions: [
        { type: 'Skip tests', task: 't002' },
        { type: 'explode', task: 'T003' },
      ],
      answers: [{ question: 'q1', answer: '' }],
      parallel: 'yes',
    });
    expect(parsed.tasks).toEqual([
      {
        id: 'T001',
        tests: null,
        build: 'builder',
        review: null,
        areas: [],
        testFirst: true,
        why: '',
      },
    ]);
    expect(parsed.actions).toEqual([{ type: 'skip-tests', task: 'T002', note: '' }]);
    expect(parsed.answers).toEqual([]);
    expect(parsed.parallel).toBeNull();
    expect(parsed.reply).toBe('');
  });

  it('reads "none" as nobody and one area given as a string', () => {
    const parsed = decision({ tasks: [{ id: 'T1', tests: 'none', build: 'b', areas: 'src' }] });
    expect(parsed.tasks[0]).toMatchObject({ tests: null, areas: ['src'] });
  });

  it('says what is wrong with an answer that has no usable JSON', () => {
    expect(parseHeadDecision('I think we should start.')).toEqual({
      ok: false,
      error: 'The answer had no JSON in it.',
    });
    expect(parseHeadDecision('{ "summary": }').ok).toBe(false);
  });
});

describe('parseReviewVerdict', () => {
  const verdict = (value: unknown) => parseReviewVerdict(JSON.stringify(value));

  it('reads an accept and a list of changes', () => {
    expect(verdict({ verdict: 'Accepted', summary: 'Good' })).toEqual({
      ok: true,
      verdict: { accepted: true, summary: 'Good', notes: [] },
    });
    expect(
      verdict({
        verdict: 'request_changes',
        summary: 'Close',
        notes: [{ file: 'a.ts', line: '4', note: 'Off by one' }, { file: 'b.ts' }],
      }),
    ).toEqual({
      ok: true,
      verdict: {
        accepted: false,
        summary: 'Close',
        notes: [{ file: 'a.ts', line: 4, note: 'Off by one' }],
      },
    });
  });

  it('never takes an unclear verdict as a yes', () => {
    expect(verdict({ verdict: 'accept with changes' }).ok).toBe(false);
    expect(verdict({ verdict: 'not approved' }).ok).toBe(false);
    expect(verdict({ summary: 'fine' }).ok).toBe(false);
    expect(parseReviewVerdict('Looks good to me').ok).toBe(false);
    expect(parseReviewVerdict(REVIEW_VERDICT_SHAPE).ok).toBe(false);
  });
});

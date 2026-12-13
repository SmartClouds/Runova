import { TEAM_PRESETS } from '@runova/core';
import { describe, expect, it } from 'vitest';
import { actionSchema, activitySchema, runIdSchema, scopeSchema, startSchema } from './input';

/** The one gate for what a window or a phone asks of a team. */

const bad = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown) =>
  expect(schema.safeParse(value).success, JSON.stringify(value)).toBe(false);

describe('what a user can do to a run', () => {
  it.each([
    { type: 'planApproved' },
    { type: 'planRejected', note: 'Less.' },
    { type: 'userAnswered', questionId: 'Q1', text: 'Yes' },
    { type: 'userMessage', text: 'Hurry' },
    { type: 'userRetried', taskId: 'T001', note: '' },
    { type: 'userSkipped', taskId: 'T001' },
    { type: 'pause' },
    { type: 'resume', withoutTests: true },
    { type: 'stop' },
    { type: 'land' },
  ])('takes $type', (action) => {
    expect(actionSchema.parse(action)).toEqual(action);
  });

  it('refuses what only the driver may say, and anything extra', () => {
    for (const type of [
      'headAnswered',
      'reviewed',
      'merged',
      'testsRan',
      'landed',
      'appRestarted',
    ]) {
      bad(actionSchema, { type });
    }
    bad(actionSchema, { type: 'land', force: true });
    bad(actionSchema, { type: 'userAnswered', questionId: 'Q1; DROP TABLE activity', text: 'x' });
    bad(actionSchema, { type: 'userMessage', text: '   ' });
    bad(actionSchema, { type: 'userMessage', text: 'x'.repeat(20_001) });
    bad(actionSchema, { type: 'userSkipped', taskId: '../T001' });
    bad(actionSchema, null);
  });
});

describe('ids and searches', () => {
  it('never lets a path or a quote through as a run id', () => {
    expect(runIdSchema.parse('f6d852a4')).toBe('f6d852a4');
    for (const id of ['../x', 'a/b', "x' OR '1'='1", '', 'x'.repeat(65), 7]) bad(runIdSchema, id);
  });

  it('keeps search text as it is and checks everything around it', () => {
    const text = "'; DROP TABLE activity; -- 100%_done";
    expect(activitySchema.parse({ text, limit: 50 })).toEqual({ text, limit: 50 });
    bad(activitySchema, { text: 'x'.repeat(501) });
    bad(activitySchema, { limit: 501 });
    bad(activitySchema, { kinds: ['work', 'anything'] });
    bad(activitySchema, { before: -1 });
    bad(activitySchema, { order: 'seq; DROP TABLE activity' });
    bad(scopeSchema, { runId: 'a b' });
  });
});

it('starts only with a whole team and checked options', () => {
  const input = { projectId: 'p1', goal: 'A shop', team: TEAM_PRESETS[0], worktrees: true };
  expect(startSchema.safeParse(input).success).toBe(true);
  bad(startSchema, { ...input, team: 'opus-sonnet' });
  bad(startSchema, { ...input, taskIds: ['T1'] });
  bad(startSchema, { ...input, options: { maxParallel: 99 } });
  bad(startSchema, { ...input, options: { shell: 'calc' } });
});

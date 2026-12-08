import { describe, expect, it } from 'vitest';

import {
  checkLadder,
  DEFAULT_LOOKBACK_DAYS,
  DEFAULT_STEPS,
  FOR_GOOD,
  forgiveText,
  heldFor,
  ladderInBrief,
  ladderSentences,
  letInText,
  lookbackOf,
  minutesText,
  offenceText,
  ordinal,
  sshLadderNote,
  sshStep,
  stepsOf,
  stepText,
} from './blockLadder';

describe('ordinal', () => {
  it.each([
    [1, '1st'],
    [2, '2nd'],
    [3, '3rd'],
    [4, '4th'],
    [11, '11th'],
    [12, '12th'],
    [13, '13th'],
    [21, '21st'],
    [22, '22nd'],
    [23, '23rd'],
    [101, '101st'],
    [111, '111th'],
  ])('%i is %s', (n, text) => {
    expect(ordinal(n)).toBe(text);
  });

  it('says which time an offence is', () => {
    expect(offenceText(3)).toBe('3rd time');
  });
});

describe('stepText', () => {
  it('says a length the way a person does, or for good', () => {
    expect(stepText(45)).toBe('45 minutes');
    expect(stepText(60)).toBe('1 hour');
    expect(stepText(120)).toBe('2 hours');
    expect(stepText(1440)).toBe('1 day');
    expect(stepText(10080)).toBe('7 days');
    expect(stepText(FOR_GOOD)).toBe('for good');
    expect(minutesText(90)).toBe('90 minutes');
  });
});

describe('stepsOf and lookbackOf', () => {
  it('reads the ladder, or one step of the minutes from a core before it', () => {
    expect(stepsOf({ minutes: 30, steps: [30, 60] })).toEqual([30, 60]);
    expect(stepsOf({ minutes: 30 })).toEqual([30]);
    expect(stepsOf({ minutes: 30, steps: [] })).toEqual([30]);
    expect(lookbackOf({ lookbackDays: 7 })).toBe(7);
    expect(lookbackOf({})).toBe(DEFAULT_LOOKBACK_DAYS);
    expect(DEFAULT_STEPS).toEqual([60, 1440, 10080]);
  });
});

describe('ladderSentences', () => {
  it('explains the default ladder step by step', () => {
    expect(ladderSentences([60, 1440, 10080], 30)).toEqual([
      'A first offence is blocked for 1 hour.',
      'A second offence within 30 days is blocked for 1 day.',
      'A third offence within 30 days, and every one after it, is blocked for 7 days.',
    ]);
  });

  it('says for good on a permanent last step and counts one day in the singular', () => {
    expect(ladderSentences([60, FOR_GOOD], 1)).toEqual([
      'A first offence is blocked for 1 hour.',
      'A second offence within 1 day, and every one after it, is blocked for good.',
    ]);
  });

  it('has one sentence for a single step', () => {
    expect(ladderSentences([30], 30)).toEqual(['Every offence is blocked for 30 minutes.']);
    expect(ladderSentences([FOR_GOOD], 30)).toEqual(['Every offence is blocked for good.']);
  });

  it('counts past the tenth with numbers', () => {
    const steps = Array.from({ length: 12 }, (_, i) => (i + 1) * 60);
    expect(ladderSentences(steps, 30)[10]).toBe(
      'An 11th offence within 30 days is blocked for 11 hours.',
    );
  });
});

describe('ladderInBrief', () => {
  it('names the steps in one line', () => {
    expect(ladderInBrief([60, 1440, 10080])).toBe('1 hour, then 1 day, then 7 days');
    expect(ladderInBrief([60, FOR_GOOD])).toBe('1 hour, then for good');
    expect(ladderInBrief([30])).toBe('30 minutes every time');
    expect(ladderInBrief([FOR_GOOD])).toBe('for good');
  });
});

describe('what letting in and forgiving do', () => {
  const ladder = { steps: [60, 1440, 10080], lookbackDays: 30 };

  it('says the count stays when the address is just let in', () => {
    expect(letInText(3, ladder)).toBe(
      'Its earlier blocks still count. If it attacks again within 30 days, that is its 4th time and it is blocked for 7 days.',
    );
    expect(letInText(1, { steps: [60, 0], lookbackDays: 1 })).toBe(
      'Its earlier blocks still count. If it attacks again within 1 day, that is its 2nd time and it is blocked for good.',
    );
    expect(letInText(2)).toBe(
      'Its earlier blocks still count. If it attacks again, that is its 3rd time.',
    );
  });

  it('says the count starts over when it is forgiven', () => {
    expect(forgiveText(ladder)).toBe(
      'Its earlier blocks are forgotten. If it attacks again, that is its 1st time and it is blocked for 1 hour.',
    );
    expect(forgiveText()).toBe(
      'Its earlier blocks are forgotten. If it attacks again, that is its 1st time.',
    );
  });

  it('caps an SSH block at 30 days', () => {
    expect(sshStep(60)).toBe(60);
    expect(sshStep(FOR_GOOD)).toBe(43_200);
    expect(sshStep(50_000)).toBe(43_200);
    expect(letInText(2, { ...ladder, steps: [60, 1440, FOR_GOOD] }, sshStep)).toContain(
      'blocked for 30 days.',
    );
  });

  it('says how long an earlier block held', () => {
    expect(heldFor({ startedAtUnixMs: 0, endedAtUnixMs: 3_600_000 })).toBe('1 hour');
    expect(heldFor({ startedAtUnixMs: 0, endedAtUnixMs: 20 * 60_000 + 10_000 })).toBe('20 minutes');
    expect(heldFor({ startedAtUnixMs: 0 })).toBe('for good');
  });
});

describe('sshLadderNote', () => {
  it('says when a step is longer than an SSH block can be', () => {
    expect(sshLadderNote([60, 1440, 10080])).toBeNull();
    expect(sshLadderNote([60, FOR_GOOD])).toBe(
      'SSH blocks last at most 30 days, so a longer step blocks SSH for 30 days.',
    );
    expect(sshLadderNote([60, 50_000])).not.toBeNull();
  });
});

describe('checkLadder', () => {
  it('passes a good ladder', () => {
    expect(checkLadder([60, 1440, 10080, FOR_GOOD], 30)).toEqual([]);
    expect(checkLadder([60, 60], 365)).toEqual([]);
  });

  it.each([
    [[], 30, 'Add at least one step.'],
    [Array.from({ length: 11 }, () => 60), 30, 'Use at most 10 steps.'],
    [[FOR_GOOD, 60], 30, 'Only the last step can block for good.'],
    [[1440, 60], 30, 'Each step must be at least as long as the one before.'],
    [[1.5], 30, 'Each step lasts 1 to 525600 minutes (a year), or for good.'],
    [[525_601], 30, 'Each step lasts 1 to 525600 minutes (a year), or for good.'],
    [[60], 0, 'Count earlier blocks over 1 to 365 days.'],
    [[60], 366, 'Count earlier blocks over 1 to 365 days.'],
  ])('refuses %j over %i days', (steps, days, problem) => {
    expect(checkLadder(steps, days)).toContain(problem);
  });
});

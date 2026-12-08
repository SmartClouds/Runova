import type {
  AutoBlockSettings,
  BlockHistoryInfo,
} from './protocol/generated/Runova.ServerCore.Contracts';

/**
 * The auto-block ladder (T034): a repeat attacker is blocked for longer each time. Offence N is one
 * more than the address's unforgiven blocks that began within the lookback; it is blocked for step
 * N, and past the last step the last one repeats. A step of {@link FOR_GOOD} blocks for good. These
 * mirror the core's `BlockLadder`, which has the last word.
 */

/** A step that blocks for good. */
export const FOR_GOOD = 0;

/** One hour, one day, seven days: what a new server starts with. */
export const DEFAULT_STEPS: readonly number[] = [60, 1440, 10080];

export const DEFAULT_LOOKBACK_DAYS = 30;

export const LADDER_LIMITS = {
  maxSteps: 10,
  maxStepMinutes: 525_600,
  lookbackDays: [1, 365],
} as const;

/** The longest an SSH block can last, in minutes (30 days). */
export const SSH_MAX_MINUTES = 30 * 24 * 60;

/** "1st", "2nd", "3rd", "11th", "22nd". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/** The chip on a repeat offender's block: "3rd time". */
export function offenceText(offence: number): string {
  return `${ordinal(offence)} time`;
}

const WORDS = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
];

/** "A second", "An 11th": the start of a sentence about offence N. */
function anOffence(n: number): string {
  const word = WORDS[n - 1] ?? ordinal(n);
  return `${/^[aeiou]|^(8|11|18)/i.test(word) ? 'An' : 'A'} ${word}`;
}

/** A length in minutes the way a person says it: 45 minutes, 2 hours, 1 day. */
export function minutesText(minutes: number): string {
  const unit = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;
  if (minutes >= 1440 && minutes % 1440 === 0) return unit(minutes / 1440, 'day');
  if (minutes >= 60 && minutes % 60 === 0) return unit(minutes / 60, 'hour');
  return unit(minutes, 'minute');
}

/** One step: "1 hour", "7 days" or "for good". */
export function stepText(minutes: number): string {
  return minutes === FOR_GOOD ? 'for good' : minutesText(minutes);
}

/** The ladder of the settings: their steps, or one step of their minutes from a core before the ladder. */
export function stepsOf(settings: Pick<AutoBlockSettings, 'minutes' | 'steps'>): number[] {
  return settings.steps && settings.steps.length > 0 ? [...settings.steps] : [settings.minutes];
}

export function lookbackOf(settings: Pick<AutoBlockSettings, 'lookbackDays'>): number {
  return settings.lookbackDays ?? DEFAULT_LOOKBACK_DAYS;
}

function blockedFor(minutes: number): string {
  return minutes === FOR_GOOD ? 'blocked for good' : `blocked for ${minutesText(minutes)}`;
}

/**
 * The ladder in words, one sentence a step, as the settings show it under the editor:
 * "A second offence within 30 days is blocked for 1 day."
 */
export function ladderSentences(steps: readonly number[], lookbackDays: number): string[] {
  if (steps.length === 0) return [];
  if (steps.length === 1) return [`Every offence is ${blockedFor(steps[0])}.`];
  const within = `within ${lookbackDays} ${lookbackDays === 1 ? 'day' : 'days'}`;
  return steps.map((step, i) => {
    if (i === 0) return `${anOffence(1)} offence is ${blockedFor(step)}.`;
    const last = i === steps.length - 1;
    return last
      ? `${anOffence(i + 1)} offence ${within}, and every one after it, is ${blockedFor(step)}.`
      : `${anOffence(i + 1)} offence ${within} is ${blockedFor(step)}.`;
  });
}

/** The steps in one line: "1 hour, then 1 day, then 7 days". */
export function ladderInBrief(steps: readonly number[]): string {
  if (steps.length === 1)
    return steps[0] === FOR_GOOD ? 'for good' : `${minutesText(steps[0])} every time`;
  return steps.map(stepText).join(', then ');
}

/** The step an SSH block takes: the same, but never for good nor past 30 days, as the core does it. */
export function sshStep(minutes: number): number {
  return minutes === FOR_GOOD || minutes > SSH_MAX_MINUTES ? SSH_MAX_MINUTES : minutes;
}

export interface Ladder {
  steps: readonly number[];
  lookbackDays: number;
}

function stepFor(offence: number, steps: readonly number[]): number {
  return steps[Math.min(offence, steps.length) - 1];
}

/** What "Just let them in now" leaves: the count, and so the next block's length. */
export function letInText(
  offence: number,
  ladder?: Ladder,
  step: (minutes: number) => number = (m) => m,
): string {
  const next = offence + 1;
  if (!ladder || ladder.steps.length === 0) {
    return `Its earlier blocks still count. If it attacks again, that is its ${ordinal(next)} time.`;
  }
  const days = `${ladder.lookbackDays} ${ladder.lookbackDays === 1 ? 'day' : 'days'}`;
  return `Its earlier blocks still count. If it attacks again within ${days}, that is its ${ordinal(next)} time and it is ${blockedFor(step(stepFor(next, ladder.steps)))}.`;
}

/** What "Forgive" does: the count starts over at the first step. */
export function forgiveText(ladder?: Ladder, step: (minutes: number) => number = (m) => m): string {
  if (!ladder || ladder.steps.length === 0) {
    return 'Its earlier blocks are forgotten. If it attacks again, that is its 1st time.';
  }
  return `Its earlier blocks are forgotten. If it attacks again, that is its 1st time and it is ${blockedFor(step(ladder.steps[0]))}.`;
}

/** How long an earlier block held: its planned length, or less when it was let in early. */
export function heldFor(
  entry: Pick<BlockHistoryInfo, 'startedAtUnixMs' | 'endedAtUnixMs'>,
): string {
  if (entry.endedAtUnixMs === undefined || entry.endedAtUnixMs === null) return 'for good';
  return minutesText(
    Math.max(1, Math.round((entry.endedAtUnixMs - entry.startedAtUnixMs) / 60_000)),
  );
}

/** Said beside the ladder when a step is longer than an SSH block can last; null otherwise. */
export function sshLadderNote(steps: readonly number[]): string | null {
  return steps.some((step) => step === FOR_GOOD || step > SSH_MAX_MINUTES)
    ? 'SSH blocks last at most 30 days, so a longer step blocks SSH for 30 days.'
    : null;
}

/** What is wrong with a ladder, in the core's words. Empty when it is fine. */
export function checkLadder(steps: readonly number[], lookbackDays: number): string[] {
  const problems: string[] = [];
  if (steps.length === 0) problems.push('Add at least one step.');
  else if (steps.length > LADDER_LIMITS.maxSteps)
    problems.push(`Use at most ${LADDER_LIMITS.maxSteps} steps.`);
  if (
    steps.some((step) => !Number.isInteger(step) || step < 0 || step > LADDER_LIMITS.maxStepMinutes)
  ) {
    problems.push(
      `Each step lasts 1 to ${LADDER_LIMITS.maxStepMinutes} minutes (a year), or for good.`,
    );
  }
  if (steps.slice(0, -1).includes(FOR_GOOD))
    problems.push('Only the last step can block for good.');
  for (let i = 1; i < steps.length; i++) {
    if (steps[i] !== FOR_GOOD && steps[i - 1] !== FOR_GOOD && steps[i] < steps[i - 1]) {
      problems.push('Each step must be at least as long as the one before.');
      break;
    }
  }
  const [minDays, maxDays] = LADDER_LIMITS.lookbackDays;
  if (!Number.isInteger(lookbackDays) || lookbackDays < minDays || lookbackDays > maxDays) {
    problems.push(`Count earlier blocks over ${minDays} to ${maxDays} days.`);
  }
  return problems;
}

import { z } from 'zod';

/**
 * Helpers for reading what a planner or an AI wrote, which is close to the shape asked for but
 * rarely exact. Internal to the relay module: the barrel does not export them.
 */

/** The words a planner uses for a priority or a size instead of its code. */
export const PRIORITY_ALIASES = { critical: 'p0', high: 'p1', medium: 'p2', low: 'p3' } as const;
export const SIZE_ALIASES = { small: 's', medium: 'm', large: 'l' } as const;

/** Task ids given as a list or as one comma separated string, upper-cased. */
export const idList = z
  .union([z.array(z.string()), z.string()])
  .transform((value) =>
    (Array.isArray(value) ? value : value.split(','))
      .map((item) => item.trim().toUpperCase())
      .filter(Boolean),
  );

/**
 * A choice a planner may spell loosely (`P1`, `High`): lower-cased and matched, and dropped when it
 * is none of them, so one odd value never sinks the whole plan.
 */
export function looseChoice<T extends string>(
  allowed: readonly T[],
  aliases: Record<string, T> = {},
) {
  return z
    .unknown()
    .transform((value): T | undefined => {
      if (typeof value !== 'string' && typeof value !== 'number') return undefined;
      const word = String(value).trim().toLowerCase();
      if ((allowed as readonly string[]).includes(word)) return word as T;
      return aliases[word];
    })
    .optional();
}

/** The JSON object in a planner's answer, which may come wrapped in a fence or a sentence. */
export function extractJson(answer: string): string | null {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)```/i.exec(answer)?.[1];
  const source = fenced ?? answer;
  const start = source.indexOf('{');
  const end = source.lastIndexOf('}');
  return start !== -1 && end > start ? source.slice(start, end + 1) : null;
}

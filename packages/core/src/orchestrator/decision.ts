import { z } from 'zod';
import { extractJson } from '../relay/loose.js';

/**
 * What the head answers with at the end of a turn. Models get the shape nearly right rather than
 * exactly right, so odd extras are dropped, ids are upper-cased and missing lists are empty. The
 * rules (`rules.ts`) then say whether the answer can be followed.
 */

const text = z
  .unknown()
  .transform((value) => (typeof value === 'string' ? value.trim() : ''))
  .optional()
  .transform((value) => value ?? '');

const id = z.string().transform((value) => value.trim().toUpperCase());

const strings = z
  .unknown()
  .transform((value) =>
    (Array.isArray(value) ? value : typeof value === 'string' ? [value] : [])
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean),
  )
  .optional()
  .transform((value) => value ?? []);

/** A member's id or name. "none" and the like mean nobody. */
const memberRef = z
  .unknown()
  .transform((value) => {
    const word = typeof value === 'string' ? value.trim() : '';
    return !word || /^(?:none|null|n\/a|-)$/i.test(word) ? null : word;
  })
  .optional()
  .transform((value) => value ?? null);

/** A list that drops the entries it can not read instead of failing the whole answer. */
function listOf<T extends z.ZodType>(item: T) {
  return z
    .unknown()
    .transform((value): z.infer<T>[] =>
      (Array.isArray(value) ? value : []).flatMap((entry) => {
        const parsed = item.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      }),
    )
    .optional()
    .transform((value) => value ?? []);
}

const assignment = z.object({
  id,
  tests: memberRef,
  build: memberRef,
  review: memberRef,
  areas: strings,
  testFirst: z.boolean().optional().default(true).catch(true),
  why: text,
});

export const HEAD_ACTIONS = ['retry', 'skip-tests', 'accept', 'block', 'reopen'] as const;
export type HeadActionType = (typeof HEAD_ACTIONS)[number];

const action = z.object({
  type: z
    .string()
    .transform((value) =>
      value
        .trim()
        .toLowerCase()
        .replace(/[\s_]+/g, '-'),
    )
    .pipe(z.enum(HEAD_ACTIONS)),
  task: id,
  note: text,
});

const schema = z.object({
  summary: text,
  parallel: z
    .object({ max: z.coerce.number().int().min(1).catch(1), why: text })
    .nullish()
    .catch(null)
    .transform((value) => value ?? null),
  tasks: listOf(assignment),
  answers: listOf(z.object({ question: id, answer: text, why: text })),
  escalate: listOf(z.object({ question: id, why: text, options: strings })),
  ask: listOf(
    z.object({
      question: text,
      options: strings,
      task: id
        .nullish()
        .catch(null)
        .transform((value) => value || null),
    }),
  ),
  actions: listOf(action),
  decisions: listOf(z.object({ title: text, why: text })),
  reply: text,
});

export type HeadDecision = z.infer<typeof schema>;
export type HeadAssignment = HeadDecision['tasks'][number];
export type HeadAction = HeadDecision['actions'][number];

export type HeadDecisionResult =
  | { ok: true; decision: HeadDecision }
  | { ok: false; error: string };

export function parseHeadDecision(answer: string): HeadDecisionResult {
  const json = extractJson(answer);
  if (!json) return { ok: false, error: 'The answer had no JSON in it.' };
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { ok: false, error: 'The JSON in the answer could not be read.' };
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) return { ok: false, error: 'The JSON in the answer has the wrong shape.' };
  const decision = parsed.data;
  return {
    ok: true,
    decision: {
      ...decision,
      answers: decision.answers.filter((item) => item.answer),
      ask: decision.ask.filter((item) => item.question),
      decisions: decision.decisions.filter((item) => item.title),
    },
  };
}

export const HEAD_DECISION_SHAPE = `{
  "summary": "One or two sentences on what you decided in this turn",
  "parallel": { "max": 2, "why": "Why this many tasks may run at once" },
  "tasks": [
    {
      "id": "T001",
      "tests": "member id, or null when testFirst is false",
      "build": "member id",
      "review": "member id, or head",
      "areas": ["src/api", "src/shared/types.ts"],
      "testFirst": true,
      "why": "Why these agents, and why no tests when testFirst is false"
    }
  ],
  "answers": [{ "question": "Q1", "answer": "What the agent should do", "why": "Why" }],
  "escalate": [{ "question": "Q2", "why": "Why only the user can settle it", "options": ["A", "B"] }],
  "ask": [{ "question": "Your own question for the user", "options": ["A", "B"], "task": "T001" }],
  "actions": [{ "type": "retry", "task": "T002", "note": "What to do differently" }],
  "decisions": [{ "title": "A choice that shapes the work", "why": "Why" }],
  "reply": "Your answer to the user's message, when there is one"
}`;

// ---------------------------------------------------------------------------------------------
// The reviewer's answer
// ---------------------------------------------------------------------------------------------

const verdictSchema = z.object({
  verdict: z.string().transform((value) => value.trim().toLowerCase()),
  summary: text,
  notes: listOf(
    z.object({
      file: text,
      line: z.coerce.number().int().positive().nullish().catch(null),
      note: text,
    }),
  ),
});

export interface ReviewVerdict {
  accepted: boolean;
  summary: string;
  notes: { file: string; line: number | null; note: string }[];
}

export type ReviewVerdictResult =
  | { ok: true; verdict: ReviewVerdict }
  | { ok: false; error: string };

const ACCEPTED = /^(?:accept(?:ed)?|approved?|lgtm)$/;
const CHANGES = /^(?:changes|request(?:ed)?[-_ ]changes|changes[-_ ]requested|reject(?:ed)?)$/;

export function parseReviewVerdict(answer: string): ReviewVerdictResult {
  const json = extractJson(answer);
  if (!json) return { ok: false, error: 'The review had no JSON in it.' };
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { ok: false, error: 'The JSON in the review could not be read.' };
  }
  const parsed = verdictSchema.safeParse(value);
  if (!parsed.success) return { ok: false, error: 'The review has no verdict.' };
  const { verdict, summary, notes } = parsed.data;
  const accepted = ACCEPTED.test(verdict);
  // An unclear verdict is never taken as a yes.
  if (!accepted && !CHANGES.test(verdict)) {
    return {
      ok: false,
      error: `The review's verdict "${verdict.slice(0, 40)}" is not one Runova knows.`,
    };
  }
  return {
    ok: true,
    verdict: {
      accepted,
      summary,
      notes: notes
        .filter((item) => item.note)
        .map((item) => ({ file: item.file, line: item.line ?? null, note: item.note })),
    },
  };
}

export const REVIEW_VERDICT_SHAPE = `{
  "verdict": "accept or changes",
  "summary": "One or two sentences",
  "notes": [{ "file": "src/api/users.ts", "line": 12, "note": "What is wrong and what would fix it" }]
}`;

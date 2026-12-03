import { z } from 'zod';
import { extractJson, idList, looseChoice, PRIORITY_ALIASES, SIZE_ALIASES } from './loose.js';
import { RELAY_PRIORITIES, RELAY_SIZES, type RelayPriority, type RelaySize } from './types.js';

/** The fields of the task dialog, as the AI reads them and as it hands them back. */
export interface TaskDraftFields {
  title: string;
  priority: RelayPriority | null;
  size: RelaySize | null;
  milestone: string | null;
  labels: string[];
  depends: string[];
  agent: string | null;
  due: string | null;
  /** The task's spec, as Markdown. */
  spec: string;
}

/** What the board offers to pick from, so the AI only names things that exist. */
export interface TaskDraftContext {
  milestones: readonly { id: string; title: string }[];
  tasks: readonly { id: string; title: string }[];
  /** Labels other tasks already use. */
  labels: readonly string[];
  /** CLI ids a task may name as its agent. */
  agents: readonly string[];
}

export interface TaskDraftRequest extends TaskDraftContext {
  /** What the user asked for, in their own words and in any language. */
  request: string;
  /** The form as it is now: empty for a new task, the task's fields when editing one. */
  current: TaskDraftFields;
  /** Today as YYYY-MM-DD, so "by Friday" can become a date. */
  today: string;
}

const MAX_TITLE = 300;
const MAX_LABELS = 30;
const MAX_LABEL = 60;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function listOr(items: readonly string[], none = 'none'): string {
  return items.length > 0 ? items.join(', ') : none;
}

function linesOr(items: readonly { id: string; title: string }[]): string {
  return items.length > 0
    ? `\n${items.map((item) => `- ${item.id} ${item.title}`).join('\n')}`
    : ' none';
}

const SHAPE = `{
  "title": "Short imperative title",
  "priority": "p0 | p1 | p2 | p3 | null",
  "size": "xs | s | m | l | xl | null",
  "milestone": "M001 or null",
  "labels": ["label"],
  "depends": ["T001"],
  "agent": "cli id or null",
  "due": "YYYY-MM-DD or null",
  "spec": "## Goal\\n\\n...\\n\\n## Scope\\n\\n...\\n\\n## Acceptance criteria\\n\\n- [ ] ...\\n\\n## Test plan\\n\\n..."
}`;

/**
 * The prompt that turns a request in plain words into the fields of one relay task. It carries the
 * form as it is, so on an existing task the AI changes only what the request asks for.
 */
export function buildTaskDraftPrompt(input: TaskDraftRequest): string {
  return [
    'You fill in one task for a project task board. A coding agent will later carry the task out, so the spec must be clear enough to work from.',
    'Do not use any tools and do not read any files. Reply with a single JSON object and nothing else: no prose and no code fence.',
    'Write the title and the spec in English, whatever language the request is in.',
    '',
    'The request:',
    input.request.trim(),
    '',
    'The form as it is now. Keep what the request does not ask to change, and fill in what is empty when the request gives enough to go on:',
    JSON.stringify(input.current, null, 2),
    '',
    `Today is ${input.today}.`,
    `Milestones:${linesOr(input.milestones)}`,
    `Existing tasks:${linesOr(input.tasks)}`,
    `Labels already in use: ${listOr(input.labels)}`,
    `Agents a task may name: ${listOr(input.agents)}`,
    '',
    'Rules:',
    '- priority: p0 is critical, p1 high, p2 medium, p3 low. Use null when nothing points to one.',
    '- size: xs is a few minutes of work, s under an hour, m a few hours, l about a day, xl more than that.',
    '- milestone, depends and agent: only ids from the lists above, or null and [] when none fits.',
    '- labels: a few short lower-case words. Prefer labels already in use.',
    '- due: only when the request names a day or a deadline, as YYYY-MM-DD.',
    '- spec: Markdown with the sections Goal, Scope, Acceptance criteria (a "- [ ]" checklist) and Test plan.',
    '',
    'The JSON object:',
    SHAPE,
  ].join('\n');
}

const nullableText = z
  .unknown()
  .transform((value) => (typeof value === 'string' ? value.trim() : ''))
  .optional();

const draftSchema = z.object({
  title: nullableText,
  priority: looseChoice(RELAY_PRIORITIES, PRIORITY_ALIASES),
  size: looseChoice(RELAY_SIZES, SIZE_ALIASES),
  milestone: nullableText,
  labels: z
    .union([z.array(z.unknown()), z.string()])
    .transform((value) =>
      (Array.isArray(value) ? value : value.split(','))
        .filter((label): label is string => typeof label === 'string')
        .map((label) => label.trim()),
    )
    .catch([])
    .optional(),
  depends: idList.catch([]).optional(),
  agent: nullableText,
  due: nullableText,
  spec: z
    .unknown()
    .transform((value) => (typeof value === 'string' ? value.trim() : ''))
    .optional(),
});

export type TaskDraftResult = { ok: true; draft: TaskDraftFields } | { ok: false; error: string };

/**
 * Reads the AI's answer into task fields. Anything the board does not have (a milestone, a task to
 * depend on, an agent) is dropped rather than failing the whole answer, and every value is cut to
 * what a task file takes, so saving the result never trips the task's own checks.
 */
export function parseTaskDraft(answer: string, context: TaskDraftContext): TaskDraftResult {
  const json = extractJson(answer);
  if (!json) return { ok: false, error: 'The answer had no JSON task in it.' };
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, error: 'The answer had JSON in it that could not be read.' };
  }
  const parsed = draftSchema.safeParse(data);
  if (!parsed.success) return { ok: false, error: 'The answer was not a task.' };
  const fields = parsed.data;
  const title = (fields.title ?? '').slice(0, MAX_TITLE).trim();
  if (!title) return { ok: false, error: 'The answer gave the task no title.' };

  const milestone = (fields.milestone ?? '').toUpperCase();
  const taskIds = new Set(context.tasks.map((task) => task.id));
  const due = fields.due ?? '';
  const labels = [
    ...new Set(
      (fields.labels ?? []).map((label) => label.slice(0, MAX_LABEL).trim()).filter(Boolean),
    ),
  ].slice(0, MAX_LABELS);

  return {
    ok: true,
    draft: {
      title,
      priority: fields.priority ?? null,
      size: fields.size ?? null,
      milestone: context.milestones.some((entry) => entry.id === milestone) ? milestone : null,
      labels,
      depends: [...new Set((fields.depends ?? []).filter((id) => taskIds.has(id)))],
      agent: context.agents.includes(fields.agent ?? '') ? (fields.agent ?? null) : null,
      due: DAY.test(due) ? due : null,
      spec: fields.spec ?? '',
    },
  };
}

import type { EffortLevel } from '../promptBuilder/runRecommendation.js';
import { describePick } from './team.js';

/**
 * What a run leaves behind: who decided, who built, who asked, who answered and who reviewed. The
 * reducer writes the entries, so their ids are steady and writing one twice changes nothing.
 */

export const ACTIVITY_KINDS = [
  'run',
  'plan',
  'decision',
  'assignment',
  'parallel',
  'work',
  'test',
  'question',
  'answer',
  'correction',
  'review',
  'merge',
  'landing',
  'message',
  'problem',
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export const ACTIVITY_KIND_LABELS: Record<ActivityKind, string> = {
  run: 'Run',
  plan: 'Plan',
  decision: 'Decision',
  assignment: 'Assignment',
  parallel: 'Parallel work',
  work: 'Work',
  test: 'Tests',
  question: 'Question',
  answer: 'Answer',
  correction: 'Correction',
  review: 'Review',
  merge: 'Merge',
  landing: 'Landing',
  message: 'Message',
  problem: 'Problem',
};

/** The kinds behind each filter of the log. */
export const ACTIVITY_FILTERS = {
  all: { label: 'All', kinds: [] },
  decisions: {
    label: 'Decisions',
    kinds: ['plan', 'decision', 'assignment', 'parallel'],
  },
  questions: { label: 'Questions', kinds: ['question', 'answer', 'correction', 'message'] },
  work: { label: 'Work', kinds: ['work', 'merge', 'landing'] },
  tests: { label: 'Tests', kinds: ['test'] },
  reviews: { label: 'Reviews', kinds: ['review'] },
  problems: { label: 'Problems', kinds: ['problem'] },
} as const satisfies Record<string, { label: string; kinds: readonly ActivityKind[] }>;

export type ActivityFilter = keyof typeof ACTIVITY_FILTERS;

export function filterKinds(filter: ActivityFilter): ActivityKind[] {
  return [...ACTIVITY_FILTERS[filter].kinds];
}

export interface ActivityActor {
  kind: 'agent' | 'head' | 'user' | 'runova';
  /** The seat that acted. Null for the user and Runova. */
  seatId: string | null;
  name: string;
  role: string | null;
  cliId: string | null;
  model: string | null;
  effort: EffortLevel | null;
}

export interface ActivityEntry {
  /** `<runId>:<number>`, counted by the run. */
  id: string;
  runId: string;
  projectId: string;
  at: number;
  taskId: string | null;
  actor: ActivityActor;
  kind: ActivityKind;
  /** One line that reads on its own. */
  summary: string;
  detail: string;
  /** The stage the entry belongs to, where that matters (`tests`, `build`). */
  stage: string | null;
  /** What came of it: `started`, `finished`, `passed`, `failed`, `accept`, `changes`, `done`. */
  result: string | null;
  /** The question an answer or correction belongs to (`Q3`). */
  questionId: string | null;
}

export const USER_ACTOR: ActivityActor = {
  kind: 'user',
  seatId: null,
  name: 'You',
  role: null,
  cliId: null,
  model: null,
  effort: null,
};

export const RUNOVA_ACTOR: ActivityActor = { ...USER_ACTOR, kind: 'runova', name: 'Runova' };

export interface StoryPerson {
  name: string;
  /** What it ran on, such as "Claude Code, Sonnet 5.6, High". Null for the user and Runova. */
  pick: string | null;
  kind: ActivityActor['kind'];
}

export interface TaskStory {
  taskId: string;
  plannedBy: StoryPerson | null;
  testsBy: StoryPerson[];
  builtBy: StoryPerson[];
  reviews: { by: StoryPerson; result: string | null; summary: string; at: number }[];
  questions: {
    id: string;
    by: StoryPerson;
    text: string;
    at: number;
    answers: { by: StoryPerson; text: string; at: number; correction: boolean }[];
  }[];
  decisions: { by: StoryPerson; text: string; why: string; at: number }[];
  mergedAt: number | null;
}

function person(actor: ActivityActor): StoryPerson {
  return {
    name: actor.name,
    kind: actor.kind,
    pick: actor.cliId
      ? describePick({ cliId: actor.cliId, model: actor.model, effort: actor.effort })
      : null,
  };
}

function addPerson(list: StoryPerson[], next: StoryPerson): void {
  if (!list.some((item) => item.name === next.name && item.pick === next.pick)) list.push(next);
}

/** A task's history as direct answers: planned by, tests by, built by, asked, reviewed, merged. */
export function taskStory(entries: readonly ActivityEntry[], taskId: string): TaskStory {
  const story: TaskStory = {
    taskId,
    plannedBy: null,
    testsBy: [],
    builtBy: [],
    reviews: [],
    questions: [],
    decisions: [],
    mergedAt: null,
  };
  const own = entries.filter((entry) => entry.taskId === taskId);
  for (const entry of own.sort((a, b) => a.at - b.at || entryNo(a.id) - entryNo(b.id))) {
    const by = person(entry.actor);
    switch (entry.kind) {
      case 'assignment':
        story.plannedBy = by;
        break;
      case 'work':
        if (entry.actor.kind !== 'agent' && entry.actor.kind !== 'head') break;
        if (entry.stage === 'tests') addPerson(story.testsBy, by);
        if (entry.stage === 'build') addPerson(story.builtBy, by);
        break;
      case 'review':
        if (entry.result === 'started') break;
        story.reviews.push({ by, result: entry.result, summary: entry.summary, at: entry.at });
        break;
      case 'question':
        if (!entry.questionId || story.questions.some((q) => q.id === entry.questionId)) break;
        story.questions.push({
          id: entry.questionId,
          by,
          text: entry.detail || entry.summary,
          at: entry.at,
          answers: [],
        });
        break;
      case 'answer':
      case 'correction':
        story.questions
          .find((question) => question.id === entry.questionId)
          ?.answers.push({
            by,
            text: entry.detail || entry.summary,
            at: entry.at,
            correction: entry.kind === 'correction',
          });
        break;
      case 'decision':
        story.decisions.push({ by, text: entry.summary, why: entry.detail, at: entry.at });
        break;
      case 'merge':
        if (entry.result === 'done') story.mergedAt = entry.at;
        break;
      default:
        break;
    }
  }
  return story;
}

/** The number in an entry's id, which orders entries written in the same millisecond. */
export function entryNo(id: string): number {
  const value = Number(id.slice(id.lastIndexOf(':') + 1));
  return Number.isFinite(value) ? value : 0;
}

function inline(text: string): string {
  return text.replace(/\s*\r?\n\s*/g, ' ').trim();
}

function quoted(text: string): string {
  return text
    .trim()
    .split(/\r?\n/)
    .map((line) => `> ${line}`.trimEnd())
    .join('\n');
}

function nameOf(by: StoryPerson): string {
  return by.pick ? `${by.name} (${by.pick})` : by.name;
}

/** The whole log as a document a person can read, the stories first and the timeline after. */
export function renderActivityMarkdown(input: {
  title: string;
  entries: readonly ActivityEntry[];
  taskTitles?: Readonly<Record<string, string>>;
}): string {
  const entries = [...input.entries].sort((a, b) => a.at - b.at || entryNo(a.id) - entryNo(b.id));
  const taskIds = [...new Set(entries.flatMap((entry) => entry.taskId ?? []))].sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true }),
  );
  const lines = [`# ${inline(input.title)}`, ''];
  for (const id of taskIds) {
    const story = taskStory(entries, id);
    const title = input.taskTitles?.[id];
    lines.push(`## ${id}${title ? ` ${inline(title)}` : ''}`, '');
    const people = (list: StoryPerson[]) => list.map(nameOf).join(', ') || 'Nobody yet';
    lines.push(
      `- Planned by: ${story.plannedBy ? nameOf(story.plannedBy) : 'Nobody yet'}`,
      `- Tests by: ${people(story.testsBy)}`,
      `- Built by: ${people(story.builtBy)}`,
      ...(story.reviews.length > 0
        ? story.reviews.map(
            (review) =>
              `- Reviewed by: ${nameOf(review.by)}, ${review.result === 'accept' ? 'accepted' : 'sent back'}: ${inline(review.summary)}`,
          )
        : ['- Reviewed by: Nobody yet']),
      `- Merged: ${story.mergedAt ? new Date(story.mergedAt).toISOString() : 'Not yet'}`,
    );
    for (const question of story.questions) {
      lines.push(`- ${question.id}, asked by ${nameOf(question.by)}: ${inline(question.text)}`);
      for (const answer of question.answers) {
        const verb = answer.correction ? 'Corrected' : 'Answered';
        lines.push(`  - ${verb} by ${nameOf(answer.by)}: ${inline(answer.text)}`);
      }
    }
    lines.push('');
  }
  lines.push('## Timeline', '');
  for (const entry of entries) {
    const where = entry.taskId ? ` ${entry.taskId}` : '';
    lines.push(
      `- ${new Date(entry.at).toISOString()}${where}, ${nameOf(person(entry.actor))}, ${ACTIVITY_KIND_LABELS[entry.kind]}: ${inline(entry.summary)}`,
    );
    if (entry.detail.trim()) lines.push('', quoted(entry.detail), '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

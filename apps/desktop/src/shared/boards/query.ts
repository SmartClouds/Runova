import { daysFrom, dueState } from './due';
import type { AssignedItem, AssignedWork, CardHit } from './model';

/** A thing a search understands, for those who do not know it can. */
export interface SearchHint {
  insert: string;
  label: string;
}

export const SEARCH_HINTS: readonly SearchHint[] = [
  { insert: '@me', label: 'On my name' },
  { insert: 'is:open', label: 'Not done' },
  { insert: 'is:done', label: 'Done' },
  { insert: 'due:overdue', label: 'Overdue' },
  { insert: 'due:week', label: 'Due in 7 days' },
  { insert: 'due:none', label: 'No due date' },
  { insert: 'has:files', label: 'With files' },
  { insert: 'is:watching', label: 'That I watch' },
  { insert: 'is:archived', label: 'Archived' },
  { insert: 'label:', label: 'With a label' },
  { insert: 'list:', label: 'In a list' },
  { insert: 'board:', label: 'On a board' },
];

/** Split at spaces outside quotes, as the server does (`CardQuery.cs`). */
const terms = (query: string): string[] => query.match(/(?:[^\s"]|"[^"]*"?)+/g) ?? [];

const STATES = ['is:open', 'is:done', 'is:archived'];

/** Whether two can not both hold, so that the new one takes the place of the old. */
const excludes = (a: string, b: string): boolean =>
  (a.startsWith('due:') && b.startsWith('due:')) || (STATES.includes(a) && STATES.includes(b));

export const hasOperator = (query: string, operator: string): boolean =>
  terms(query).includes(operator);

/** The search with an operator added, ready to go on typing. */
export function addOperator(query: string, operator: string): string {
  const now = terms(query);
  if (now.includes(operator)) return query;
  const open = operator.endsWith(':');
  return (
    [...now.filter((term) => open || !excludes(term, operator)), operator].join(' ') +
    (open ? '' : ' ')
  );
}

export const removeOperator = (query: string, operator: string): string =>
  terms(query)
    .filter((term) => term !== operator)
    .join(' ');

const OPERATOR = /^(?:-.|#\d+$|@.|(?:label|list|board|due|is|has):.)/i;

/** The words of a search that can be in a title, to mark them there. */
export const searchWords = (query: string): string[] =>
  terms(query)
    .filter((term) => !OPERATOR.test(term))
    .map((term) => term.replaceAll('"', '').trim())
    .filter(Boolean);

export type WorkEntry = { kind: 'card'; hit: CardHit } | { kind: 'item'; item: AssignedItem };

export interface WorkGroup {
  key: 'overdue' | 'today' | 'week' | 'later' | 'none';
  label: string;
  entries: WorkEntry[];
}

const GROUPS: readonly Omit<WorkGroup, 'entries'>[] = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'In the next 7 days' },
  { key: 'later', label: 'Later' },
  { key: 'none', label: 'No due date' },
];

const dueOf = (entry: WorkEntry): string | null =>
  entry.kind === 'card' ? entry.hit.card.dueAt : entry.item.dueAt;

function groupOf(dueAt: string | null, now: number): WorkGroup['key'] {
  if (!dueAt) return 'none';
  if (dueState({ dueAt, completedAt: null }, now) === 'overdue') return 'overdue';
  const days = daysFrom(dueAt, now);
  return days === 0 ? 'today' : days <= 7 ? 'week' : 'later';
}

/** What a person has to do, by when it is due. Groups with nothing in them are left out. */
export function workGroups(work: AssignedWork, now: number = Date.now()): WorkGroup[] {
  const entries: WorkEntry[] = [
    ...work.cards.map((hit) => ({ kind: 'card' as const, hit })),
    ...work.items.map((item) => ({ kind: 'item' as const, item })),
  ].sort((a, b) => (dueOf(a) ?? '').localeCompare(dueOf(b) ?? ''));
  return GROUPS.map((group) => ({
    ...group,
    entries: entries.filter((entry) => groupOf(dueOf(entry), now) === group.key),
  })).filter((group) => group.entries.length > 0);
}

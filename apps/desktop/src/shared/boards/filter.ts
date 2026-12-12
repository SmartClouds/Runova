import { daysFrom, dueState } from './due';
import type { BoardCard } from './model';

export type DueFilter = 'overdue' | 'day' | 'week' | 'month' | 'none';

/** In `memberIds`: cards nobody is on. */
export const NOBODY = 0;

/** What a board shows. An empty part asks for nothing, and a card has to pass every other part. */
export interface BoardFilter {
  text: string;
  labelIds: number[];
  memberIds: number[];
  due: DueFilter | null;
  done: 'open' | 'done' | null;
}

export const NO_FILTER: BoardFilter = {
  text: '',
  labelIds: [],
  memberIds: [],
  due: null,
  done: null,
};

/** How many parts are set, for the number on the filter button. */
export const filterCount = (filter: BoardFilter): number =>
  (filter.text.trim() ? 1 : 0) +
  filter.labelIds.length +
  filter.memberIds.length +
  (filter.due ? 1 : 0) +
  (filter.done ? 1 : 0);

const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function isDue(card: BoardCard, due: DueFilter, now: number): boolean {
  if (due === 'none') return card.dueAt === null;
  if (!card.dueAt || card.completedAt) return false;
  if (due === 'overdue') return dueState(card, now) === 'overdue';
  const days = daysFrom(card.dueAt, now);
  return days >= 0 && days <= { day: 1, week: 7, month: 31 }[due];
}

/** Whether a card shows. Within labels, and within people, one of those picked is enough. */
export function matches(card: BoardCard, filter: BoardFilter, now: number = Date.now()): boolean {
  const words = fold(filter.text).split(/\s+/).filter(Boolean);
  const title = fold(card.title);
  if (!words.every((word) => title.includes(word) || word === `#${card.number}`)) return false;
  if (filter.labelIds.length > 0 && !filter.labelIds.some((id) => card.labelIds.includes(id)))
    return false;
  if (
    filter.memberIds.length > 0 &&
    !filter.memberIds.some((id) =>
      id === NOBODY ? card.memberIds.length === 0 : card.memberIds.includes(id),
    )
  )
    return false;
  if (filter.due && !isDue(card, filter.due, now)) return false;
  return filter.done === null || (card.completedAt !== null) === (filter.done === 'done');
}

const DUES: readonly string[] = ['overdue', 'day', 'week', 'month', 'none'];
const numbers = (text: string | null): number[] =>
  (text ?? '')
    .split(',')
    .filter((part) => /^\d{1,15}$/.test(part))
    .map(Number);

/** The filter in an address, so a filtered board can be reloaded and sent to someone. */
export function filterToQuery(filter: BoardFilter, query: URLSearchParams): void {
  const set = (key: string, value: string): void => {
    if (value) query.set(key, value);
    else query.delete(key);
  };
  set('q', filter.text.trim());
  set('labels', filter.labelIds.join(','));
  set('members', filter.memberIds.join(','));
  set('due', filter.due ?? '');
  set('done', filter.done ?? '');
}

export function filterFromQuery(query: URLSearchParams): BoardFilter {
  const due = query.get('due');
  const done = query.get('done');
  return {
    text: query.get('q') ?? '',
    labelIds: numbers(query.get('labels')),
    memberIds: numbers(query.get('members')),
    due: due !== null && DUES.includes(due) ? (due as DueFilter) : null,
    done: done === 'open' || done === 'done' ? done : null,
  };
}

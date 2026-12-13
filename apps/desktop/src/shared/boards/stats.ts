import { dayOf, weekOf } from './calendar';
import { daysFrom, dueState } from './due';
import type { BoardCard, BoardContent } from './model';
import { inOrder } from './order';
import { labelColor } from './palette';

export interface StatRow {
  /** Of the list, person or label. 0 is for cards with nobody on them, or without a label. */
  id: number;
  name: string;
  color: string | null;
  open: number;
  done: number;
  overdue: number;
}

/** A board in numbers, for its dashboard (E142). Cards that are templates do not count. */
export interface BoardStats {
  total: number;
  open: number;
  done: number;
  overdue: number;
  /** Open, and due within seven days. */
  thisWeek: number;
  /** Open, and without a due date. */
  noDate: number;
  lists: StatRow[];
  /** Those with something to do, the busiest first. */
  people: StatRow[];
  labels: StatRow[];
  /** How many were completed in each of the last eight weeks, this one last. */
  weeks: { from: number; done: number }[];
}

const WEEKS = 8;

export function boardStats(
  content: BoardContent,
  cards: readonly BoardCard[],
  now: number = Date.now(),
): BoardStats {
  const work = cards.filter((card) => !card.isTemplate);
  const open = work.filter((card) => !card.completedAt);
  const late = new Set(
    open.filter((card) => dueState(card, now) === 'overdue').map((card) => card.id),
  );
  const row = (
    id: number,
    name: string,
    color: string | null,
    has: (card: BoardCard) => boolean,
  ): StatRow => {
    const own = work.filter(has);
    const left = own.filter((card) => !card.completedAt);
    return {
      id,
      name,
      color,
      open: left.length,
      done: own.length - left.length,
      overdue: left.filter((card) => late.has(card.id)).length,
    };
  };
  const busy = (rows: StatRow[], rest: StatRow): StatRow[] =>
    [...rows.sort((a, b) => b.open - a.open), rest].filter((each) => each.open > 0);
  const thisWeek = weekOf(dayOf(now))[0] ?? 0;
  const weeks = Array.from({ length: WEEKS }, (_, index) => ({
    from: thisWeek - 7 * (WEEKS - 1 - index),
    done: 0,
  }));
  for (const card of work) {
    if (!card.completedAt) continue;
    const week = weeks[WEEKS - 1 - Math.floor((thisWeek + 6 - dayOf(card.completedAt)) / 7)];
    if (week) week.done += 1;
  }
  return {
    total: work.length,
    open: open.length,
    done: work.length - open.length,
    overdue: late.size,
    thisWeek: open.filter((card) => {
      if (!card.dueAt || late.has(card.id)) return false;
      return daysFrom(card.dueAt, now) <= 7;
    }).length,
    noDate: open.filter((card) => !card.dueAt).length,
    lists: inOrder(content.lists)
      .filter((list) => !list.archivedAt)
      .map((list) => row(list.id, list.name, list.color, (card) => card.listId === list.id)),
    people: busy(
      content.people.map((person) =>
        row(person.userId, person.displayName, null, (card) =>
          card.memberIds.includes(person.userId),
        ),
      ),
      row(0, 'Nobody', null, (card) => card.memberIds.length === 0),
    ),
    labels: busy(
      inOrder(content.labels).map((label) =>
        row(label.id, label.name || labelColor(label.color).label, label.color, (card) =>
          card.labelIds.includes(label.id),
        ),
      ),
      row(0, 'No label', null, (card) => card.labelIds.length === 0),
    ),
    weeks,
  };
}

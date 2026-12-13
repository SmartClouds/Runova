import {
  dated,
  dayNumber,
  dayOf,
  dayParts,
  monthText,
  type Span,
  shortDayText,
  spanOf,
  takeRow,
} from './calendar';
import type { BoardCard, BoardContent } from './model';
import { inOrder } from './order';
import { labelColor } from './palette';

export type LaneBy = 'list' | 'person' | 'label';
export type TimelineScale = 'days' | 'weeks' | 'months';

export interface TimelineBar extends Span {
  card: BoardCard;
  /** Where in its lane it is drawn, 0 at the top. */
  row: number;
}

export interface TimelineLane {
  /** Of the list, person or label. 0 is for cards with nobody on them, or without a label. */
  id: number;
  name: string;
  /** A color by its name, or null. */
  color: string | null;
  bars: TimelineBar[];
  rows: number;
}

/** The lanes that have something in them, in the board's own order, with what has none last. */
export function barsOf(
  content: BoardContent,
  cards: readonly BoardCard[],
  by: LaneBy,
  /** How many days after a bar nothing may start, where its title is written beside it. */
  room: (card: BoardCard, span: Span) => number = () => 0,
): TimelineLane[] {
  const lanes = {
    list: () => inOrder(content.lists).map(({ id, name, color }) => ({ id, name, color })),
    person: () => [
      ...content.people.map(({ userId, displayName }) => ({
        id: userId,
        name: displayName,
        color: null,
      })),
      { id: 0, name: 'Nobody', color: null },
    ],
    label: () => [
      ...inOrder(content.labels).map(({ id, name, color }) => ({
        id,
        name: name || labelColor(color).label,
        color,
      })),
      { id: 0, name: 'No label', color: null },
    ],
  }[by]();
  const known = new Set(lanes.map(({ id }) => id));
  const lanesOf = (card: BoardCard): number[] => {
    if (by === 'list') return [card.listId];
    const ids = (by === 'person' ? card.memberIds : card.labelIds).filter((id) => known.has(id));
    return ids.length > 0 ? ids : [0];
  };
  const all = dated(cards).map((each) => ({ ...each, lanes: lanesOf(each.card) }));
  return lanes.flatMap((lane) => {
    const ends: number[] = [];
    const bars = all
      .filter((each) => each.lanes.includes(lane.id))
      .map(({ card, span }) => ({
        card,
        ...span,
        row: takeRow(ends, span.from, span.to + room(card, span)),
      }));
    return bars.length > 0 ? [{ ...lane, bars, rows: ends.length }] : [];
  });
}

/** The most it goes back and forward from today, so one wrong year does not stretch it. */
const MOST_BACK = 365;
const MOST_AHEAD = 730;

/** The days the timeline has: all of its cards, some room around them, and today. */
export function rangeOf(cards: readonly BoardCard[], now: number = Date.now()): Span {
  const today = dayOf(now);
  const spans = cards.flatMap((card) => spanOf(card) ?? []);
  const first = spans.reduce((least, span) => Math.min(least, span.from), today);
  const last = spans.reduce((most, span) => Math.max(most, span.to), today);
  return {
    from: Math.max(first - 14, today - MOST_BACK),
    to: Math.min(last + 42, today + MOST_AHEAD),
  };
}

export interface TimelineTicks {
  months: { day: number; days: number; label: string }[];
  ticks: { day: number; label: string }[];
}

/** The months over the timeline, and what is under them: each day, or each Monday. */
export function ticksOf(range: Span, scale: TimelineScale): TimelineTicks {
  const months: TimelineTicks['months'] = [];
  for (let day = range.from; day <= range.to; ) {
    const { year, month } = dayParts(day);
    const next = dayNumber(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1, 1);
    const days = Math.min(next, range.to + 1) - day;
    months.push({ day, days, label: monthText(day) });
    day += days;
  }
  const ticks: TimelineTicks['ticks'] = [];
  for (let day = range.from; day <= range.to; day += 1) {
    const parts = dayParts(day);
    if (scale === 'days') ticks.push({ day, label: String(parts.day) });
    else if (scale === 'weeks' && parts.weekday === 1)
      ticks.push({ day, label: shortDayText(day) });
  }
  return { months, ticks };
}

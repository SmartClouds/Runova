import type { BoardCard } from './model';

/**
 * Days as plain numbers, for the calendar and the timeline (E142): how many since 1970 by the
 * calendar where the person is. A day is always one more than the one before it, whatever the
 * clocks do that night.
 */
const DAY = 86_400_000;

export const dayNumber = (year: number, month: number, day: number): number =>
  Math.round(Date.UTC(year, month - 1, day) / DAY);

export function dayOf(time: string | number): number {
  const date = new Date(time);
  return dayNumber(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

export interface DayParts {
  year: number;
  month: number;
  day: number;
  /** 0 is Sunday. */
  weekday: number;
}

export function dayParts(day: number): DayParts {
  const date = new Date(day * DAY);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    weekday: date.getUTCDay(),
  };
}

/** The seven days of a week. `first` is the weekday it starts on, Monday unless told otherwise. */
export function weekOf(day: number, first = 1): number[] {
  const start = day - ((dayParts(day).weekday - first + 7) % 7);
  return Array.from({ length: 7 }, (_, index) => start + index);
}

/** A month as whole weeks, with the days around it that fill the first and the last one. */
export function monthWeeks(year: number, month: number, first = 1): number[][] {
  const end = dayNumber(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1, 1);
  const weeks: number[][] = [];
  for (
    let week = weekOf(dayNumber(year, month, 1), first);
    (week[0] ?? end) < end;
    week = weekOf((week[0] ?? end) + 7, first)
  )
    weeks.push(week);
  return weeks;
}

const named = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat('en', { ...options, timeZone: 'UTC' });
const MONTH = named({ month: 'long', year: 'numeric' });
const LONG = named({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const SHORT = named({ day: 'numeric', month: 'short' });

export const monthText = (day: number): string => MONTH.format(day * DAY);
/** "Sunday, December 13, 2026", for a screen reader. */
export const longDayText = (day: number): string => LONG.format(day * DAY);
export const shortDayText = (day: number): string => SHORT.format(day * DAY);
export const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

type Dates = Pick<BoardCard, 'startAt' | 'dueAt'>;

export interface Span {
  from: number;
  to: number;
}

/** The days a card is on, or null without a date. */
export function spanOf(card: Dates): Span | null {
  const to = card.dueAt ?? card.startAt;
  if (!to) return null;
  const last = dayOf(to);
  return { from: card.startAt ? Math.min(dayOf(card.startAt), last) : last, to: last };
}

/** The hours a date gets that had none: a working day. */
const START_HOUR = 9;
const DUE_HOUR = 17;

/** A time on another day, at the hour it had. */
function onDay(day: number, time: string | null, hour: number): string {
  const { year, month, day: date } = dayParts(day);
  const at = time === null ? null : new Date(time);
  return new Date(
    year,
    month - 1,
    date,
    at ? at.getHours() : hour,
    at ? at.getMinutes() : 0,
  ).toISOString();
}

export interface DateChange {
  startAt?: string;
  dueAt?: string;
}

/** What changes when a card moves by whole days, or null when nothing does. */
export function movedBy(card: Dates, days: number): DateChange | null {
  if (days === 0 || (!card.startAt && !card.dueAt)) return null;
  const change: DateChange = {};
  if (card.startAt) change.startAt = onDay(dayOf(card.startAt) + days, card.startAt, START_HOUR);
  if (card.dueAt) change.dueAt = onDay(dayOf(card.dueAt) + days, card.dueAt, DUE_HOUR);
  return change;
}

/** A card put on a day: it starts there, as long as it was. One without dates becomes due. */
export function movedTo(card: Dates, day: number): DateChange | null {
  const span = spanOf(card);
  return span ? movedBy(card, day - span.from) : { dueAt: onDay(day, null, DUE_HOUR) };
}

/** One end of a card pulled to a day. It stops at the other end. */
export function resized(card: Dates, end: 'start' | 'end', day: number): DateChange | null {
  const span = spanOf(card);
  if (!span) return null;
  if (end === 'start') {
    const to = Math.min(day, span.to);
    if (to === span.from) return null;
    const startAt = onDay(to, card.startAt, START_HOUR);
    // On one day the hours can still be the wrong way round.
    const late = card.dueAt !== null && startAt > card.dueAt;
    return { startAt: late ? (card.dueAt as string) : startAt };
  }
  const to = Math.max(day, span.from);
  if (to === span.to) return null;
  const dueAt = onDay(to, card.dueAt, DUE_HOUR);
  const early = card.startAt !== null && dueAt < card.startAt;
  return { dueAt: early ? (card.startAt as string) : dueAt };
}

/** A card's part of a week: from and to are places in it, 0 to 6. */
export interface WeekBar {
  card: BoardCard;
  row: number;
  from: number;
  to: number;
  /** Whether its first day is in this week, and its last. */
  starts: boolean;
  ends: boolean;
}

/** The first row with nothing in it from a day on, which is then taken up to another. */
export function takeRow(ends: number[], from: number, to: number): number {
  const free = ends.findIndex((end) => end < from);
  const row = free < 0 ? ends.length : free;
  ends[row] = to;
  return row;
}

const bySpan = (a: { span: Span; card: BoardCard }, b: { span: Span; card: BoardCard }): number =>
  a.span.from - b.span.from ||
  b.span.to - a.span.to ||
  (a.card.dueAt ?? '').localeCompare(b.card.dueAt ?? '') ||
  a.card.id - b.card.id;

/** The cards that have dates, the first to start and then the longest at the top. */
export const dated = (cards: readonly BoardCard[]): { card: BoardCard; span: Span }[] =>
  cards
    .flatMap((card) => {
      const span = spanOf(card);
      return span ? [{ card, span }] : [];
    })
    .sort(bySpan);

/** The bars of one week, in as few rows as they need. */
export function rowsOfWeek(cards: readonly BoardCard[], week: readonly number[]): WeekBar[] {
  const first = week[0] ?? 0;
  const last = first + 6;
  const ends: number[] = [];
  return dated(cards)
    .filter(({ span }) => span.to >= first && span.from <= last)
    .map(({ card, span }) => {
      const from = Math.max(span.from, first);
      const to = Math.min(span.to, last);
      return {
        card,
        row: takeRow(ends, from, to),
        from: from - first,
        to: to - first,
        starts: span.from >= first,
        ends: span.to <= last,
      };
    });
}

/**
 * The bars of a week that are drawn when a day has room for so many. A day with more than that
 * keeps its last line to say how many are left, and the days beside it use theirs.
 */
export function barsThatFit(bars: readonly WeekBar[], room: number): WeekBar[] {
  const over = bars.filter((bar) => bar.row >= room);
  return bars.filter(
    (bar) =>
      bar.row < room - 1 ||
      (bar.row === room - 1 && !over.some((each) => each.from <= bar.to && each.to >= bar.from)),
  );
}

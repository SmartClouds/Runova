import type { BoardCard } from './model';

/** How pressing a date is. `soon` is within a day. */
export type DueState = 'done' | 'overdue' | 'soon' | 'later';

const DAY = 86_400_000;

export function dueState(
  item: { dueAt: string | null; completedAt: string | null },
  now: number = Date.now(),
): DueState | null {
  if (!item.dueAt) return null;
  if (item.completedAt) return 'done';
  const left = Date.parse(item.dueAt) - now;
  return left < 0 ? 'overdue' : left <= DAY ? 'soon' : 'later';
}

const startOfDay = (date: Date): number =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Whole days from today to a date, by the calendar where the person is. */
export function daysFrom(iso: string, now: number = Date.now()): number {
  // Rounded, since a day is 23 or 25 hours long twice a year.
  return Math.round((startOfDay(new Date(iso)) - startOfDay(new Date(now))) / DAY);
}

const format = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat('en', options);
const SAME_YEAR = format({ day: 'numeric', month: 'short' });
const OTHER_YEAR = format({ day: 'numeric', month: 'short', year: 'numeric' });
const WEEKDAY = format({ weekday: 'long' });
const TIME = format({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** "Today", "Tomorrow", "Friday" within a week, or "18 Dec". */
export function dayText(iso: string, now: number = Date.now()): string {
  const days = daysFrom(iso, now);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  const date = new Date(iso);
  if (days > 1 && days < 7) return WEEKDAY.format(date);
  return (date.getFullYear() === new Date(now).getFullYear() ? SAME_YEAR : OTHER_YEAR).format(date);
}

export const timeText = (iso: string): string => TIME.format(new Date(iso));

/** "Tomorrow 17:00", for where there is room. */
export const dueText = (iso: string, now: number = Date.now()): string =>
  `${dayText(iso, now)} ${timeText(iso)}`;

/** What a card's date chip says: the span when it has a start too. */
export function datesText(
  card: Pick<BoardCard, 'startAt' | 'dueAt'>,
  now: number = Date.now(),
): string | null {
  if (card.startAt && card.dueAt)
    return `${dayText(card.startAt, now)} to ${dayText(card.dueAt, now)}`;
  if (card.dueAt) return dayText(card.dueAt, now);
  return card.startAt ? `Starts ${dayText(card.startAt, now)}` : null;
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** For a date and a time field, in the person's own time. */
export function toFields(iso: string): { date: string; time: string } {
  const at = new Date(iso);
  return {
    date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
    time: `${pad(at.getHours())}:${pad(at.getMinutes())}`,
  };
}

/** Back from the two fields, or null when they are not a date. */
export function fromFields(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const at = new Date(`${date}T${/^\d{2}:\d{2}$/.test(time) ? time : '00:00'}`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** The reminders a person can pick from. */
export const REMINDERS: readonly { minutes: number; label: string }[] = [
  { minutes: 0, label: 'When it is due' },
  { minutes: 10, label: '10 minutes before' },
  { minutes: 60, label: '1 hour before' },
  { minutes: 120, label: '2 hours before' },
  { minutes: 1440, label: '1 day before' },
  { minutes: 2880, label: '2 days before' },
  { minutes: 10_080, label: '1 week before' },
];

/** "09:00" of minutes after midnight, and back. */
export const timeOfDay = (minutes: number): string =>
  `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

export function minutesOf(time: string): number | null {
  const [, hours, minutes] = /^(\d{2}):(\d{2})$/.exec(time) ?? [];
  return hours === undefined ? null : Number(hours) * 60 + Number(minutes);
}

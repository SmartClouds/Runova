/** Numbers and times as people read them. */

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

export function bytes(value: number): string {
  let left = value;
  let unit = 0;
  while (left >= 1000 && unit < UNITS.length - 1) {
    left /= 1024;
    unit++;
  }
  return `${left >= 10 || unit === 0 ? Math.round(left) : left.toFixed(1)} ${UNITS[unit]}`;
}

export const count = (value: number, one: string, many = `${one}s`): string =>
  `${value.toLocaleString('en')} ${value === 1 ? one : many}`;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const dateTime = (at: number): string =>
  new Date(at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });

/** "5 minutes ago", and the date from a month on. */
export function ago(at: number, now = Date.now()): string {
  const past = now - at;
  if (past < MINUTE) return 'just now';
  if (past < HOUR) return `${count(Math.floor(past / MINUTE), 'minute')} ago`;
  if (past < DAY) return `${count(Math.floor(past / HOUR), 'hour')} ago`;
  if (past < 30 * DAY) return `${count(Math.floor(past / DAY), 'day')} ago`;
  return new Date(at).toLocaleDateString('en', { dateStyle: 'medium' });
}

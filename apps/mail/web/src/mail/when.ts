const day = (at: number): number => new Date(at).setHours(0, 0, 0, 0);

/** A time in a narrow column: the hour today, the day this year, and the date before that. */
export function when(at: number, now = Date.now()): string {
  const date = new Date(at);
  if (day(at) === day(now))
    return date.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (date.getFullYear() === new Date(now).getFullYear())
    return date.toLocaleDateString('en', { month: 'short', day: 'numeric' });
  return date.toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });
}

export const fullDate = (at: number): string =>
  new Date(at).toLocaleString('en', {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

/** Times people send mail at, seen from now. */
export function laterTimes(now = new Date()): { label: string; at: number }[] {
  const on = (days: number, hour: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour).getTime();
  const toMonday = (8 - now.getDay()) % 7 || 7;
  return [
    ...(now.getHours() < 16 ? [{ label: 'This evening', at: on(0, 18) }] : []),
    { label: 'Tomorrow morning', at: on(1, 8) },
    { label: 'Tomorrow afternoon', at: on(1, 13) },
    // On a Sunday that is tomorrow, which is there already.
    ...(toMonday > 1 ? [{ label: 'Monday morning', at: on(toMonday, 8) }] : []),
  ];
}

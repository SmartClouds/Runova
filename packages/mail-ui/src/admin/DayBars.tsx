import { useState } from 'react';
import { GLASS_CARD } from '@/components/pageKit';
import { cn } from '@/lib/utils';

export interface DayBar {
  /** "2026-12-14", a day in UTC as the server counts them. */
  day: string;
  value: number;
  /** What else there is to say about the day, such as how much of it was spam. */
  more?: string;
}

const dayName = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

/**
 * One number for each day, as bars. Pointing anywhere above a day reads it out, the arrow keys do the
 * same, and a table says it to whoever cannot see it.
 */
export function DayBars({
  title,
  unit,
  note,
  days,
}: {
  title: string;
  /** "received", as in "12 received". */
  unit: string;
  note?: string;
  days: DayBar[];
}) {
  const [at, setAt] = useState<number | null>(null);
  const total = days.reduce((sum, { value }) => sum + value, 0);
  const top = Math.max(1, ...days.map(({ value }) => value));
  const shown = at === null ? undefined : days[at];

  return (
    <figure className={cn(GLASS_CARD, 'space-y-3 p-4')}>
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-xs tabular-nums text-muted-foreground">
          {shown
            ? [`${dayName(shown.day)}: ${shown.value.toLocaleString('en')} ${unit}`, shown.more]
                .filter(Boolean)
                .join(', ')
            : [`${total.toLocaleString('en')} in ${days.length} days`, note]
                .filter(Boolean)
                .join(', ')}
        </span>
      </figcaption>
      <div
        role="slider"
        tabIndex={0}
        aria-label={`${title}, a day at a time`}
        aria-valuemin={0}
        aria-valuemax={days.length - 1}
        aria-valuenow={at ?? days.length - 1}
        aria-valuetext={
          shown
            ? `${dayName(shown.day)}, ${shown.value} ${unit}`
            : `${total} in ${days.length} days`
        }
        onKeyDown={(event) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
          if (!step) return;
          event.preventDefault();
          setAt((now) => Math.min(days.length - 1, Math.max(0, (now ?? days.length) + step)));
        }}
        onBlur={() => setAt(null)}
        onMouseLeave={() => setAt(null)}
        className="flex h-24 items-stretch rounded-md shadow-[inset_0_-1px_0_hsl(var(--foreground)/0.12)] outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {days.map(({ day, value }, index) => (
          // The whole column takes the mouse, so a short bar is as easy to point at as a tall one.
          <div
            key={day}
            onMouseEnter={() => setAt(index)}
            className={cn(
              'flex min-w-0 flex-1 items-end justify-center px-px transition-colors',
              at === index && 'bg-foreground/[0.05]',
            )}
          >
            <div
              className={cn(
                'w-full max-w-4 rounded-t bg-primary transition-opacity',
                at !== null && at !== index && 'opacity-50',
              )}
              style={{ height: value === 0 ? 0 : `max(3px, ${(value / top) * 100}%)` }}
            />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-muted-foreground" aria-hidden>
        <span>{days[0] ? dayName(days[0].day) : ''}</span>
        <span>Today</span>
      </div>
      <table className="sr-only">
        <caption>{title}</caption>
        <tbody>
          {days.map(({ day, value, more }) => (
            <tr key={day}>
              <th scope="row">{dayName(day)}</th>
              <td>
                {value} {unit}
                {more ? `, ${more}` : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

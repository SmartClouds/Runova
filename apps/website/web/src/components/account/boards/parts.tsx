import { Clock } from 'lucide-react';
import {
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  useEffect,
  useState,
} from 'react';
import { SimpleTooltip } from '@/components/ui/tooltip';
import {
  avatar,
  type BoardCard,
  type BoardLabel,
  type BoardPerson,
  type BoardSummary,
  background,
  backgroundUrl,
  type DueState,
  datesText,
  dueState,
  labelColor,
  timeText,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';

/** What a board is drawn on: its picture, or its color. */
export function surface(
  board: Pick<BoardSummary, 'id' | 'background' | 'backgroundFileId'>,
  /** Its address, where that is not the one for people of the team. */
  picture = backgroundUrl(board.id, board.backgroundFileId ?? 0),
): CSSProperties {
  const { image, base } = background(board.background);
  if (board.backgroundFileId === null) return { backgroundImage: image, backgroundColor: base };
  return {
    // A shade over the picture, so the board's own words can be read on any of them.
    backgroundImage: `linear-gradient(hsl(0 0% 0% / 0.35), hsl(0 0% 0% / 0.5)), url("${picture}")`,
    backgroundColor: base,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
  };
}

/** A small round button with only an icon, and its words in a tooltip. */
export function IconButton({
  label,
  className,
  children,
  ...props
}: Omit<ComponentProps<'button'>, 'aria-label'> & { label: string }) {
  return (
    <SimpleTooltip label={label}>
      <button
        type="button"
        aria-label={label}
        className={cn(
          'grid size-8 shrink-0 place-items-center rounded-full transition-colors duration-[120ms] hover:bg-foreground/[0.1] disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4',
          className,
        )}
        {...props}
      >
        {children}
      </button>
    </SimpleTooltip>
  );
}

type Person = Pick<BoardPerson, 'userId' | 'displayName'>;

const AVATAR_SIZES = {
  xs: 'size-6 text-[0.6rem]',
  sm: 'size-7 text-[0.65rem]',
  md: 'size-9 text-xs',
} as const;

export function Avatar({
  person,
  size = 'sm',
  className,
}: {
  person: Person;
  size?: keyof typeof AVATAR_SIZES;
  className?: string;
}) {
  const { initials, color } = avatar(person.userId, person.displayName);
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold tracking-tight',
        AVATAR_SIZES[size],
        className,
      )}
      style={{ backgroundColor: color.solid, color: color.ink }}
    >
      {initials}
    </span>
  );
}

/** Who is on something: their circles, the rest as a number, and all their names for a screen reader. */
export function Avatars({
  people,
  most = 3,
  size = 'xs',
  ring = 'ring-card',
}: {
  people: Person[];
  most?: number;
  size?: keyof typeof AVATAR_SIZES;
  ring?: string;
}) {
  if (people.length === 0) return null;
  const names = people.map((person) => person.displayName).join(', ');
  const shown = people.slice(0, people.length > most ? most - 1 : most);
  return (
    <SimpleTooltip label={names}>
      <span className="flex shrink-0 items-center -space-x-1.5">
        <span className="sr-only">{names}</span>
        {shown.map((person) => (
          <Avatar key={person.userId} person={person} size={size} className={cn('ring-2', ring)} />
        ))}
        {people.length > shown.length && (
          <span
            aria-hidden
            className={cn(
              'inline-flex items-center justify-center rounded-full bg-secondary font-semibold text-muted-foreground ring-2',
              AVATAR_SIZES[size],
              ring,
            )}
          >
            +{people.length - shown.length}
          </span>
        )}
      </span>
    </SimpleTooltip>
  );
}

/** A label as it shows on a card. One without a name is a plain mark, and its color is said aloud. */
export function LabelChip({
  label,
  size = 'sm',
}: {
  label: Pick<BoardLabel, 'name' | 'color'>;
  size?: 'sm' | 'md';
}) {
  const color = labelColor(label.color);
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center rounded-full font-semibold leading-none',
        label.name
          ? size === 'sm'
            ? 'px-2 py-1 text-[0.68rem]'
            : 'px-2.5 py-1.5 text-xs'
          : size === 'sm'
            ? 'h-2 w-8'
            : 'h-6 w-10',
      )}
      style={{ backgroundColor: color.solid, color: color.ink }}
    >
      {label.name ? (
        <span className="truncate">{label.name}</span>
      ) : (
        <span className="sr-only">{color.label} label</span>
      )}
    </span>
  );
}

const DUE_STYLES: Record<DueState, string> = {
  done: 'bg-success/15 text-success',
  overdue: 'bg-destructive/18 text-[hsl(4_90%_74%)]',
  soon: 'bg-warning/16 text-warning',
  later: 'text-muted-foreground',
};
const DUE_WORDS: Record<DueState, string> = {
  done: 'Done, was due',
  overdue: 'Overdue, was due',
  soon: 'Due soon,',
  later: 'Due',
};

/** A card's dates. How pressing they are is in its words too, not only in its color. */
export function DueChip({
  card,
  now,
  time = false,
  className,
}: {
  card: Pick<BoardCard, 'startAt' | 'dueAt' | 'completedAt'>;
  now: number;
  /** With the hour it is due, where there is room for it. */
  time?: boolean;
  className?: string;
}) {
  const text = datesText(card, now);
  if (!text) return null;
  const state = dueState(card, now) ?? 'later';
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full py-0.5 text-xs',
        state !== 'later' && 'px-1.5 font-medium',
        DUE_STYLES[state],
        className,
      )}
    >
      <Clock className="size-3.5" aria-hidden />
      {card.dueAt && <span className="sr-only">{DUE_WORDS[state]}</span>}
      {text}
      {time && card.dueAt && `, ${timeText(card.dueAt)}`}
    </span>
  );
}

/** The time now, again every minute, so "due soon" turns into "overdue" on a board left open. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** A small heading over a part of a popover or a panel. */
export function PartLabel({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  const style = 'mb-1.5 block font-medium text-muted-foreground text-xs';
  return htmlFor ? (
    <label htmlFor={htmlFor} className={style}>
      {children}
    </label>
  ) : (
    <p className={style}>{children}</p>
  );
}

/** How much of something is done. */
export function Meter({ done, of, label }: { done: number; of: number; label: string }) {
  const share = of === 0 ? 0 : Math.round((done / of) * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={share}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.08]"
    >
      <div
        className={cn(
          'h-full rounded-full transition-[width] duration-200',
          share === 100 ? 'bg-success' : 'bg-foreground/45',
        )}
        style={{ width: `${share}%` }}
      />
    </div>
  );
}

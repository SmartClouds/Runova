import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import { CalendarOff, Check, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/button';
import {
  type BoardCard,
  barsThatFit,
  dayNumber,
  dayOf,
  dayParts,
  dueState,
  longDayText,
  monthText,
  monthWeeks,
  movedBy,
  movedTo,
  rowsOfWeek,
  shortDayText,
  spanOf,
  WEEKDAYS,
  type WeekBar,
  weekOf,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import type { TileLookups } from './CardTile';
import { useBoard, useBoardTools } from './context';
import { IconButton } from './parts';
import {
  barColor,
  cardDaysText,
  Lazy,
  NewCardForm,
  opens,
  Segments,
  Sheet,
  useNarrow,
  type ViewProps,
} from './view';

const BAR = 24;
/** The line with the day's number, above its cards. */
const HEAD = 30;
const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const dayText = (day: number): string => longDayText(day);
const keptAt = (day: number): string => {
  const { year, month, day: date } = dayParts(day);
  return new Date(year, month - 1, date, 17).toISOString();
};

type Data = Record<string | symbol, unknown>;
const draggedOf = (data: Data): { cardId: number; from: number | null } | null =>
  data.type === 'day-card'
    ? { cardId: Number(data.cardId), from: data.from === null ? null : Number(data.from) }
    : null;

/** A card as one line: in the calendar, in a day's list and beside it. */
const CardBar = memo(function CardBar({
  card,
  lookups,
  now,
  bar,
  first = null,
  style,
  onKey,
}: {
  card: BoardCard;
  lookups: TileLookups;
  now: number;
  /** Its part of a week, when it is drawn across days. */
  bar?: WeekBar;
  /** The day its first piece here is on. */
  first?: number | null;
  style?: CSSProperties;
  onKey?: (event: KeyboardEvent, card: BoardCard) => void;
}) {
  const { openCard, writable, cardLink } = useBoardTools();
  const ref = useRef<HTMLAnchorElement>(null);
  const [dragging, setDragging] = useState(false);
  const days = bar ? bar.to - bar.from + 1 : 1;
  useEffect(() => {
    const element = ref.current;
    if (!element || !writable || card.id <= 0) return;
    return draggable({
      element,
      getInitialData: ({ input }) => {
        // The day under the pointer goes to the day it is dropped on, wherever a long bar is held.
        const { left, width } = element.getBoundingClientRect();
        const held = width > 0 ? Math.floor(((input.clientX - left) / width) * days) : 0;
        return {
          type: 'day-card',
          cardId: card.id,
          from: first === null ? null : first + Math.min(days - 1, Math.max(0, held)),
        };
      },
      onDragStart: () => setDragging(true),
      onDrop: () => setDragging(false),
    });
  }, [card.id, writable, first, days]);
  const done = card.completedAt !== null;
  const late = dueState(card, now) === 'overdue';
  return (
    <a
      ref={ref}
      href={cardLink(card.id)}
      aria-label={cardDaysText(card)}
      onClick={opens(() => card.id > 0 && openCard(card.id))}
      onKeyDown={onKey && ((event) => onKey(event, card))}
      className={cn(
        'flex h-[22px] min-w-0 items-center gap-1 bg-secondary px-1.5 font-medium text-secondary-foreground text-xs outline-none transition-[filter,opacity] duration-[120ms] hover:brightness-115 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-ring',
        (!bar || bar.starts) && 'rounded-l-inner',
        (!bar || bar.ends) && 'rounded-r-inner',
        late && 'shadow-[inset_3px_0_0_hsl(var(--destructive))] pl-2.5',
        done && 'opacity-55',
        dragging && 'opacity-30',
        writable && 'cursor-grab',
      )}
      style={{ ...barColor(card, lookups), ...style }}
    >
      {done && <Check className="size-3 shrink-0" strokeWidth={3} aria-hidden />}
      <span className="truncate">{card.title}</span>
    </a>
  );
});

function Day({
  day,
  today,
  outside,
  more,
  column,
  children,
}: {
  day: number;
  today: boolean;
  /** Of the month before or after. */
  outside: boolean;
  /** How many cards there is no room for. */
  more: number;
  column: number;
  children: ReactNode;
}) {
  const { writable } = useBoardTools();
  const ref = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const name = dayText(day);
  useEffect(() => {
    const element = ref.current;
    if (!element || !writable) return;
    return dropTargetForElements({
      element,
      canDrop: ({ source }) => draggedOf(source.data) !== null,
      getData: () => ({ type: 'day', day }),
      onDragEnter: () => setOver(true),
      onDragLeave: () => setOver(false),
      onDrop: () => setOver(false),
    });
  }, [day, writable]);
  const { day: date, weekday } = dayParts(day);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form
    <div
      ref={ref}
      role="group"
      aria-label={name}
      aria-current={today ? 'date' : undefined}
      className={cn(
        'group/day relative row-start-1 min-w-0 border-foreground/[0.07] border-r transition-colors duration-100 last:border-r-0',
        (weekday === 0 || weekday === 6) && 'bg-foreground/[0.018]',
        over && 'bg-primary/12 ring-1 ring-primary/60 ring-inset',
      )}
      style={{ gridColumn: column + 1 }}
    >
      <div className="flex h-[30px] items-center justify-between pr-1 pl-1.5">
        <span
          aria-hidden
          className={cn(
            'grid h-6 min-w-6 place-items-center rounded-full px-1 font-medium text-xs tabular-nums',
            today
              ? 'bg-primary font-semibold text-primary-foreground'
              : outside
                ? 'text-muted-foreground/50'
                : 'text-muted-foreground',
          )}
        >
          {date === 1 ? shortDayText(day) : date}
        </span>
        {writable && (
          <Lazy
            label={`New card on ${name}`}
            className="grid size-6 place-items-center rounded-full text-muted-foreground opacity-0 transition-[opacity,background-color] hover:bg-foreground/10 hover:text-foreground focus-visible:opacity-100 group-hover/day:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-60"
            content={(close) => <NewCardForm dueAt={keptAt(day)} onDone={close} />}
          >
            <Plus className="size-3.5" aria-hidden />
          </Lazy>
        )}
      </div>
      {more > 0 && (
        <div className="absolute inset-x-1 bottom-0.5 z-10">
          <Lazy
            label={`${more} more on ${name}`}
            title={name}
            className="h-5 w-full truncate rounded-full px-1.5 text-left font-medium text-muted-foreground text-xs transition-colors hover:bg-foreground/10 hover:text-foreground"
            content={() => (
              <>
                <p className="mb-2 font-semibold text-sm">{name}</p>
                {children}
              </>
            )}
          >
            +{more} more
          </Lazy>
        </div>
      )}
    </div>
  );
}

/** Cards nobody has given a date, to be dropped on a day. */
function Undated({
  cards,
  lookups,
  now,
  onClose,
}: {
  cards: BoardCard[];
  lookups: TileLookups;
  now: number;
  onClose: () => void;
}) {
  const { writable } = useBoardTools();
  const scroller = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const element = scroller.current;
    return element ? autoScrollForElements({ element }) : undefined;
  }, []);
  return (
    <section
      aria-label="Without a date"
      className="flex w-60 shrink-0 flex-col border-foreground/[0.08] border-l max-lg:hidden"
    >
      <div className="flex h-9 items-center justify-between pr-1.5 pl-3">
        <h3 className="font-medium text-muted-foreground text-xs">
          Without a date, {cards.length}
        </h3>
        <IconButton label="Hide these" className="size-7" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      <ul
        ref={scroller}
        className="board-scroll min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-3"
      >
        {cards.length === 0 && (
          <li className="px-1 py-2 text-muted-foreground text-xs leading-relaxed">
            Every card that shows has a date.
          </li>
        )}
        {cards.map((card) => (
          <li key={card.id}>
            <CardBar card={card} lookups={lookups} now={now} />
          </li>
        ))}
        {writable && cards.length > 0 && (
          <li className="px-1 pt-2 text-muted-foreground text-xs leading-relaxed">
            Drag one onto a day to make it due then.
          </li>
        )}
      </ul>
    </section>
  );
}

/** The days that have something, one under another, for a window too narrow for a week across. */
function Agenda({
  days,
  cards,
  today,
  ...bar
}: {
  days: number[];
  cards: BoardCard[];
  today: number;
  lookups: TileLookups;
  now: number;
}) {
  const { writable } = useBoardTools();
  const full = days.flatMap((day) => {
    const on = cards.filter((card) => {
      const span = spanOf(card);
      return span !== null && span.from <= day && span.to >= day;
    });
    return on.length > 0 || day === today ? [{ day, on }] : [];
  });
  // A month opens on today, with the days before it above.
  const list = useRef<HTMLOListElement>(null);
  const first = days[0];
  // biome-ignore lint/correctness/useExhaustiveDependencies: another month or week, and not each change to a card
  useLayoutEffect(() => {
    const now = list.current?.querySelector<HTMLElement>('[aria-current]');
    if (list.current) list.current.scrollTop = now ? now.offsetTop : 0;
  }, [first]);
  return (
    <ol ref={list} className="board-scroll relative min-h-0 flex-1 overflow-y-auto px-3 pb-4">
      {full.length === 0 && (
        <li className="py-10 text-center text-muted-foreground text-sm">Nothing is due here.</li>
      )}
      {full.map(({ day, on }) => (
        <li
          key={day}
          aria-current={day === today ? 'date' : undefined}
          className="border-foreground/[0.07] border-b py-2.5 last:border-b-0"
        >
          <div className="mb-1.5 flex items-center justify-between">
            <p
              className={cn(
                'font-medium text-xs',
                day === today ? 'text-primary' : 'text-muted-foreground',
              )}
            >
              {WEEKDAYS[dayParts(day).weekday]}, {shortDayText(day)}
              {day === today && ', today'}
            </p>
            {writable && (
              <Lazy
                label={`New card on ${dayText(day)}`}
                className="grid size-7 place-items-center rounded-full text-muted-foreground"
                content={(close) => <NewCardForm dueAt={keptAt(day)} onDone={close} />}
              >
                <Plus className="size-4" aria-hidden />
              </Lazy>
            )}
          </div>
          <ul className="space-y-1.5">
            {on.map((card) => (
              <li key={card.id}>
                <CardBar card={card} {...bar} style={{ height: 34, paddingInline: 10 }} />
              </li>
            ))}
            {on.length === 0 && <li className="text-muted-foreground text-sm">Nothing today.</li>}
          </ul>
        </li>
      ))}
    </ol>
  );
}

/** The cards on their days, by month or by week. */
export default function CalendarView({ cards, lookups, now }: ViewProps) {
  const { store, writable, announce } = useBoard();
  const today = dayOf(now);
  const [at, setAt] = useState(today);
  const [by, setBy] = useState<'month' | 'week'>('month');
  const [aside, setAside] = useState(true);
  const narrow = useNarrow();
  const { year, month } = dayParts(at);
  const weeks = useMemo(
    () => (by === 'week' ? [weekOf(at)] : monthWeeks(year, month)),
    [by, at, year, month],
  );
  const bars = useMemo(() => weeks.map((week) => rowsOfWeek(cards, week)), [cards, weeks]);
  const undated = useMemo(() => cards.filter((card) => spanOf(card) === null), [cards]);

  // As many cards as a day has room for. The rest are behind its "more".
  const grid = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(3);
  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return;
    const measure = () => {
      const height = element.clientHeight / weeks.length;
      if (height > 0) setRoom(Math.max(2, Math.floor((height - HEAD - 4) / BAR)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [weeks.length]);

  const move = useCallback(
    (cardId: number, change: (card: BoardCard) => ReturnType<typeof movedBy>) => {
      const card = store.getState().content?.cards.find((each) => each.id === cardId);
      const patch = card && change(card);
      if (!card || !patch) return;
      void store.patchCard(cardId, patch);
      announce(`${card.title} is now on ${dayText(dayOf(patch.startAt ?? patch.dueAt ?? ''))}.`);
    },
    [store, announce],
  );
  useEffect(() => {
    if (!writable) return;
    return combine(
      monitorForElements({
        canMonitor: ({ source }) => draggedOf(source.data) !== null,
        onDrop: ({ source, location }) => {
          const held = draggedOf(source.data);
          const target = location.current.dropTargets[0]?.data;
          if (!held || target?.type !== 'day') return;
          const day = Number(target.day);
          move(held.cardId, (card) =>
            held.from === null ? movedTo(card, day) : movedBy(card, day - held.from),
          );
        },
      }),
    );
  }, [writable, move]);
  const onKey = useCallback(
    (event: KeyboardEvent, card: BoardCard) => {
      const days = event.altKey ? STEPS[event.key] : undefined;
      if (!days || !writable) return;
      event.preventDefault();
      move(card.id, (current) => movedBy(current, days));
      // It is another element on another day, and the keyboard stays with the card.
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`[data-bar="${card.id}"] a`)?.focus(),
      );
    },
    [move, writable],
  );

  const go = (step: number) => {
    if (by === 'week') setAt(at + 7 * step);
    else {
      const index = year * 12 + (month - 1) + step;
      setAt(dayNumber(Math.floor(index / 12), (index % 12) + 1, 1));
    }
  };
  const first = weeks[0]?.[0] ?? at;
  const title =
    by === 'month' ? monthText(at) : `${shortDayText(first)} to ${shortDayText(first + 6)}`;
  const unit = by === 'month' ? 'month' : 'week';
  const days = weeks.flat().filter((day) => by === 'week' || dayParts(day).month === month);

  return (
    <Sheet>
      <div className="flex flex-wrap items-center gap-1 border-foreground/[0.08] border-b px-2.5 py-2">
        <IconButton label={`Previous ${unit}`} onClick={() => go(-1)}>
          <ChevronLeft />
        </IconButton>
        <IconButton label={`Next ${unit}`} onClick={() => go(1)}>
          <ChevronRight />
        </IconButton>
        <h2 aria-live="polite" className="min-w-0 truncate px-1.5 font-semibold text-base">
          {title}
        </h2>
        <Button size="sm" variant="ghost" onClick={() => setAt(today)}>
          Today
        </Button>
        <div className="ml-auto flex items-center gap-2">
          {!aside && (
            <Button
              size="sm"
              variant="ghost"
              className="max-lg:hidden"
              onClick={() => setAside(true)}
            >
              <CalendarOff aria-hidden />
              {undated.length} without a date
            </Button>
          )}
          <Segments
            label="Show"
            value={by}
            options={[
              { value: 'month', label: 'Month' },
              { value: 'week', label: 'Week' },
            ]}
            onChange={(next) => {
              // From this month to this week, and not to the first of it.
              if (
                next === 'week' &&
                dayParts(today).month === month &&
                dayParts(today).year === year
              )
                setAt(today);
              setBy(next);
            }}
          />
        </div>
      </div>
      {narrow ? (
        <Agenda days={days} cards={cards} today={today} lookups={lookups} now={now} />
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div
              aria-hidden
              className="grid grid-cols-7 border-foreground/[0.08] border-b text-center text-muted-foreground text-xs"
            >
              {(weeks[0] ?? []).map((day) => (
                <span key={day} className="py-1.5 font-medium">
                  {WEEKDAYS[dayParts(day).weekday]?.slice(0, 3)}
                </span>
              ))}
            </div>
            <div ref={grid} className="board-scroll min-h-0 flex-1 overflow-y-auto">
              <div className="flex min-h-full flex-col">
                {weeks.map((week, index) => {
                  const all = bars[index] ?? [];
                  const rows = all.reduce((most, bar) => Math.max(most, bar.row + 1), 0);
                  const lines = by === 'week' ? rows : Math.min(rows, room);
                  const shown = barsThatFit(all, by === 'week' ? rows : room);
                  return (
                    <div
                      key={week[0]}
                      className="relative grid grow basis-0 grid-cols-7 border-foreground/[0.07] border-b last:border-b-0"
                      style={{
                        minHeight: Math.max(6.25 * 16, HEAD + lines * BAR + 4),
                      }}
                    >
                      {week.map((day, column) => {
                        const on = all.filter((bar) => bar.from <= column && bar.to >= column);
                        const hidden = on.filter((bar) => !shown.includes(bar)).length;
                        return (
                          <Day
                            key={day}
                            day={day}
                            column={column}
                            today={day === today}
                            outside={by === 'month' && dayParts(day).month !== month}
                            more={hidden}
                          >
                            <ul className="space-y-1">
                              {on.map((bar) => (
                                <li key={bar.card.id}>
                                  <CardBar card={bar.card} lookups={lookups} now={now} />
                                </li>
                              ))}
                            </ul>
                          </Day>
                        );
                      })}
                      <ul
                        aria-label={`Cards from ${shortDayText(week[0] ?? 0)} to ${shortDayText(week[6] ?? 0)}`}
                        className="pointer-events-none absolute inset-x-0 grid grid-cols-7"
                        style={{ top: HEAD, gridAutoRows: BAR }}
                      >
                        {shown.map((bar) => (
                          <li
                            key={bar.card.id}
                            data-bar={bar.card.id}
                            className="pointer-events-auto min-w-0"
                            style={{
                              gridColumn: `${bar.from + 1} / ${bar.to + 2}`,
                              gridRow: bar.row + 1,
                              paddingLeft: bar.starts ? 4 : 0,
                              paddingRight: bar.ends ? 5 : 0,
                            }}
                          >
                            <CardBar
                              card={bar.card}
                              lookups={lookups}
                              now={now}
                              bar={bar}
                              first={(week[0] ?? 0) + bar.from}
                              onKey={onKey}
                            />
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          {aside && (
            <Undated cards={undated} lookups={lookups} now={now} onClose={() => setAside(false)} />
          )}
        </div>
      )}
    </Sheet>
  );
}

import { ChartNoAxesGantt, Check } from 'lucide-react';
import {
  type KeyboardEvent,
  memo,
  type PointerEvent,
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
  barsOf,
  dayOf,
  dayParts,
  dueState,
  type LaneBy,
  labelColor,
  longDayText,
  movedBy,
  rangeOf,
  resized,
  spanOf,
  type TimelineBar,
  type TimelineScale,
  ticksOf,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppSelect } from '../fields';
import { EmptyState } from '../ui';
import type { TileLookups } from './CardTile';
import { useBoard, useBoardTools } from './context';
import { barColor, cardDaysText, opens, Segments, Sheet, useNarrow, type ViewProps } from './view';

const PIXELS: Record<TimelineScale, number> = { days: 44, weeks: 16, months: 5 };
const ROW = 32;
const PAD = 8;

/** A bar too short for its title has it beside it, at most this wide. */
const SHORT = 64;
const BESIDE = 176;
const widthOf = (days: number, pixels: number): number => Math.max(days * pixels - 2, 8);

type Grip = 'move' | 'start' | 'end';
const changeOf = (card: BoardCard, grip: Grip, days: number) => {
  const span = spanOf(card);
  if (!span) return null;
  if (grip === 'move') return movedBy(card, days);
  return resized(card, grip, (grip === 'start' ? span.from : span.to) + days);
};

/** One card across its days. It is moved by dragging it, and stretched by its ends. */
const Bar = memo(function Bar({
  bar,
  from,
  pixels,
  lookups,
  now,
  onChange,
}: {
  bar: TimelineBar;
  /** The day the timeline starts on. */
  from: number;
  pixels: number;
  lookups: TileLookups;
  now: number;
  onChange: (card: BoardCard, grip: Grip, days: number) => void;
}) {
  const { openCard, writable, cardLink } = useBoardTools();
  const { card } = bar;
  const [held, setHeld] = useState<{ grip: Grip; x: number; days: number } | null>(null);
  // A drag ends in a click, which is not one that opens the card.
  const dragged = useRef(false);
  const edit = writable && card.id > 0;

  const down = (event: PointerEvent<HTMLElement>) => {
    if (!edit || event.button !== 0 || event.pointerType === 'touch') return;
    const grip = (event.target as HTMLElement).dataset.grip as Grip | undefined;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragged.current = false;
    setHeld({ grip: grip ?? 'move', x: event.clientX, days: 0 });
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    if (!held) return;
    const distance = event.clientX - held.x;
    if (Math.abs(distance) > 4) dragged.current = true;
    const days = Math.round(distance / pixels);
    if (days !== held.days) setHeld({ ...held, days });
  };
  const up = () => {
    if (!held) return;
    setHeld(null);
    if (held.days !== 0) onChange(card, held.grip, held.days);
  };

  let { from: first, to: last } = bar;
  if (held?.grip === 'move') {
    first += held.days;
    last += held.days;
  } else if (held?.grip === 'start') first = Math.min(last, first + held.days);
  else if (held) last = Math.max(first, last + held.days);
  const width = widthOf(last - first + 1, pixels);
  const done = card.completedAt !== null;
  const late = dueState(card, now) === 'overdue';
  const outside = width < SHORT;
  return (
    <li
      className="absolute flex items-center"
      style={{ left: (first - from) * pixels + 1, top: PAD + bar.row * ROW, height: ROW - 4 }}
    >
      <a
        href={cardLink(card.id)}
        aria-label={cardDaysText(card)}
        draggable={false}
        onClick={(event) => {
          if (!dragged.current) opens(() => card.id > 0 && openCard(card.id))(event);
          else event.preventDefault();
          dragged.current = false;
        }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => setHeld(null)}
        onKeyDown={(event: KeyboardEvent) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
          if (!step || !event.altKey || !edit) return;
          event.preventDefault();
          onChange(card, event.shiftKey ? 'end' : 'move', step);
        }}
        className={cn(
          'group/bar relative flex h-full min-w-0 select-none items-center gap-1 rounded-inner bg-secondary px-2.5 font-medium text-secondary-foreground text-xs outline-none ring-1 ring-black/20 ring-inset transition-[filter] duration-[120ms] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1',
          edit && (held ? 'z-10 cursor-grabbing shadow-lg' : 'cursor-grab'),
          late && 'shadow-[inset_3px_0_0_hsl(var(--destructive))]',
          done && 'opacity-55',
        )}
        style={{ width, ...barColor(card, lookups) }}
      >
        {edit && (
          <>
            <span
              data-grip="start"
              aria-hidden
              className="absolute inset-y-0 left-0 w-2 cursor-ew-resize"
            />
            <span
              data-grip="end"
              aria-hidden
              className="absolute inset-y-0 right-0 w-2 cursor-ew-resize"
            />
          </>
        )}
        {!outside && (
          <span className="pointer-events-none flex min-w-0 items-center gap-1">
            {done && <Check className="size-3 shrink-0" strokeWidth={3} aria-hidden />}
            <span className="truncate">{card.title}</span>
          </span>
        )}
      </a>
      {outside && (
        <span
          aria-hidden
          className={cn(
            'pointer-events-none ml-1.5 truncate text-xs',
            done && 'text-muted-foreground',
          )}
          style={{ maxWidth: BESIDE }}
        >
          {card.title}
        </span>
      )}
    </li>
  );
});

/** The cards along the days, in a lane for each list, person or label. */
export default function TimelineView({ cards, lookups, now, filter, setView }: ViewProps) {
  const { content, store, shared, announce } = useBoard();
  const [by, setBy] = useState<LaneBy>('list');
  const [scale, setScale] = useState<TimelineScale>('weeks');
  const narrow = useNarrow();
  const side = narrow ? 92 : 184;
  const pixels = PIXELS[scale];
  const today = dayOf(now);
  const lanes = useMemo(
    () =>
      barsOf(content, cards, by, ({ title }, { from, to }) =>
        widthOf(to - from + 1, pixels) >= SHORT
          ? 0
          : // About seven pixels a letter, and never more than it is cut off at.
            Math.ceil((Math.min(title.length * 7, BESIDE) + 12) / pixels),
      ),
    [content, cards, by, pixels],
  );
  // `today` and not the minute, so a day is the soonest all of this is worked out again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  const wide = useMemo(() => rangeOf(cards, now), [cards, today]);
  // It only ever grows while it is open: a card that is moved does not shift all the others.
  const [range, setRange] = useState(wide);
  useEffect(() => {
    setRange((kept) =>
      wide.from >= kept.from && wide.to <= kept.to
        ? kept
        : { from: Math.min(wide.from, kept.from), to: Math.max(wide.to, kept.to) },
    );
  }, [wide]);
  const { months, ticks } = useMemo(() => ticksOf(range, scale), [range, scale]);
  const width = (range.to - range.from + 1) * pixels;
  const undated = cards.filter((card) => spanOf(card) === null).length;

  const scroller = useRef<HTMLDivElement>(null);
  const toToday = useCallback(
    (behavior: ScrollBehavior) => {
      scroller.current?.scrollTo?.({
        left: (today - range.from) * pixels - scroller.current.clientWidth / 4,
        behavior,
      });
    },
    [today, range.from, pixels],
  );
  // In braces, since `scrollTo` answers with a promise in some browsers and React would take that
  // for what to call when the view is left.
  useLayoutEffect(() => {
    toToday('instant');
  }, [toToday]);

  const onChange = useCallback(
    (card: BoardCard, grip: Grip, days: number) => {
      const patch = changeOf(card, grip, days);
      if (!patch) return;
      void store.patchCard(card.id, patch);
      const after = spanOf({ ...card, ...patch });
      if (after)
        announce(
          `${card.title} is now from ${longDayText(after.from)} to ${longDayText(after.to)}.`,
        );
    },
    [store, announce],
  );

  const at = (day: number): number => (day - range.from) * pixels;
  // Weekends are shaded where a day is wide enough to see one.
  const saturday = (6 - dayParts(range.from).weekday + 7) % 7;
  const week = 7 * pixels;
  const shade =
    scale === 'months'
      ? undefined
      : {
          backgroundImage: `linear-gradient(to right, hsl(var(--foreground) / 0.028) ${2 * pixels}px, transparent ${2 * pixels}px)`,
          backgroundSize: `${week}px 100%`,
          backgroundPositionX: saturday * pixels,
        };

  return (
    <Sheet>
      <div className="flex flex-wrap items-center gap-2 border-foreground/[0.08] border-b px-2.5 py-2">
        <AppSelect
          size="sm"
          aria-label="Lanes"
          value={by}
          onChange={(event) => setBy(event.target.value as LaneBy)}
        >
          <option value="list">By list</option>
          {!shared && <option value="person">By person</option>}
          <option value="label">By label</option>
        </AppSelect>
        <Button size="sm" variant="ghost" onClick={() => toToday('smooth')}>
          Today
        </Button>
        {undated > 0 && (
          <button
            type="button"
            className="rounded-full px-2 py-1 text-muted-foreground text-xs transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
            onClick={() => setView('table', { ...filter, due: 'none' })}
          >
            {undated} card{undated === 1 ? '' : 's'} without a date
          </button>
        )}
        <div className="ml-auto">
          <Segments
            label="Scale"
            value={scale}
            options={[
              { value: 'days', label: 'Days' },
              { value: 'weeks', label: 'Weeks' },
              { value: 'months', label: 'Months' },
            ]}
            onChange={setScale}
          />
        </div>
      </div>
      {lanes.length === 0 ? (
        <div className="m-auto">
          <EmptyState icon={<ChartNoAxesGantt />} title="No card here has a date">
            Give cards a start and a due date, and they line up here as bars.
          </EmptyState>
        </div>
      ) : (
        <div
          ref={scroller}
          className="board-scroll min-h-0 flex-1 overflow-auto overscroll-contain"
        >
          <div className="relative min-h-full" style={{ width: side + width }}>
            <div className="sticky top-0 z-30 h-12 border-foreground/10 border-b bg-background">
              <div
                className="sticky left-0 z-10 h-full border-foreground/10 border-r bg-background"
                style={{ width: side }}
              />
              <div aria-hidden className="absolute inset-y-0" style={{ left: side, width }}>
                {months.map((month) => (
                  <div
                    key={month.day}
                    className="absolute top-0 h-6 border-foreground/10 border-l"
                    style={{ left: at(month.day), width: month.days * pixels }}
                  >
                    <span
                      className="sticky inline-block max-w-full truncate px-2 pt-1 font-medium text-xs"
                      style={{ left: side }}
                    >
                      {month.label}
                    </span>
                  </div>
                ))}
                {ticks.map((tick) => (
                  <span
                    key={tick.day}
                    className={cn(
                      'absolute top-6 h-6 truncate pt-1 text-[0.68rem] text-muted-foreground tabular-nums',
                      scale === 'days' ? 'text-center' : 'border-foreground/10 border-l pl-1.5',
                      tick.day === today && 'font-bold text-primary',
                    )}
                    style={{ left: at(tick.day), width: scale === 'days' ? pixels : week }}
                  >
                    {tick.label}
                  </span>
                ))}
              </div>
            </div>
            <div
              aria-hidden
              className="pointer-events-none absolute top-12 bottom-0"
              style={{ left: side, width, ...shade }}
            >
              <span
                className="absolute inset-y-0 w-px bg-primary/70"
                style={{ left: at(today) + pixels / 2 }}
              />
            </div>
            {lanes.map((lane) => {
              const height = lane.rows * ROW + PAD * 2 - 4;
              return (
                <section
                  key={lane.id}
                  aria-label={lane.name}
                  className="relative flex border-foreground/[0.07] border-b"
                  style={{
                    height,
                    contentVisibility: 'auto',
                    containIntrinsicSize: `${side + width}px ${height}px`,
                  }}
                >
                  <div
                    className="sticky left-0 z-20 flex shrink-0 items-start gap-2 border-foreground/10 border-r bg-background px-2.5 pt-3 sm:px-3"
                    style={{ width: side }}
                  >
                    {lane.color && (
                      <span
                        aria-hidden
                        className="mt-1 size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: labelColor(lane.color).solid }}
                      />
                    )}
                    <h3 className="line-clamp-2 min-w-0 break-words font-medium text-xs leading-snug">
                      {lane.name}
                    </h3>
                  </div>
                  <ul className="relative" style={{ width }}>
                    {lane.bars.map((bar) => (
                      <Bar
                        key={bar.card.id}
                        bar={bar}
                        from={range.from}
                        pixels={pixels}
                        lookups={lookups}
                        now={now}
                        onChange={onChange}
                      />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        </div>
      )}
    </Sheet>
  );
}

import { useState } from 'react';
import { ChevronRight } from '@/components/icons';
import { SECTION_HEADING } from '@/components/pageKit';
import { cn } from '@/lib/utils';

/**
 * The small count beside a section heading, drawn like the count beside "Changed files" on the
 * Project detail Git tab. Red when it counts something failing.
 */
export function SectionCount({
  label,
  tone = 'neutral',
  children,
}: {
  /** What the number means, for assistive tech. */
  label?: string;
  tone?: 'neutral' | 'destructive';
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <span
      aria-label={label}
      className={cn(
        'shrink-0 rounded-full px-1.5 text-[10px] font-semibold leading-4 tabular-nums',
        tone === 'destructive'
          ? 'bg-destructive/15 text-destructive'
          : 'bg-foreground/[0.07] text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}

/** The least a dragged section keeps, header included. Matches the `min-h-[7rem]` below. */
const SECTION_MIN_HEIGHT = 112;
/** How far one arrow key press moves a splitter. */
const KEY_STEP = 16;
/**
 * With the primary section folded nothing takes the height left over, so the last open section
 * grows into it. Otherwise a section kept at a dragged height would scroll its own content while
 * the space under it sat empty.
 */
const FILL_WHEN_PRIMARY_FOLDED = '[[data-primary]:not([data-open])~&:not(:has(~[data-open]))]:grow';

/**
 * One folding section of the Source control tab. A folded section renders nothing below its
 * header, so whatever it fetches stays quiet until it is opened. An open section is as tall as
 * what it shows, or as tall as the user dragged it, and scrolls on its own once the panel runs
 * out of room; the primary one takes whatever height is left over and keeps at least about half
 * the panel until the user sizes the others by hand.
 */
export function SourceSection({
  id,
  title,
  open,
  onToggle,
  primary = false,
  height,
  resized = false,
  splitter,
  count,
  countLabel,
  countTone = 'default',
  actions,
  children,
}: {
  id: string;
  title: string;
  open: boolean;
  onToggle: () => void;
  /** Fills the height the other sections leave, for the section people work in most. */
  primary?: boolean;
  /** The height in pixels the user dragged this section to. Ignored for the primary one. */
  height?: number;
  /** Some open section here was sized by hand, so the primary one lets go of its half. */
  resized?: boolean;
  /** The handle on this section's top border that resizes the sections around it. */
  splitter?: React.ReactNode;
  /** A small number beside the title (changed files, unpushed commits). */
  count?: number;
  /** What the number means, for assistive tech. */
  countLabel?: string;
  /** Red when the number is something failing rather than something pending. */
  countTone?: 'default' | 'destructive';
  /** Buttons for this section, shown in its header while it is open. */
  actions?: React.ReactNode;
  children: React.ReactNode;
}): React.JSX.Element {
  const bodyId = `source-section-${id}`;
  const sized = open && !primary && height !== undefined;
  return (
    <section
      aria-label={title}
      data-source-section={id}
      data-open={open || undefined}
      data-primary={primary || undefined}
      // Only the basis inline: a `flex` shorthand here would pin the grow to 0 over any class.
      style={sized ? { flexBasis: `${height}px` } : undefined}
      className={cn(
        // The hairline above each section is an inset shadow, so the global border colour
        // can't repaint it. The first section sits right under the branch bar's own line.
        'relative flex flex-col shadow-[inset_0_1px_0_hsl(var(--border)/0.6)] first:shadow-none',
        !open
          ? 'shrink-0'
          : primary
            ? cn('flex-1', resized ? 'min-h-[7rem]' : 'min-h-[45%]')
            : cn(
                'min-h-[7rem]',
                sized ? 'shrink grow-0' : 'flex-initial',
                FILL_WHEN_PRIMARY_FOLDED,
              ),
      )}
    >
      {splitter}
      <div className="flex h-8 shrink-0 items-center gap-1 pl-1.5 pr-1.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={bodyId}
          className="group/fold flex h-6 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-full px-1.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <ChevronRight
            className={cn(
              'h-2.5 w-2.5 shrink-0 text-muted-foreground/60 transition-transform duration-150 group-hover/fold:text-muted-foreground motion-reduce:transition-none',
              open && 'rotate-90',
            )}
          />
          <span
            className={cn(
              SECTION_HEADING,
              'truncate transition-colors group-hover/fold:text-foreground/80',
              open && 'text-muted-foreground',
            )}
          >
            {title}
          </span>
          {count ? (
            <SectionCount
              label={countLabel}
              tone={countTone === 'destructive' ? 'destructive' : 'neutral'}
            >
              {count > 99 ? '99+' : count}
            </SectionCount>
          ) : null}
        </button>
        {open && actions ? (
          <span className="flex shrink-0 items-center gap-0.5">{actions}</span>
        ) : null}
      </div>
      {open ? (
        <div id={bodyId} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {children}
        </div>
      ) : null}
    </section>
  );
}

/**
 * The drag handle on the border between two sections. It moves height from one open section to
 * the other: the nearest open one above it (`upper`) and the nearest open one below (`lower`),
 * so folded headers in between just ride along. Arrow keys nudge it, a double click undoes it.
 */
export function SourceSectionSplitter({
  containerRef,
  upper,
  lower,
  onResize,
  onReset,
}: {
  /** Holds the sections, to measure them where the drag starts. */
  containerRef: React.RefObject<HTMLElement | null>;
  upper: string;
  lower: string;
  /** The new heights of the two sections, in pixels. */
  onResize: (upper: number, lower: number) => void;
  /** Lets both sections go back to sizing themselves. */
  onReset: () => void;
}): React.JSX.Element {
  const [dragging, setDragging] = useState(false);

  function measure(): [number, number] | null {
    const container = containerRef.current;
    const above = container?.querySelector<HTMLElement>(`[data-source-section="${upper}"]`);
    const below = container?.querySelector<HTMLElement>(`[data-source-section="${lower}"]`);
    if (!above || !below) return null;
    return [above.getBoundingClientRect().height, below.getBoundingClientRect().height];
  }

  function resize([above, below]: [number, number], delta: number): void {
    const moved = Math.min(below - SECTION_MIN_HEIGHT, Math.max(SECTION_MIN_HEIGHT - above, delta));
    onResize(Math.round(above + moved), Math.round(below - moved));
  }

  function startDrag(event: React.PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return;
    const start = measure();
    if (!start) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startY = event.clientY;
    setDragging(true);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    const onMove = (move: PointerEvent): void => resize(start, move.clientY - startY);
    const onUp = (up: PointerEvent): void => {
      handle.releasePointerCapture(up.pointerId);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setDragging(false);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  }

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize sections"
      tabIndex={0}
      onPointerDown={startDrag}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        const start = measure();
        if (!start) return;
        event.preventDefault();
        resize(start, event.key === 'ArrowUp' ? -KEY_STEP : KEY_STEP);
      }}
      className="group/splitter absolute inset-x-0 -top-1 z-20 flex h-2 cursor-row-resize items-center focus-visible:outline-none"
    >
      <span
        className={cn(
          'h-px w-full transition-colors',
          dragging
            ? 'bg-primary'
            : 'bg-transparent group-hover/splitter:bg-primary/60 group-focus-visible/splitter:bg-primary',
        )}
      />
    </div>
  );
}

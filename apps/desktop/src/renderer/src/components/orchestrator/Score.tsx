import {
  type ActivityEntry,
  type AgentTeam,
  type RunScore,
  runScore,
  type ScoreBar,
  type ScoreMark,
  type ScoreMarkKind,
  type ScoreRow,
  scoreScale,
} from '@runova/core';
import { useEffect, useMemo, useState } from 'react';
import { CliLogo } from '@/components/cliLogos';
import { TerminalSquare, UserRound } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { clock, duration, type SeatStatus, STAGE_INFO } from './runText';

/**
 * The run as a conductor's score: a line for everyone on the team, time from left to right. A bar
 * is a stretch of work, so what ran side by side stands above each other. A merged task draws a
 * bar line through everybody's part, and a long wait is folded to a rest.
 */

const MARKS: Record<ScoreMarkKind, { label: string; className: string }> = {
  red: {
    label: 'New tests fail, as they should',
    className: 'rounded-full bg-popover ring-2 ring-inset ring-destructive',
  },
  green: { label: 'Tests pass', className: 'rounded-full bg-success' },
  setback: { label: 'Sent back', className: 'rotate-45 rounded-[2px] bg-warning' },
  question: {
    label: 'Asked something',
    className: 'rounded-full bg-popover ring-2 ring-inset ring-warning',
  },
  answer: { label: 'Answered', className: 'rounded-full bg-foreground/70' },
  merged: { label: 'Merged', className: 'rounded-[2px] bg-foreground/70' },
  plan: { label: 'Decided', className: 'rotate-45 rounded-[2px] bg-foreground/45' },
  message: { label: 'Message', className: 'rounded-full bg-foreground/35' },
  problem: { label: 'Problem', className: 'rotate-45 rounded-[2px] bg-destructive' },
};

/** Minutes between two times on the axis. The smallest that leaves at most six is used. */
const TICKS = [1, 2, 5, 10, 15, 30, 60, 120, 240, 480, 1440];
/** Closer together than this, in parts of the width, two times would touch. */
const TICK_GAP = 0.09;

const percent = (value: number): string => `${(value * 100).toFixed(3)}%`;

function axisTimes(score: RunScore, at: (time: number) => number): number[] {
  const worked = Math.max(1, (score.end - score.start) / 60_000);
  const step = (TICKS.find((minutes) => worked / minutes <= 6) ?? 1440) * 60_000;
  const offset = new Date(score.start).getTimezoneOffset() * 60_000;
  const times = [score.start];
  for (
    let time = Math.ceil((score.start - offset) / step) * step + offset, count = 0;
    time < score.end && count < 500;
    time += step, count += 1
  ) {
    const last = times.at(-1) as number;
    if (at(time) - at(last) >= TICK_GAP && at(time) <= 1 - TICK_GAP / 2) times.push(time);
  }
  return times;
}

interface Hover {
  row: ScoreRow;
  bar?: ScoreBar;
  mark?: ScoreMark;
}

function hoverText({ row, bar, mark }: Hover, end: number): string {
  if (bar) {
    const length = duration((bar.end ?? end) - bar.start);
    const { label } = STAGE_INFO[bar.stage];
    const what = bar.stage === 'review' ? 'reviewing' : label.toLowerCase();
    return `${row.name}, ${what} ${bar.taskId}, ${length}${bar.end === null ? ' so far' : ''}`;
  }
  if (!mark) return '';
  const more = mark.count > 1 ? ` and ${mark.count - 1} more` : '';
  return `${clock(mark.at)}, ${row.name}: ${mark.label || MARKS[mark.kind].label}${more}`;
}

function Legend(): React.JSX.Element {
  const swatch = 'inline-block h-2 w-2';
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {Object.values(STAGE_INFO).map((stage) => (
        <span key={stage.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className="h-2 w-3.5 rounded-[3px]"
            style={{ background: `hsl(${stage.tone})` }}
          />
          {stage.label}
        </span>
      ))}
      {(['red', 'green', 'question', 'setback'] as const).map((kind) => (
        <span key={kind} className="inline-flex items-center gap-1.5">
          <span aria-hidden className={cn(swatch, MARKS[kind].className)} />
          {MARKS[kind].label}
        </span>
      ))}
    </span>
  );
}

export interface ScoreProps {
  entries: readonly ActivityEntry[];
  team: AgentTeam;
  start: number;
  /** Null: the run is still going, and the score grows with the clock. */
  end: number | null;
  /** What an agent is doing right now, under its name. */
  statusOf?: (seatId: string) => SeatStatus;
  onOpenTerminal?: (tabId: string) => void;
  selectedTask?: string | null;
  onSelectTask?: (taskId: string) => void;
  /** Only the lines and bars, for a card in a list. */
  compact?: boolean;
}

/** The time, every few seconds while something runs, so bars grow. */
export function useNow(live: boolean, everyMs = 5_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [live, everyMs]);
  return now;
}

export function Score({
  entries,
  team,
  start,
  end,
  statusOf,
  onOpenTerminal,
  selectedTask = null,
  onSelectTask,
  compact = false,
}: ScoreProps): React.JSX.Element {
  const live = end === null;
  const now = useNow(live);
  const score = useMemo(
    () => runScore(entries, team, { start, now: end ?? now, over: end !== null }),
    [entries, team, start, end, now],
  );
  const scale = useMemo(() => scoreScale(score), [score]);
  const [hover, setHover] = useState<Hover | null>(null);
  const times = useMemo(() => (compact ? [] : axisTimes(score, scale.at)), [compact, score, scale]);
  const merges = score.rows.flatMap((row) => row.marks.filter((mark) => mark.kind === 'merged'));
  const leave = (): void => setHover(null);

  const rowHeight = compact ? 'h-3.5' : 'h-11';
  const tracks = (
    <div className="relative min-w-0 flex-1" onMouseLeave={leave}>
      {/* Behind the parts: folded waits, the bar lines of merged tasks, and where "now" is. */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        {scale.rests.map((rest) => (
          <span
            key={rest.start}
            className="absolute inset-y-0 bg-[repeating-linear-gradient(115deg,hsl(var(--foreground)/0.07)_0_2px,transparent_2px_6px)]"
            style={{
              left: percent(scale.at(rest.start)),
              width: percent(scale.at(rest.end) - scale.at(rest.start)),
            }}
          />
        ))}
        {merges.map((mark) => (
          <span
            key={mark.id}
            className={cn(
              'absolute inset-y-0 w-px',
              selectedTask && mark.taskId !== selectedTask ? 'bg-foreground/8' : 'bg-foreground/25',
            )}
            style={{ left: percent(scale.at(mark.at)) }}
          />
        ))}
        {live ? (
          <span className="absolute inset-y-0 right-0 w-px bg-primary shadow-[0_0_10px_hsl(var(--primary))]" />
        ) : null}
      </div>
      {score.rows.map((row) => (
        <div key={row.id} className={cn('relative', rowHeight)}>
          <span
            aria-hidden
            className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-foreground/10"
          />
          {row.bars.map((bar) => {
            const left = scale.at(bar.start);
            const width = scale.at(bar.end ?? score.end) - left;
            const dim = selectedTask !== null && bar.taskId !== selectedTask;
            const style = {
              left: percent(left),
              width: percent(width),
              '--stage': STAGE_INFO[bar.stage].tone,
            } as React.CSSProperties;
            const shape = cn(
              'absolute top-1/2 min-w-[3px] -translate-y-1/2 overflow-hidden bg-[hsl(var(--stage))] transition-opacity',
              compact ? 'h-1.5 rounded-[2px]' : 'h-6 rounded-[5px]',
              dim && 'opacity-25',
            );
            if (compact || !onSelectTask) {
              return <span key={bar.id} aria-hidden className={shape} style={style} />;
            }
            return (
              <button
                key={bar.id}
                type="button"
                aria-label={hoverText({ row, bar }, score.end)}
                aria-pressed={bar.taskId === selectedTask}
                onClick={() => onSelectTask(bar.taskId)}
                onMouseEnter={() => setHover({ row, bar })}
                onFocus={() => setHover({ row, bar })}
                onBlur={leave}
                style={style}
                className={cn(
                  shape,
                  'cursor-pointer text-left outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background',
                )}
              >
                {/* Text on its own wash, so it reads on every theme's accent. */}
                <span className="absolute inset-[2px] flex items-center overflow-hidden rounded-[3px] bg-popover/80 px-1.5 font-mono text-[10px] font-semibold text-foreground">
                  {bar.taskId}
                </span>
                {bar.end === null ? (
                  <span
                    aria-hidden
                    className="relay-station-glow absolute inset-y-0 right-0 w-1.5 bg-[hsl(var(--stage))]"
                  />
                ) : null}
              </button>
            );
          })}
          {compact
            ? null
            : row.marks.map((mark) => (
                <span
                  key={mark.id}
                  aria-hidden
                  onMouseEnter={() => setHover({ row, mark })}
                  style={{ left: percent(scale.at(mark.at)) }}
                  className={cn(
                    'absolute top-1/2 flex h-5 w-3 -translate-x-1/2 -translate-y-1/2 items-center justify-center transition-opacity',
                    selectedTask !== null && mark.taskId !== selectedTask && 'opacity-25',
                  )}
                >
                  <span className={cn('h-2 w-2', MARKS[mark.kind].className)} />
                </span>
              ))}
        </div>
      ))}
    </div>
  );

  if (compact) {
    return (
      <div aria-hidden className="flex">
        {tracks}
      </div>
    );
  }

  return (
    <section aria-label="Who worked on what, and when" className="space-y-2">
      <div className="flex">
        <ul aria-label="The team" className="w-[12.5rem] shrink-0 pr-3">
          {score.rows.map((row) => {
            const status = statusOf?.(row.id);
            const tabId = status?.tabId;
            return (
              <li key={row.id} className={cn('flex items-center gap-2', rowHeight)}>
                <span className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06]">
                  {row.cliId ? (
                    <CliLogo cliId={row.cliId} className="h-3.5 w-3.5" />
                  ) : (
                    <UserRound className="h-3 w-3 text-muted-foreground" />
                  )}
                  {status?.live ? (
                    <span
                      aria-hidden
                      className="relay-station-glow absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full bg-primary ring-2 ring-background"
                    />
                  ) : null}
                </span>
                <span className="min-w-0 flex-1 leading-tight">
                  <SimpleTooltip label={row.pick}>
                    <span className="block truncate text-[12.5px] font-medium">{row.name}</span>
                  </SimpleTooltip>
                  <span
                    className={cn(
                      'block truncate text-[10.5px]',
                      status?.tone === 'warning' ? 'text-warning' : 'text-muted-foreground',
                    )}
                  >
                    {status?.text || row.role}
                  </span>
                </span>
                {tabId && onOpenTerminal ? (
                  <SimpleTooltip label="Open its terminal">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Open the terminal of ${row.name}`}
                      onClick={() => onOpenTerminal(tabId)}
                    >
                      <TerminalSquare />
                    </Button>
                  </SimpleTooltip>
                ) : null}
              </li>
            );
          })}
        </ul>
        {tracks}
      </div>
      <div className="flex">
        <span className="w-[12.5rem] shrink-0" />
        <div className="relative h-4 flex-1 text-[10px] text-muted-foreground tabular-nums">
          {times.map((time) => (
            <span
              key={time}
              className={cn('absolute', time !== score.start && '-translate-x-1/2')}
              style={{ left: percent(scale.at(time)) }}
            >
              {clock(time)}
            </span>
          ))}
          <span className="absolute right-0">{live ? 'now' : clock(score.end)}</span>
        </div>
      </div>
      {/* What the pointer or the focus is on. The legend keeps its place while nothing is. */}
      <div className="flex min-h-5 items-center text-[11px] text-muted-foreground">
        {hover ? (
          <span className="truncate text-foreground">{hoverText(hover, score.end)}</span>
        ) : (
          <Legend />
        )}
      </div>
    </section>
  );
}

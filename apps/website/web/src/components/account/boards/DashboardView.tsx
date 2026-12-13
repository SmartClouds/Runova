import { ChartNoAxesColumn } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { SimpleTooltip } from '@/components/ui/tooltip';
import {
  type BoardFilter,
  boardStats,
  labelColor,
  NOBODY,
  type StatRow,
  shortDayText,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { EmptyState } from '../ui';
import { useBoard } from './context';
import { Avatar } from './parts';
import { Sheet, type ViewProps } from './view';

const PANEL = 'rounded-box bg-foreground/[0.035] p-4 ring-1 ring-foreground/[0.07] ring-inset';

/** A headline number that opens the cards it counts. */
function Tile({
  value,
  label,
  note,
  tone,
  onOpen,
}: {
  value: number;
  label: string;
  note?: string;
  tone?: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={value === 0}
      className={cn(
        PANEL,
        'flex flex-col text-left outline-none transition-colors duration-[120ms] focus-visible:ring-2 focus-visible:ring-ring enabled:hover:bg-foreground/[0.07]',
      )}
    >
      <span
        className={cn(
          'font-bold font-display text-3xl leading-none tracking-tight',
          value > 0 && tone,
        )}
      >
        {value}
      </span>{' '}
      <span className="mt-2 font-medium text-sm">{label}</span>
      {note && <span className="mt-0.5 text-muted-foreground text-xs">{note}</span>}
    </button>
  );
}

function Panel({
  title,
  legend,
  className,
  children,
}: {
  title: string;
  legend?: { label: string; mark: string }[];
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={cn(PANEL, className)}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="font-sans font-semibold text-sm tracking-normal">{title}</h3>
        {legend && (
          <ul className="flex gap-3 text-muted-foreground text-xs">
            {legend.map(({ label, mark }) => (
              <li key={label} className="flex items-center gap-1.5">
                <span aria-hidden className={cn('size-2.5 rounded-full', mark)} />
                {label}
              </li>
            ))}
          </ul>
        )}
      </div>
      {children}
    </section>
  );
}

const OPEN = 'bg-severity-info';
const DONE = 'bg-success';
const LATE = 'bg-destructive';

/** A bar for each row, in two parts that add up to its length, and the same in numbers beside it. */
function Bars({
  rows,
  heads,
  parts,
  mark,
  onOpen,
  plain = () => false,
}: {
  rows: StatRow[];
  /** What a row is, and what the two numbers are. */
  heads: [string, string, string];
  parts: (row: StatRow) => [{ value: number; mark: string }, { value: number; mark: string }];
  mark?: (row: StatRow) => ReactNode;
  onOpen?: (row: StatRow) => void;
  /** The rows no filter can ask for. */
  plain?: (row: StatRow) => boolean;
}) {
  const most = Math.max(
    1,
    ...rows.map((row) => parts(row).reduce((sum, part) => sum + part.value, 0)),
  );
  return (
    <table className="w-full table-fixed text-sm">
      <colgroup>
        <col className="w-[38%]" />
        <col className="w-10" />
        <col className="w-10" />
        <col />
      </colgroup>
      <thead className="sr-only">
        <tr>
          {heads.map((head) => (
            <th key={head} scope="col">
              {head}
            </th>
          ))}
          <td />
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const [first, second] = parts(row);
          const label = `${first.value} ${heads[1].toLowerCase()}, ${second.value} ${heads[2].toLowerCase()}`;
          const name = (
            <>
              {mark?.(row)}
              <span className="truncate">{row.name}</span>
            </>
          );
          return (
            <tr key={row.id} className="group/row">
              <th scope="row" className="py-1 pr-3 text-left font-normal">
                {onOpen && !plain(row) ? (
                  <button
                    type="button"
                    onClick={() => onOpen(row)}
                    className="flex max-w-full items-center gap-2 rounded-full outline-none transition-colors hover:text-primary focus-visible:text-primary"
                  >
                    {name}
                  </button>
                ) : (
                  <span className="flex items-center gap-2">{name}</span>
                )}
              </th>
              <td className="pr-2 text-right font-medium tabular-nums">{first.value}</td>
              <td className="pr-3 text-right text-muted-foreground tabular-nums">{second.value}</td>
              <td aria-hidden>
                <SimpleTooltip label={`${row.name}: ${label}`}>
                  <span className="flex h-5 w-full items-center gap-[2px]">
                    {[first, second].map(
                      (part, index) =>
                        part.value > 0 && (
                          <span
                            // biome-ignore lint/suspicious/noArrayIndexKey: the two parts of one bar
                            key={index}
                            className={cn(
                              'h-2.5 transition-[width,filter] duration-200 last:rounded-r-full group-hover/row:brightness-110',
                              part.mark,
                            )}
                            style={{ width: `${(part.value / most) * 100}%` }}
                          />
                        ),
                    )}
                  </span>
                </SimpleTooltip>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** How many were done each week. */
function Weeks({ weeks }: { weeks: { from: number; done: number }[] }) {
  const most = Math.max(1, ...weeks.map((week) => week.done));
  return (
    <ol className="flex h-40 items-end gap-2">
      {weeks.map(({ from, done }, index) => {
        const last = index === weeks.length - 1;
        const name = last ? 'This week' : `Week of ${shortDayText(from)}`;
        return (
          <li key={from} className="flex h-full min-w-0 flex-1 flex-col justify-end">
            <SimpleTooltip label={`${name}: ${done} done`}>
              <span className="group/week flex min-h-0 flex-1 flex-col justify-end">
                <span className="sr-only">{`${name}: ${done} done`}</span>
                <span aria-hidden className="mb-1 text-center font-medium text-xs tabular-nums">
                  {done > 0 && (last || done === most) ? done : ''}
                </span>
                <span
                  aria-hidden
                  className={cn(
                    'mx-auto w-full max-w-9 rounded-t-inner transition-[filter] group-hover/week:brightness-115',
                    done > 0 ? DONE : 'bg-foreground/15',
                  )}
                  style={{ height: done > 0 ? `${Math.max(4, (done / most) * 100)}%` : 2 }}
                />
              </span>
            </SimpleTooltip>
            <span
              aria-hidden
              className="mt-1.5 truncate border-foreground/10 border-t pt-1.5 text-center text-[0.68rem] text-muted-foreground"
            >
              {last ? 'This week' : shortDayText(from)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The board in numbers. Each of them opens the cards behind it. */
export default function DashboardView({ cards, now, filter, setView }: ViewProps) {
  const { content, shared } = useBoard();
  const stats = useMemo(() => boardStats(content, cards, now), [content, cards, now]);
  const open = (change: Partial<BoardFilter>) => setView('table', { ...filter, ...change });
  const split = (row: StatRow): ReturnType<Parameters<typeof Bars>[0]['parts']> => [
    { value: row.open - row.overdue, mark: OPEN },
    { value: row.overdue, mark: LATE },
  ];
  if (stats.total === 0)
    return (
      <Sheet className="justify-center">
        <EmptyState icon={<ChartNoAxesColumn />} title="Nothing to count">
          {content.cards.length === 0
            ? 'Once the board has cards, this shows how they are getting on.'
            : 'No card fits the filter.'}
        </EmptyState>
      </Sheet>
    );
  const share = Math.round((stats.done / stats.total) * 100);
  return (
    <Sheet>
      <div className="board-scroll min-h-0 flex-1 overflow-y-auto p-3 sm:p-5">
        <div className="mx-auto max-w-6xl space-y-3 sm:space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <Tile
              value={stats.open}
              label="Open"
              note={stats.noDate > 0 ? `${stats.noDate} without a due date` : 'All with a due date'}
              onOpen={() => open({ done: 'open' })}
            />
            <Tile
              value={stats.overdue}
              label="Overdue"
              note={stats.overdue === 0 ? 'Nothing is late' : 'Past the due date, not done'}
              tone="text-[hsl(4_90%_74%)]"
              onOpen={() => open({ due: 'overdue' })}
            />
            <Tile
              value={stats.thisWeek}
              label="Due soon"
              note="In the next 7 days"
              onOpen={() => open({ due: 'week' })}
            />
            <Tile
              value={stats.done}
              label="Done"
              note={`${share}% of ${stats.total} cards`}
              tone="text-success"
              onOpen={() => open({ done: 'done' })}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2">
            <Panel
              title="Cards by list"
              legend={[
                { label: 'Open', mark: OPEN },
                { label: 'Done', mark: DONE },
              ]}
            >
              <Bars
                rows={stats.lists}
                heads={['List', 'Open', 'Done']}
                parts={(row) => [
                  { value: row.open, mark: OPEN },
                  { value: row.done, mark: DONE },
                ]}
              />
            </Panel>
            <Panel title="Done each week">
              <Weeks weeks={stats.weeks} />
            </Panel>
            {!shared && stats.people.length > 0 && (
              <Panel
                title="Open cards by person"
                legend={[
                  { label: 'On time', mark: OPEN },
                  { label: 'Overdue', mark: LATE },
                ]}
              >
                <Bars
                  rows={stats.people}
                  heads={['Person', 'On time', 'Overdue']}
                  parts={split}
                  mark={(row) =>
                    row.id === 0 ? (
                      <span
                        aria-hidden
                        className="size-6 shrink-0 rounded-full border border-foreground/30 border-dashed"
                      />
                    ) : (
                      <Avatar person={{ userId: row.id, displayName: row.name }} size="xs" />
                    )
                  }
                  onOpen={(row) =>
                    open({ memberIds: [row.id === 0 ? NOBODY : row.id], done: 'open' })
                  }
                />
              </Panel>
            )}
            {stats.labels.some((row) => row.id !== 0) && (
              <Panel
                title="Open cards by label"
                legend={[
                  { label: 'On time', mark: OPEN },
                  { label: 'Overdue', mark: LATE },
                ]}
              >
                <Bars
                  rows={stats.labels}
                  heads={['Label', 'On time', 'Overdue']}
                  parts={split}
                  mark={(row) => (
                    <span
                      aria-hidden
                      className="size-2.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor: row.color ? labelColor(row.color).solid : 'transparent',
                        boxShadow: row.color ? undefined : 'inset 0 0 0 1px currentColor',
                      }}
                    />
                  )}
                  plain={(row) => row.id === 0}
                  onOpen={(row) => open({ labelIds: [row.id], done: 'open' })}
                />
              </Panel>
            )}
          </div>
          <p className="text-muted-foreground text-xs">
            {cards.length < content.cards.length
              ? 'Only the cards that fit the filter are counted. '
              : ''}
            Archived cards and templates are not counted.
          </p>
        </div>
      </div>
    </Sheet>
  );
}

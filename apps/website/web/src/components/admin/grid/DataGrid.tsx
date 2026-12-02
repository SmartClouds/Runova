// biome-ignore-all lint/a11y/noRedundantRoles: phones restyle the table with CSS, and some browsers then drop its meaning unless the roles are written out.
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { type RowAction, RowMenu } from './RowMenu';
import type { Selection } from './useSelection';

export interface Column<T> {
  id: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** The API sort this column orders by, and the direction a first press asks for. */
  sort?: { key: string; first: 'asc' | 'desc' };
  /** The cell that names the row. */
  rowHeader?: boolean;
  /** Where it goes in a phone's card: the heading, the line under it, or a labelled line. */
  card: 'title' | 'meta' | 'field';
  align?: 'end';
  className?: string;
}

export interface GridSort {
  /** '' for the list's own order. */
  value: string;
  /** What '' stands for, such as `-createdAt`; '' when no column shows that order. */
  defaultValue: string;
  onChange: (value: string) => void;
}

/** What a press on a column's header asks for: its first direction, the other, then the default. */
export function nextSort(
  { key, first }: NonNullable<Column<unknown>['sort']>,
  value: string,
  defaultValue: string,
): string {
  const [one, other] = first === 'asc' ? [key, `-${key}`] : [`-${key}`, key];
  const current = value || defaultValue;
  // The column the default orders by has no third state: it flips.
  const ownsDefault = defaultValue === one || defaultValue === other;
  let next = one;
  if (current === one) next = other;
  else if (current === other && !ownsDefault) next = '';
  return next === defaultValue ? '' : next;
}

interface DataGridProps<T> {
  caption: string;
  columns: Column<T>[];
  /** Null until the first page arrives. */
  rows: T[] | null;
  rowKey: (row: T) => number;
  /** What the row's checkbox and menu call it. */
  rowName?: (row: T) => string;
  loading: boolean;
  /** Shown in place of the rows when there are none. */
  empty: ReactNode;
  sort?: GridSort;
  selection?: Selection<T>;
  /** Why a row can not be selected, for those that can not. */
  unselectable?: (row: T) => string;
  rowActions?: (row: T) => RowAction[];
}

const CHECKBOX = 'size-4 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed';

const CARD: Record<Column<unknown>['card'], string> = {
  title: 'max-md:order-1 max-md:min-w-0 max-md:basis-full',
  meta: 'max-md:order-2',
  field:
    'max-md:order-3 max-md:flex max-md:basis-full max-md:justify-between max-md:gap-4 max-md:before:shrink-0 max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]',
};

function SelectPage<T>({ selection }: { selection: Selection<T> }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = selection.all === 'some';
  }, [selection.all]);
  return (
    <label className="flex items-center gap-2">
      <input
        ref={box}
        type="checkbox"
        className={CHECKBOX}
        checked={selection.all === 'all'}
        onChange={selection.togglePage}
      />
      <span className="sr-only max-md:not-sr-only">Select all on this page</span>
    </label>
  );
}

/**
 * An admin list as a table: sortable headers, a checkbox a row and a "..." menu where the list
 * has them. Below 768px each row is a card, from the same markup.
 */
export function DataGrid<T>({
  caption,
  columns,
  rows,
  rowKey,
  rowName = (row) => String(rowKey(row)),
  loading,
  empty,
  sort,
  selection,
  unselectable,
  rowActions,
}: DataGridProps<T>) {
  const reasonId = useId();
  if (rows === null && !loading) return null;
  const width = columns.length + (selection ? 1 : 0) + (rowActions ? 1 : 0);

  return (
    <TooltipProvider>
      <div
        className={cn(
          'md:overflow-x-auto md:rounded-box md:border',
          loading && rows && 'opacity-60 transition-opacity duration-[120ms]',
        )}
      >
        <table role="table" aria-busy={loading} className="w-full text-left text-sm max-md:block">
          <caption className="sr-only">{caption}</caption>
          <thead role="rowgroup" className="text-muted-foreground max-md:block md:bg-muted/50">
            <tr
              role="row"
              className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-2 max-md:pb-3"
            >
              {selection && (
                <th
                  role="columnheader"
                  scope="col"
                  className="w-10 px-3 py-2.5 font-medium max-md:me-2 max-md:w-auto max-md:p-0 max-md:ps-4"
                >
                  <SelectPage selection={selection} />
                </th>
              )}
              {columns.map((column) => {
                const key = column.sort?.key;
                const current = sort ? sort.value || sort.defaultValue : '';
                const direction =
                  key && current === key
                    ? 'ascending'
                    : key && current === `-${key}`
                      ? 'descending'
                      : undefined;
                const Arrow =
                  direction === 'ascending'
                    ? ArrowUp
                    : direction === 'descending'
                      ? ArrowDown
                      : ChevronsUpDown;
                return (
                  <th
                    key={column.id}
                    role="columnheader"
                    scope="col"
                    aria-sort={direction}
                    className={cn(
                      'whitespace-nowrap px-3 py-2.5 font-medium',
                      column.align === 'end' && 'md:text-end',
                      column.sort && sort ? 'max-md:p-0' : 'max-md:sr-only',
                    )}
                  >
                    {column.sort && sort ? (
                      <button
                        type="button"
                        className={cn(
                          'inline-flex items-center gap-1 whitespace-nowrap rounded-full font-medium transition-colors duration-[120ms] hover:text-foreground max-md:border max-md:px-3 max-md:py-1',
                          direction && 'text-foreground',
                        )}
                        onClick={() =>
                          column.sort &&
                          sort.onChange(nextSort(column.sort, sort.value, sort.defaultValue))
                        }
                      >
                        {column.header}
                        <Arrow
                          className={cn('size-3.5 shrink-0', !direction && 'opacity-40')}
                          aria-hidden="true"
                        />
                      </button>
                    ) : (
                      column.header
                    )}
                  </th>
                );
              })}
              {rowActions && (
                <th role="columnheader" scope="col" className="w-12 max-md:sr-only">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody role="rowgroup" className="max-md:grid max-md:gap-2">
            {(rows === null || rows.length === 0) && (
              <tr role="row" className="max-md:block md:border-t">
                <td
                  role="cell"
                  colSpan={width}
                  className="px-4 py-10 text-center text-muted-foreground max-md:block max-md:rounded-box max-md:border"
                >
                  {rows === null ? (
                    <>
                      <p>Loading.</p>
                      <div aria-hidden="true" className="mx-auto mt-4 grid max-w-sm gap-2">
                        {['w-full', 'w-4/5', 'w-3/5'].map((size) => (
                          <div
                            key={size}
                            className={cn('h-3 animate-pulse rounded-full bg-muted', size)}
                          />
                        ))}
                      </div>
                    </>
                  ) : (
                    empty
                  )}
                </td>
              </tr>
            )}
            {rows?.map((row) => {
              const selected = selection?.isSelected(row) ?? false;
              const blocked = selection !== undefined && !selection.isSelectable(row);
              const reason = blocked ? unselectable?.(row) : undefined;
              return (
                <tr
                  key={rowKey(row)}
                  role="row"
                  data-selected={selected || undefined}
                  className={cn(
                    'transition-colors duration-[120ms] max-md:relative max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1.5 max-md:rounded-box max-md:border max-md:px-4 max-md:py-3 md:border-t md:hover:bg-muted/30',
                    selection && 'max-md:ps-11',
                    rowActions && 'max-md:pe-12',
                    selected && 'bg-primary/[0.08] max-md:border-primary/40 md:hover:bg-primary/10',
                  )}
                >
                  {selection && (
                    <td
                      role="cell"
                      className="w-10 px-3 py-2.5 max-md:absolute max-md:top-3.5 max-md:left-4 max-md:w-auto max-md:p-0"
                    >
                      <input
                        type="checkbox"
                        className={CHECKBOX}
                        aria-label={`Select ${rowName(row)}`}
                        aria-describedby={reason ? `${reasonId}-${rowKey(row)}` : undefined}
                        checked={selected}
                        disabled={blocked}
                        onChange={() => selection.toggle(row)}
                      />
                      {reason && (
                        <span id={`${reasonId}-${rowKey(row)}`} className="sr-only">
                          {reason}
                        </span>
                      )}
                    </td>
                  )}
                  {columns.map((column) => {
                    const Cell = column.rowHeader ? 'th' : 'td';
                    return (
                      <Cell
                        key={column.id}
                        role={column.rowHeader ? 'rowheader' : 'cell'}
                        scope={column.rowHeader ? 'row' : undefined}
                        data-label={column.header}
                        className={cn(
                          'px-3 py-2.5 align-middle font-normal max-md:block max-md:p-0',
                          column.align === 'end' && 'md:text-end',
                          CARD[column.card],
                          column.className,
                        )}
                      >
                        <div className="contents max-md:block max-md:min-w-0 max-md:[overflow-wrap:anywhere]">
                          {column.cell(row)}
                        </div>
                      </Cell>
                    );
                  })}
                  {rowActions && (
                    <td
                      role="cell"
                      className="w-12 px-2 py-1.5 text-end max-md:absolute max-md:top-2 max-md:right-2 max-md:w-auto max-md:p-0"
                    >
                      <RowMenu name={rowName(row)} actions={rowActions(row)} />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </TooltipProvider>
  );
}

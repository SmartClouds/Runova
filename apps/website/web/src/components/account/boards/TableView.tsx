// biome-ignore-all lint/a11y/useSemanticElements: a real table can not leave out the rows that are off the screen
// biome-ignore-all lint/a11y/useFocusableInteractive: what is in a cell takes the focus, as in a table
import { ArrowDown, ArrowUp, Check, SquareKanban } from 'lucide-react';
import { type CSSProperties, memo, type ReactNode, useId, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  type BoardCard,
  type BoardField,
  fieldText,
  fromFields,
  inOrder,
  labelColor,
  NO_FILTER,
  sortCards,
  type TableColumn,
  type TableSort,
  toFields,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppInput } from '../fields';
import { EmptyState, relativeTime } from '../ui';
import { FieldValue } from './CardFields';
import { PeoplePicker } from './CardPickers';
import type { TileLookups } from './CardTile';
import { useBoard, useBoardTools } from './context';
import { LabelList } from './Labels';
import { Avatars, DueChip, LabelChip, PartLabel } from './parts';
import { Lazy, opens, Sheet, type ViewProps } from './view';

interface Column {
  key: TableColumn;
  label: string;
  width: string;
  field?: BoardField;
}

const TITLE = 'clamp(11rem, 34vw, 24rem)';
/** Each row is a grid of its own, so that one off the screen costs nothing. */
const COLUMNS: CSSProperties = { gridTemplateColumns: 'var(--columns)' };

const CELL =
  'flex min-w-0 items-center border-foreground/[0.06] border-b px-3 text-sm transition-colors duration-[120ms]';
const EDIT =
  'flex h-full w-full min-w-0 items-center gap-1 text-left outline-none hover:bg-foreground/[0.05] focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 -mx-3 box-content px-3';

/** When a card starts and is due, without what only its own page has room for. */
function DatesCell({ card, onDone }: { card: BoardCard; onDone: () => void }) {
  const { store } = useBoardTools();
  const ids = { start: useId(), due: useId(), time: useId() };
  const due = card.dueAt ? toFields(card.dueAt) : { date: '', time: '17:00' };
  const [start, setStart] = useState(card.startAt ? toFields(card.startAt).date : '');
  const [day, setDay] = useState(due.date);
  const [time, setTime] = useState(due.time);
  // A start that was not touched keeps the hour it has.
  const same = card.startAt && toFields(card.startAt).date === start;
  const startAt = same ? card.startAt : fromFields(start, '00:00');
  const dueAt = fromFields(day, time);
  const backwards = Boolean(startAt && dueAt && startAt > dueAt);
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (backwards) return;
        void store.patchCard(card.id, { startAt, dueAt });
        onDone();
      }}
    >
      <div className="grid grid-cols-[1fr_7.5rem] gap-2">
        <div>
          <PartLabel htmlFor={ids.due}>Due</PartLabel>
          <AppInput
            id={ids.due}
            type="date"
            value={day}
            aria-invalid={backwards || undefined}
            onChange={(event) => setDay(event.target.value)}
          />
        </div>
        <div>
          <PartLabel htmlFor={ids.time}>Time</PartLabel>
          <AppInput
            id={ids.time}
            type="time"
            value={time}
            disabled={!day}
            onChange={(event) => setTime(event.target.value)}
          />
        </div>
      </div>
      <div>
        <PartLabel htmlFor={ids.start}>Start</PartLabel>
        <AppInput
          id={ids.start}
          type="date"
          value={start}
          onChange={(event) => setStart(event.target.value)}
        />
      </div>
      {backwards && (
        <p role="alert" className="text-destructive text-xs">
          The card would be due before it starts.
        </p>
      )}
      <Button type="submit" size="sm" disabled={backwards}>
        Save
      </Button>
    </form>
  );
}

function ListChoice({ card, onDone }: { card: BoardCard; onDone: () => void }) {
  const { content, store } = useBoard();
  return (
    <ul className="space-y-0.5">
      {inOrder(content.lists).map((list) => (
        <li key={list.id}>
          <button
            type="button"
            aria-pressed={list.id === card.listId}
            className="flex w-full items-center gap-2 rounded-inner px-2 py-1.5 text-left text-sm transition-colors hover:bg-foreground/[0.06]"
            onClick={() => {
              if (list.id !== card.listId) void store.moveCard(card.id, list.id, {});
              onDone();
            }}
          >
            <span className="min-w-0 flex-1 truncate">{list.name}</span>
            {list.id === card.listId && <Check className="size-4 text-primary" aria-hidden />}
          </button>
        </li>
      ))}
    </ul>
  );
}

const Row = memo(function Row({
  card,
  columns,
  lookups,
  listName,
  listColor,
  now,
}: {
  card: BoardCard;
  columns: readonly Column[];
  lookups: TileLookups;
  listName: string;
  listColor: string | null;
  now: number;
}) {
  const { store, writable, openCard, cardLink } = useBoardTools();
  const done = card.completedAt !== null;
  const made = card.id > 0;
  const edit = writable && made;

  /** A cell that opens to change what it shows, or only shows it. */
  const cell = (
    label: string,
    shown: ReactNode,
    content: (close: () => void) => ReactNode,
    wide = 'w-72',
  ) =>
    edit ? (
      <Lazy
        label={`${label} of ${card.title}`}
        className={EDIT}
        contentClassName={wide}
        content={content}
      >
        {shown}
      </Lazy>
    ) : (
      shown
    );

  const inColumn = ({ key, label, field }: Column): ReactNode => {
    switch (key) {
      case 'list':
        return cell(
          label,
          <span className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full bg-foreground/30"
              style={listColor ? { backgroundColor: labelColor(listColor).solid } : undefined}
            />
            <span className="truncate">{listName}</span>
          </span>,
          (close) => <ListChoice card={card} onDone={close} />,
          'w-60',
        );
      case 'labels': {
        const labels = card.labelIds.flatMap((id) => lookups.labels.get(id) ?? []);
        return cell(
          label,
          <span className="flex min-w-0 items-center gap-1 overflow-hidden">
            {labels.map((each) => (
              <LabelChip key={each.id} label={each} />
            ))}
          </span>,
          () => (
            <LabelList
              picked={card.labelIds}
              onPick={(id, on) => void store.setLabel(card.id, id, on)}
            />
          ),
        );
      }
      case 'people':
        return cell(
          label,
          <Avatars
            people={card.memberIds.flatMap((id) => lookups.people.get(id) ?? [])}
            most={4}
            ring="ring-background"
          />,
          () => (
            <PeoplePicker
              picked={card.memberIds}
              onPick={(id, on) => void store.setCardMember(card.id, id, on)}
            />
          ),
        );
      case 'due':
        return cell(label, <DueChip card={card} now={now} />, (close) => (
          <DatesCell card={card} onDone={close} />
        ));
      case 'progress':
        return card.checklistItems > 0 ? (
          <span className="text-muted-foreground tabular-nums">
            {card.checklistDone}/{card.checklistItems}
          </span>
        ) : null;
      case 'updated':
        return (
          <span className="truncate text-muted-foreground text-xs">
            {relativeTime(card.updatedAt, now)}
          </span>
        );
      default: {
        if (!field) return null;
        const value = card.fields.find((each) => each.fieldId === field.id)?.value ?? '';
        return cell(
          label,
          <span className={cn('truncate', field.type === 'number' && 'tabular-nums')}>
            {fieldText(field, value)}
          </span>,
          (close) => (
            <FieldValue
              field={field}
              value={value}
              onChange={(next) => {
                void store.setFieldValue(card.id, field.id, next);
                if (field.type !== 'date') close();
              }}
            />
          ),
        );
      }
    }
  };

  return (
    <div role="row" className="board-row group/row grid" style={COLUMNS}>
      <div
        role="rowheader"
        className={cn(
          CELL,
          'sticky left-0 z-10 gap-2.5 border-r bg-background font-normal group-hover/row:bg-[color-mix(in_oklab,hsl(var(--background)),white_4%)]',
        )}
      >
        {edit && (
          <button
            type="button"
            aria-label={done ? `${card.title} is done. Reopen it` : `Mark ${card.title} as done`}
            aria-pressed={done}
            onClick={() => void store.completeCard(card.id, !done)}
            className={cn(
              'grid size-[18px] shrink-0 place-items-center rounded-full border-[1.5px] transition-colors duration-150',
              done
                ? 'border-success bg-success text-success-foreground'
                : 'border-foreground/35 hover:border-success',
            )}
          >
            {done && <Check className="size-3" strokeWidth={3} aria-hidden />}
          </button>
        )}
        <a
          href={cardLink(card.id)}
          onClick={opens(() => made && openCard(card.id))}
          className={cn(
            'min-w-0 truncate py-2 outline-none transition-colors hover:text-primary focus-visible:text-primary',
            done && 'text-muted-foreground',
          )}
        >
          {card.title}
        </a>
      </div>
      {columns.map((column) => (
        <div key={column.key} role="cell" className={CELL}>
          {inColumn(column)}
        </div>
      ))}
    </div>
  );
});

/** A row for each card, with what is on it in columns. What fits a cell is changed right there. */
export default function TableView({
  cards,
  lookups,
  now,
  filter,
  setView,
  sort,
  setSort,
}: ViewProps & { sort: TableSort; setSort: (sort: TableSort) => void }) {
  const { content, shared } = useBoard();
  const columns = useMemo<Column[]>(
    () => [
      { key: 'list', label: 'List', width: '10rem' },
      { key: 'labels', label: 'Labels', width: '12rem' },
      ...(shared ? [] : [{ key: 'people' as const, label: 'People', width: '8rem' }]),
      { key: 'due', label: 'Due', width: '11rem' },
      ...inOrder(content.fields).map(
        (field): Column => ({
          key: `field:${field.id}`,
          label: field.name,
          width: field.type === 'text' ? '12rem' : '8.5rem',
          field,
        }),
      ),
      { key: 'progress', label: 'Checklist', width: '6.5rem' },
      ...(shared ? [] : [{ key: 'updated' as const, label: 'Changed', width: '8rem' }]),
    ],
    [content.fields, shared],
  );
  const widths = columns.map((column) => column.width);
  const rows = useMemo(() => sortCards(content, cards, sort), [content, cards, sort]);
  const lists = useMemo(
    () => new Map(content.lists.map((list) => [list.id, list])),
    [content.lists],
  );
  const next = (key: TableColumn) => {
    if (sort.by !== key) setSort({ by: key, down: false });
    else setSort(sort.down ? { by: 'board', down: false } : { by: key, down: true });
  };
  const head = (key: TableColumn, label: string, sticky = false) => {
    const on = sort.by === key;
    return (
      <div
        key={key}
        role="columnheader"
        aria-sort={on ? (sort.down ? 'descending' : 'ascending') : 'none'}
        className={cn(
          'flex h-9 items-center border-foreground/10 border-b bg-background',
          sticky && 'sticky left-0 z-10 border-r',
        )}
      >
        <button
          type="button"
          onClick={() => next(key)}
          className={cn(
            'flex h-full w-full min-w-0 items-center gap-1 px-3 font-medium text-muted-foreground text-xs outline-none transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 [&_svg]:size-3.5',
            on && 'text-foreground',
          )}
        >
          <span className="truncate">{label}</span>
          {on && (sort.down ? <ArrowDown aria-hidden /> : <ArrowUp aria-hidden />)}
        </button>
      </div>
    );
  };

  if (cards.length === 0)
    return (
      <Sheet className="justify-center">
        <EmptyState
          icon={<SquareKanban />}
          title={content.cards.length === 0 ? 'No cards yet' : 'No card fits the filter'}
          action={
            content.cards.length === 0 ? (
              <Button onClick={() => setView('board')}>Go to the board</Button>
            ) : (
              <Button onClick={() => setView('table', NO_FILTER)}>Show all cards</Button>
            )
          }
        >
          {content.cards.length === 0
            ? 'Cards are made in the lists of the board, and show here as rows.'
            : `There are ${content.cards.length} cards on this board.${filter.due ? ' The filter asks for a due date.' : ''}`}
        </EmptyState>
      </Sheet>
    );
  return (
    <Sheet>
      <div className="board-scroll min-h-0 flex-1 overflow-auto overscroll-contain">
        <div
          role="table"
          aria-label="Cards"
          aria-rowcount={rows.length + 1}
          className="min-w-full"
          style={
            {
              '--columns': `${TITLE} ${widths.slice(0, -1).join(' ')} minmax(${widths.at(-1)}, 1fr)`,
              width: `calc(${[TITLE, ...widths].join(' + ')})`,
            } as CSSProperties
          }
        >
          <div role="row" className="sticky top-0 z-20 grid" style={COLUMNS}>
            {head('title', 'Card', true)}
            {columns.map((column) => head(column.key, column.label))}
          </div>
          {rows.map((card) => {
            const list = lists.get(card.listId);
            return (
              <Row
                key={card.id}
                card={card}
                columns={columns}
                lookups={lookups}
                listName={list?.name ?? ''}
                listColor={list?.color ?? null}
                now={now}
              />
            );
          })}
        </div>
      </div>
    </Sheet>
  );
}

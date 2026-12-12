import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
  draggable,
  dropTargetForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import {
  Archive,
  ArrowDownAZ,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ChevronsLeftRight,
  ChevronsRightLeft,
  Copy,
  MoreHorizontal,
  MoveRight,
  Plus,
  Settings2,
} from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/toast';
import {
  BOARD_LIMITS,
  type BoardCard,
  type BoardList,
  type BoardSummary,
  canWrite,
  cardHref,
  inOrder,
  labelColor,
  placeBeside,
  transport,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppInput } from '../fields';
import { AddCard } from './AddCard';
import { CardTile, type TileLookups } from './CardTile';
import { useConfirm } from './Confirm';
import { useBoardTools } from './context';
import { draggedCard, draggedList, edgeOf, withEdge } from './drag';
import { ListSettings } from './ListSettings';
import type { Direction } from './moves';

const SORTS = [
  { by: 'due', label: 'Due date, first on top' },
  { by: 'title', label: 'Name, A to Z' },
  { by: 'newest', label: 'Newest first' },
  { by: 'created', label: 'Oldest first' },
] as const;

function ListMenu({
  list,
  total,
  onAdd,
  onFold,
}: {
  list: BoardList;
  total: number;
  onAdd: () => void;
  onFold: () => void;
}) {
  const { store } = useBoardTools();
  const { ask, dialog } = useConfirm();
  const [settings, setSettings] = useState(false);
  const [lists, setLists] = useState<BoardList[]>([]);
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const at = lists.findIndex((each) => each.id === list.id);

  // Both are read when the menu opens: a column that listened for them would draw again for nothing.
  const onOpen = (open: boolean) => {
    if (!open) return;
    setLists(inOrder(store.getState().content?.lists ?? []));
    void transport.request<{ items: BoardSummary[] }>('/boards').then((answer) => {
      if (answer.ok)
        setBoards(
          answer.value.items.filter((board) => board.id !== list.boardId && canWrite(board.access)),
        );
    });
  };
  const leave = async (board: BoardSummary) => {
    const answer = await store.moveListToBoard(list.id, board.id);
    if (answer.ok)
      toast(`The list "${list.name}" is on "${board.name}" now.`, {
        action: { label: 'Open it', run: () => window.location.assign(cardHref(board.id)) },
      });
  };

  const shift = (by: -1 | 1) => {
    const beside = lists[at + by];
    const place = beside && placeBeside(lists, list.id, beside.id, by < 0 ? 'before' : 'after');
    if (place) void store.moveList(list.id, place);
  };
  const archive = () => {
    void store.patchList(list.id, { archived: true });
    toast(`The list "${list.name}" is archived with its cards.`, {
      action: { label: 'Undo', run: () => void store.patchList(list.id, { archived: false }) },
    });
  };
  const archiveCards = async () => {
    const yes = await ask({
      title: `Archive all cards in "${list.name}"?`,
      text: `${total} card${total === 1 ? '' : 's'} will leave the board. You can bring each one back from the board's archive.`,
      confirm: 'Archive them',
    });
    if (yes) void store.archiveAllCards(list.id);
  };

  return (
    <>
      <DropdownMenu onOpenChange={onOpen}>
        <DropdownMenuTrigger
          aria-label={`Actions for the list ${list.name}`}
          className="grid size-7 shrink-0 place-items-center rounded-full text-white/70 transition-colors hover:bg-white/15 hover:text-white"
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onSelect={onAdd}>
            <Plus aria-hidden />
            Add a card on top
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setSettings(true)}>
            <Settings2 aria-hidden />
            Name, color and limit
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void store.copyList(list.id)}>
            <Copy aria-hidden />
            Copy the list
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onFold}>
            <ChevronsRightLeft aria-hidden />
            Fold it away
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={at <= 0}
            className="data-[disabled]:opacity-50"
            onSelect={() => shift(-1)}
          >
            <ArrowLeft aria-hidden />
            Move left
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={at === lists.length - 1}
            className="data-[disabled]:opacity-50"
            onSelect={() => shift(1)}
          >
            <ArrowRight aria-hidden />
            Move right
          </DropdownMenuItem>
          <DropdownMenuSub
            label="Move to another board"
            icon={<ArrowLeftRight aria-hidden />}
            disabled={boards.length === 0}
          >
            {boards.map((board) => (
              <DropdownMenuItem key={board.id} onSelect={() => void leave(board)}>
                <span className="truncate">{board.name}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuSub label="Sort cards by" icon={<ArrowDownAZ aria-hidden />}>
            {SORTS.map(({ by, label }) => (
              <DropdownMenuItem key={by} onSelect={() => void store.sortList(list.id, by)}>
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSub>
          <DropdownMenuSub
            label="Move all cards to"
            icon={<MoveRight aria-hidden />}
            disabled={total === 0 || lists.length < 2}
          >
            {lists
              .filter((each) => each.id !== list.id)
              .map((each) => (
                <DropdownMenuItem
                  key={each.id}
                  onSelect={() => void store.moveAllCards(list.id, each.id)}
                >
                  <span className="truncate">{each.name}</span>
                </DropdownMenuItem>
              ))}
          </DropdownMenuSub>
          <DropdownMenuItem
            disabled={total === 0}
            className="data-[disabled]:opacity-50"
            onSelect={() => void archiveCards()}
          >
            <Archive aria-hidden />
            Archive all cards
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={archive}>
            <Archive aria-hidden />
            Archive the list
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {settings && <ListSettings list={list} onClose={() => setSettings(false)} />}
      {dialog}
    </>
  );
}

/** The list's name, which becomes a field when it is clicked. */
function ListName({ list }: { list: BoardList }) {
  const { store, writable } = useBoardTools();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(list.name);
  const save = () => {
    setEditing(false);
    if (name.trim() && name.trim() !== list.name)
      void store.patchList(list.id, { name: name.trim() });
  };
  if (editing)
    return (
      <AppInput
        aria-label="List name"
        className="h-7 flex-1 rounded-inner bg-card px-2 font-semibold"
        value={name}
        maxLength={BOARD_LIMITS.listName}
        autoFocus
        onFocus={(event) => event.target.select()}
        onChange={(event) => setName(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === 'Enter') save();
          if (event.key === 'Escape') setEditing(false);
        }}
      />
    );
  return (
    <h2 className="min-w-0 flex-1 font-sans font-semibold text-sm tracking-normal">
      {writable ? (
        <button
          type="button"
          aria-label={`Rename the list ${list.name}`}
          className="max-w-full truncate rounded-inner text-left align-middle"
          onClick={() => {
            setName(list.name);
            setEditing(true);
          }}
        >
          {list.name}
        </button>
      ) : (
        <span className="block truncate">{list.name}</span>
      )}
    </h2>
  );
}

/** One list of the board, with its cards. */
export const Column = memo(function Column({
  list,
  cards,
  total,
  lookups,
  now,
  folded,
  adding,
  onFold,
  onAdd,
  onMove,
}: {
  list: BoardList;
  /** Those that show, in order. */
  cards: BoardCard[];
  /** How many there are, with the ones a filter hides. */
  total: number;
  lookups: TileLookups;
  now: number;
  folded: boolean;
  /** Where the next card is being written, if it is in this list. */
  adding: 'top' | 'bottom' | null;
  onFold: (listId: number, folded: boolean) => void;
  onAdd: (listId: number, at: 'top' | 'bottom' | null) => void;
  onMove: (cardId: number, direction: Direction) => void;
}) {
  const { writable } = useBoardTools();
  const column = useRef<HTMLElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState<'left' | 'right' | null>(null);
  const [over, setOver] = useState(false);
  const [dragging, setDragging] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: folding swaps the elements it holds on to
  useEffect(() => {
    const element = column.current;
    const dragHandle = handle.current;
    if (!element || !dragHandle || !writable) return;
    const clear = () => {
      setEdge(null);
      setOver(false);
    };
    return combine(
      draggable({
        element,
        dragHandle,
        getInitialData: () => ({ type: 'list', listId: list.id }),
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) =>
          draggedCard(source.data) !== null || draggedList(source.data) !== null,
        getData: ({ input, element: target, source }) => {
          const data = { type: 'list', listId: list.id };
          return draggedList(source.data) === null
            ? data
            : withEdge(data, { input, element: target, allowedEdges: ['left', 'right'] });
        },
        onDrag: ({ self, source, location }) => {
          const moving = draggedList(source.data);
          const at = moving === null || moving === list.id ? null : edgeOf(self.data);
          setEdge(at === 'left' || at === 'right' ? at : null);
          // Below the cards, where no card shows where it will land.
          setOver(moving === null && location.current.dropTargets[0]?.element === element);
        },
        onDragLeave: clear,
        onDrop: clear,
      }),
      ...(scroller.current
        ? [
            autoScrollForElements({
              element: scroller.current,
              canScroll: ({ source }) => draggedCard(source.data) !== null,
            }),
          ]
        : []),
    );
  }, [list.id, writable, folded]);

  const tooMany = list.wipLimit !== null && total > list.wipLimit;
  const color = list.color ? labelColor(list.color) : null;
  const count =
    cards.length === total
      ? list.wipLimit === null
        ? String(total)
        : `${total}/${list.wipLimit}`
      : `${cards.length} of ${total}`;
  const line = edge && (
    <span
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-y-0 z-10 w-[3px] rounded-full bg-primary shadow-[0_0_8px_hsl(var(--primary)/0.7)]',
        edge === 'left' ? '-left-[8px]' : '-right-[8px]',
      )}
    />
  );
  const box =
    'relative flex shrink-0 rounded-box bg-[hsl(0_0%_7%/0.78)] ring-1 ring-inset ring-white/[0.09] text-white';
  const badge = (
    <span
      className={cn(
        'shrink-0 rounded-full px-1.5 py-0.5 font-medium text-[0.7rem] tabular-nums leading-none',
        tooMany ? 'bg-warning text-warning-foreground' : 'bg-white/12 text-white/80',
      )}
    >
      {count}
      <span className="sr-only">
        {tooMany ? ` cards, more than the limit of ${list.wipLimit}` : ' cards'}
      </span>
    </span>
  );

  if (folded)
    return (
      <section ref={column} aria-label={list.name} className={cn(box, 'w-11 flex-col self-start')}>
        {line}
        <div ref={handle}>
          <button
            type="button"
            aria-label={`Unfold the list ${list.name}`}
            onClick={() => onFold(list.id, false)}
            className="flex max-h-[24rem] w-full flex-col items-center gap-2 rounded-box py-3 text-white/85 transition-colors hover:bg-white/10"
          >
            <ChevronsLeftRight className="size-4 shrink-0" aria-hidden />
            {badge}
            <span className="truncate font-semibold text-sm [writing-mode:vertical-rl]">
              {list.name}
            </span>
          </button>
        </div>
      </section>
    );

  return (
    <section
      ref={column}
      aria-label={list.name}
      data-list={list.id}
      className={cn(
        box,
        'max-h-full w-[calc(100vw-3.5rem)] max-w-[17.5rem] snap-center flex-col sm:w-[17.5rem] sm:snap-align-none',
        over && 'ring-2 ring-primary/70',
        dragging && 'opacity-40',
      )}
    >
      {line}
      {color && (
        <span
          aria-hidden
          className="absolute inset-x-4 top-0 h-[3px] rounded-full"
          style={{ backgroundColor: color.solid }}
        />
      )}
      <div
        ref={handle}
        className={cn(
          'flex items-center gap-2 pt-2.5 pr-2 pb-1.5 pl-3.5',
          writable && 'cursor-grab active:cursor-grabbing',
        )}
      >
        <ListName list={list} />
        {badge}
        {writable && list.id > 0 && (
          <ListMenu
            list={list}
            total={total}
            onAdd={() => onAdd(list.id, 'top')}
            onFold={() => onFold(list.id, true)}
          />
        )}
      </div>
      {adding === 'top' && (
        <AddCard listId={list.id} listName={list.name} atTop onClose={() => onAdd(list.id, null)} />
      )}
      <ul ref={scroller} className="board-scroll min-h-2 overflow-y-auto overscroll-y-contain pb-1">
        {cards.map((card) => (
          <CardTile key={card.id} card={card} lookups={lookups} now={now} onMove={onMove} />
        ))}
      </ul>
      {cards.length === 0 && total > 0 && (
        <p className="px-4 pb-2 text-white/60 text-xs">No card here fits the filter.</p>
      )}
      {writable &&
        (adding === 'bottom' ? (
          <AddCard listId={list.id} listName={list.name} onClose={() => onAdd(list.id, null)} />
        ) : (
          <button
            type="button"
            onClick={() => onAdd(list.id, 'bottom')}
            className="m-1.5 mt-0.5 flex items-center gap-2 rounded-inner px-2.5 py-2 text-left font-medium text-sm text-white/70 transition-colors duration-[120ms] hover:bg-white/10 hover:text-white"
          >
            <Plus className="size-4" aria-hidden />
            Add a card
          </button>
        ))}
    </section>
  );
});

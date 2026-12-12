import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import {
  ArrowLeft,
  CircleOff,
  CloudOff,
  Eye,
  Lock,
  PanelRight,
  RotateCcw,
  Star,
  Unplug,
  Zap,
} from 'lucide-react';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Button } from '@/components/ui/button';
import { Toaster, toast } from '@/components/ui/toast';
import { SimpleTooltip, TooltipProvider } from '@/components/ui/tooltip';
import {
  type BoardCard,
  type BoardContent,
  type BoardFilter,
  BoardStore,
  canManage,
  canWrite,
  filterFromQuery,
  filterToQuery,
  inOrder,
  labelColor,
  matches,
  problemText,
  transport,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { connectHub, type LiveState } from '../hub';
import { Card, EmptyState, LoadFailure } from '../ui';
import { AddList } from './AddCard';
import { BoardMenu } from './BoardMenu';
import { CardDialog } from './CardDialog';
import type { TileLookups } from './CardTile';
import { Column } from './Column';
import { type BoardTools, BoardToolsProvider, readers } from './context';
import { draggedCard, draggedList, dropped } from './drag';
import { FilterBar } from './FilterBar';
import { type Direction, step } from './moves';
import { Avatars, IconButton, surface, useNow } from './parts';

/** While the hub is away the board is read this often. */
const POLL_MS = 30_000;

/** The open card and the filter live in the address, so a link, a reload and the back button work. */
function useAddress() {
  const [, again] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    window.addEventListener('popstate', again);
    return () => window.removeEventListener('popstate', again);
  }, []);
  const go = useCallback((how: 'push' | 'replace', change: (query: URLSearchParams) => void) => {
    const query = new URLSearchParams(window.location.search);
    change(query);
    const text = query.toString();
    const address = `${window.location.pathname}${text ? `?${text}` : ''}`;
    if (how === 'push') window.history.pushState(null, '', address);
    else window.history.replaceState(null, '', address);
    again();
  }, []);
  const openCard = useCallback(
    (id: number | null) =>
      go('push', (query) => (id === null ? query.delete('card') : query.set('card', String(id)))),
    [go],
  );
  const setFilter = useCallback(
    (filter: BoardFilter) => go('replace', (query) => filterToQuery(filter, query)),
    [go],
  );
  const { search } = window.location;
  const query = new URLSearchParams(search);
  query.delete('card');
  const wanted = query.toString();
  const filter = useMemo(() => filterFromQuery(new URLSearchParams(wanted)), [wanted]);
  const card = new URLSearchParams(search).get('card') ?? '';
  return {
    cardId: /^[1-9]\d{0,14}$/.test(card) ? Number(card) : null,
    filter,
    openCard,
    setFilter,
  };
}

/** Lists this person folded away, kept in their browser only. */
function useFolded(boardId: number): [ReadonlySet<number>, (id: number, folded: boolean) => void] {
  const key = `runova.board.${boardId}.folded`;
  const [folded, setFolded] = useState<ReadonlySet<number>>(() => {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      return new Set(Array.isArray(kept) ? kept.filter((id) => typeof id === 'number') : []);
    } catch {
      return new Set();
    }
  });
  const fold = useCallback(
    (id: number, away: boolean) =>
      setFolded((before) => {
        const next = new Set(before);
        if (away) next.add(id);
        else next.delete(id);
        try {
          localStorage.setItem(key, JSON.stringify([...next]));
        } catch {
          // A browser that keeps nothing still folds it for now.
        }
        return next;
      }),
    [key],
  );
  return [folded, fold];
}

/** Whether a key press belongs to a field, a menu or a dialog rather than to the board. */
const isTaken = (event: KeyboardEvent): boolean =>
  event.defaultPrevented ||
  event.metaKey ||
  event.ctrlKey ||
  event.altKey ||
  (event.target instanceof Element &&
    event.target.closest(
      'input, textarea, select, [contenteditable], [role=dialog], [role=menu]',
    ) !== null) ||
  document.querySelector('[role=dialog], [role=alertdialog]') !== null;

function Loading() {
  return (
    <div role="status" className="flex h-full flex-col gap-3 rounded-box bg-foreground/[0.03] p-3">
      <span className="sr-only">Loading the board…</span>
      <div className="h-8 w-56 animate-pulse rounded-full bg-foreground/[0.07] motion-reduce:animate-none" />
      <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
        {[3, 5, 2, 4].map((cards) => (
          <div
            key={cards}
            className="h-fit w-[17.5rem] shrink-0 space-y-2 rounded-box bg-foreground/[0.04] p-2"
          >
            <div className="m-1 h-4 w-24 animate-pulse rounded-full bg-foreground/[0.08] motion-reduce:animate-none" />
            {Array.from({ length: cards }, (_, index) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholders
                key={index}
                className="h-16 animate-pulse rounded-inner bg-foreground/[0.06] motion-reduce:animate-none"
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** One board, open (E141). */
export default function BoardPage({ boardId, meId }: { boardId: number; meId: number }) {
  const store = useMemo(
    () =>
      new BoardStore(boardId, transport, {
        refused: (problem) => toast(problemText(problem), { tone: 'problem' }),
      }),
    [boardId],
  );
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [live, setLive] = useState<LiveState>('connecting');

  useEffect(() => {
    void store.load().then(() => {
      if (store.getState().phase === 'ready')
        void transport.request(`/boards/${boardId}/visits`, { method: 'POST' });
    });
    const stop = connectHub({
      on: {
        BoardChanged: (message: { boardId: number; revision: number }) => {
          if (message.boardId === boardId) store.heard(message.revision);
        },
      },
      connected: (again) => {
        if (again) void store.refresh();
      },
      state: setLive,
    });
    const back = () => {
      if (document.visibilityState === 'visible') void store.refresh();
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('online', back);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('online', back);
    };
  }, [store, boardId]);

  useEffect(() => {
    if (live === 'live') return;
    const timer = setInterval(() => void store.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [live, store]);

  return (
    <TooltipProvider>
      {state.content ? (
        <OpenBoard store={store} content={state.content} me={meId} live={live} />
      ) : state.phase === 'loading' ? (
        <Loading />
      ) : (
        <Card className="mx-auto mt-[12vh] max-w-lg">
          {state.phase === 'failed' && state.problem ? (
            <LoadFailure problem={state.problem} retry={() => void store.load()} />
          ) : (
            <EmptyState
              icon={<CircleOff />}
              title="There is no board here for you"
              action={
                <Button asChild>
                  <a href="/account/boards">See your boards</a>
                </Button>
              }
            >
              It was deleted, or it is private and you are not on it. Someone who manages it can add
              you.
            </EmptyState>
          )}
        </Card>
      )}
      <Toaster />
    </TooltipProvider>
  );
}

const LIVE_HINTS: Record<Exclude<LiveState, 'live'>, string> = {
  connecting: 'Connecting. Changes by others may take a moment.',
  away: 'No live connection. The board is read again every 30 seconds.',
};

function OpenBoard({
  store,
  content,
  me,
  live,
}: {
  store: BoardStore;
  content: BoardContent;
  me: number;
  live: LiveState;
}) {
  const { board } = content;
  const { cardId, filter, openCard, setFilter } = useAddress();
  const [folded, fold] = useFolded(board.id);
  const [adding, setAdding] = useState<{ listId: number; at: 'top' | 'bottom' } | null>(null);
  const [menu, setMenu] = useState(false);
  const [said, setSaid] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const now = useNow();
  const closed = board.closedAt !== null;
  const writable = canWrite(board.access) && !closed;
  const manageable = canManage(board.access);

  const tools = useMemo<BoardTools>(
    () => ({ store, me, writable, manageable, openCard, announce: setSaid }),
    [store, me, writable, manageable, openCard],
  );
  const lookups = useMemo<TileLookups>(
    () => ({
      labels: new Map(inOrder(content.labels).map((label) => [label.id, label])),
      people: new Map(content.people.map((person) => [person.userId, person])),
      fields: inOrder(content.fields).filter((field) => field.onCard),
    }),
    [content.labels, content.people, content.fields],
  );
  const lists = useMemo(() => inOrder(content.lists), [content.lists]);
  // Typing in the filter goes first, and the cards follow when there is time.
  const applied = useDeferredValue(filter);
  const shows = useCallback((card: BoardCard) => matches(card, applied, now), [applied, now]);
  const { columns, shown } = useMemo(() => {
    const byList = new Map<number, { cards: BoardCard[]; total: number }>();
    let count = 0;
    for (const card of inOrder(content.cards)) {
      const column = byList.get(card.listId) ?? { cards: [], total: 0 };
      column.total += 1;
      if (shows(card)) {
        column.cards.push(card);
        count += 1;
      }
      byList.set(card.listId, column);
    }
    return { columns: byList, shown: count };
  }, [content.cards, shows]);

  // Read when something happens, so none of the handlers below change with every change on the board.
  const latest = useRef({ shows, lists });
  latest.current = { shows, lists };

  const onMove = useCallback(
    (id: number, direction: Direction) => {
      const current = store.getState().content;
      const move = current && step(current, id, direction, latest.current.shows);
      if (!move) {
        setSaid('It is already at the end.');
        return;
      }
      void store.moveCard(id, move.list.id, move.place);
      setSaid(`Moved to ${move.list.name}, ${move.at} of ${move.of}.`);
      // In another list it is another element, and the keyboard goes along with the card.
      requestAnimationFrame(() => {
        const link = document.querySelector<HTMLElement>(`[data-card-link="${id}"]`);
        link?.focus();
        link?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      });
    },
    [store],
  );
  const onAdd = useCallback(
    (listId: number, at: 'top' | 'bottom' | null) => setAdding(at && { listId, at }),
    [],
  );

  useEffect(() => {
    const element = scroller.current;
    if (!element || !writable) return;
    return combine(
      autoScrollForElements({ element }),
      monitorForElements({
        canMonitor: ({ source }) =>
          draggedCard(source.data) !== null || draggedList(source.data) !== null,
        onDrop: ({ source, location }) => {
          const current = store.getState().content;
          const drop =
            current && dropped(current, source.data, location.current.dropTargets[0]?.data);
          if (!drop) return;
          if (drop.type === 'card') void store.moveCard(drop.cardId, drop.listId, drop.place);
          else void store.moveList(drop.listId, drop.place);
        },
      }),
    );
  }, [store, writable]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTaken(event)) return;
      const [first] = latest.current.lists;
      if (event.key === '/') search.current?.focus();
      else if (event.key === 'm') setMenu(true);
      else if (event.key === 'n' && writable && first) {
        // In the list the focused card is in, or the first one.
        const focused = document.activeElement?.closest('[data-list]')?.getAttribute('data-list');
        setAdding({ listId: focused ? Number(focused) : first.id, at: 'bottom' });
      } else return;
      event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [writable]);

  const buttons = content.buttons.filter((button) => button.trigger === 'board-button');
  const press = async (id: number, name: string) => {
    const answer = await store.press(id);
    if (!answer.ok) return;
    const { problem, cards } = answer.value;
    toast(problem ?? `"${name}" ran on ${cards} card${cards === 1 ? '' : 's'}.`, {
      tone: problem ? 'problem' : 'done',
    });
  };

  return (
    <BoardToolsProvider value={tools}>
      <div
        className="flex h-full flex-col overflow-hidden rounded-box text-white ring-1 ring-foreground/10 ring-inset"
        style={surface(board)}
      >
        <header className="flex flex-wrap items-center gap-x-2 gap-y-2 bg-black/25 px-2.5 py-2 sm:px-3.5">
          <SimpleTooltip label="All boards">
            <a
              href="/account/boards"
              aria-label="All boards"
              className="grid size-8 shrink-0 place-items-center rounded-full transition-colors hover:bg-white/15"
            >
              <ArrowLeft className="size-4" aria-hidden />
            </a>
          </SimpleTooltip>
          <h1 className="min-w-0 max-w-[min(24rem,45vw)] truncate font-bold font-display text-lg leading-tight tracking-tight sm:text-xl">
            {board.name}
          </h1>
          <IconButton
            label={board.starred ? 'Unstar this board' : 'Star this board'}
            aria-pressed={board.starred}
            className="hover:bg-white/15"
            onClick={() => void store.star(!board.starred)}
          >
            <Star className={cn(board.starred && 'fill-current text-[#f2c94c]')} />
          </IconButton>
          {board.visibility === 'private' && (
            <SimpleTooltip label="Only the people on this board can open it">
              <span className="flex items-center gap-1 rounded-full bg-white/10 px-2 py-1 font-medium text-xs">
                <Lock className="size-3" aria-hidden />
                <span className="max-sm:sr-only">Private</span>
              </span>
            </SimpleTooltip>
          )}
          {board.isTemplate && (
            <span className="rounded-full bg-white/10 px-2 py-1 font-medium text-xs">Template</span>
          )}
          {board.access === 'read' && (
            <span className="flex items-center gap-1 rounded-full bg-white/10 px-2 py-1 font-medium text-xs">
              <Eye className="size-3" aria-hidden />
              Read only
            </span>
          )}
          {live !== 'live' && (
            <SimpleTooltip label={LIVE_HINTS[live]}>
              <span
                role="status"
                className={cn(
                  'flex items-center gap-1.5 rounded-full px-2 py-1 font-medium text-xs',
                  live === 'away' ? 'bg-warning text-warning-foreground' : 'bg-white/10',
                )}
              >
                {live === 'away' ? (
                  <CloudOff className="size-3" aria-hidden />
                ) : (
                  <Unplug className="size-3" aria-hidden />
                )}
                <span className="max-sm:sr-only">
                  {live === 'away' ? 'Not live' : 'Connecting'}
                </span>
              </span>
            </SimpleTooltip>
          )}
          <div className="ml-auto flex items-center gap-2">
            {writable &&
              buttons.map((button) => {
                const color = button.color ? labelColor(button.color) : null;
                return (
                  <button
                    key={button.id}
                    type="button"
                    onClick={() => void press(button.id, button.name)}
                    className="hidden h-8 max-w-40 items-center gap-1.5 rounded-full bg-white/10 px-3 font-medium text-sm transition-[filter,background-color] hover:bg-white/20 hover:brightness-110 lg:flex"
                    style={color ? { backgroundColor: color.solid, color: color.ink } : undefined}
                  >
                    <Zap className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{button.name}</span>
                  </button>
                );
              })}
            <span className="hidden sm:block">
              <Avatars people={readers(content)} most={5} size="sm" ring="ring-black/30" />
            </span>
            <FilterBar
              content={content}
              filter={filter}
              me={me}
              shown={shown}
              onChange={setFilter}
              field={search}
            />
            <IconButton
              label="Board menu"
              className="hover:bg-white/15"
              onClick={() => setMenu(true)}
            >
              <PanelRight />
            </IconButton>
          </div>
        </header>
        {closed && (
          <div className="flex flex-wrap items-center gap-3 bg-black/40 px-4 py-2 text-sm">
            <p className="min-w-0 flex-1">This board is closed. Nothing on it can be changed.</p>
            {manageable && (
              <Button size="sm" onClick={() => void store.patchBoard({ closed: false })}>
                <RotateCcw aria-hidden />
                Reopen it
              </Button>
            )}
          </div>
        )}
        <div
          ref={scroller}
          className="board-scroll flex min-h-0 flex-1 snap-x snap-proximity items-start gap-3 overflow-x-auto overflow-y-hidden overscroll-x-contain p-3 sm:snap-none"
        >
          {lists.map((list) => {
            const column = columns.get(list.id);
            return (
              <Column
                key={list.id}
                list={list}
                cards={column?.cards ?? NONE}
                total={column?.total ?? 0}
                lookups={lookups}
                now={now}
                folded={folded.has(list.id)}
                adding={adding?.listId === list.id ? adding.at : null}
                onFold={fold}
                onAdd={onAdd}
                onMove={onMove}
              />
            );
          })}
          {writable && <AddList />}
          {!writable && lists.length === 0 && (
            <p className="m-auto text-sm text-white/75">This board has no lists yet.</p>
          )}
        </div>
      </div>
      <p aria-live="assertive" className="sr-only">
        {said}
      </p>
      {cardId !== null && (
        <CardDialog key={cardId} cardId={cardId} onClose={() => openCard(null)} />
      )}
      <BoardMenu open={menu} onClose={() => setMenu(false)} />
    </BoardToolsProvider>
  );
}

const NONE: BoardCard[] = [];

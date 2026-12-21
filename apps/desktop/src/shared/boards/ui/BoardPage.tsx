import {
  ArrowLeft,
  Button,
  Card,
  CircleOff,
  CloudOff,
  cardHref,
  cn,
  connectHub,
  EmptyState,
  Eye,
  HOME,
  type LiveState,
  LoadFailure,
  Lock,
  PanelRight,
  previewUrl,
  RefreshCw,
  RotateCcw,
  SimpleTooltip,
  Star,
  Toaster,
  TooltipProvider,
  toast,
  transport,
  Unplug,
  Zap,
} from '@boards-kit';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { BoardStore } from '../boardStore';
import { type BoardContent, canManage, canWrite, problemText } from '../model';
import { labelColor } from '../palette';
import { useAddress } from './address';
import { BoardBody, useShown } from './BoardBody';
import { BoardMenu } from './BoardMenu';
import { CardDialog } from './CardDialog';
import { type BoardTools, BoardToolsProvider, readers } from './context';
import { FilterBar } from './FilterBar';
import { isTaken } from './keys';
import { Avatars, IconButton, surface, useNow } from './parts';
import { ViewSwitch } from './ViewSwitch';

/** While the hub is away the board is read this often. */
const POLL_MS = 30_000;

/**
 * How long "Connecting" may show. A connection that has not come by then (a slow or filtered
 * network can keep SignalR retrying for good) is shown as not live, which is what it is.
 */
export const CONNECTING_GRACE_MS = 15_000;

/**
 * The hub's state as the board shows it. A connection that took too long, or was lost, stays
 * "not live" through every new try, until it is live again.
 */
function useShownLive(live: LiveState): LiveState {
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (live === 'live') setGaveUp(false);
    else if (live === 'away') setGaveUp(true);
    else {
      const timer = setTimeout(() => setGaveUp(true), CONNECTING_GRACE_MS);
      return () => clearTimeout(timer);
    }
  }, [live]);
  if (live === 'live') return 'live';
  return gaveUp ? 'away' : live;
}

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

// Read when it is first opened, like the views.
const Automation = lazy(() => import('./Automation'));

/** One board, open (E141), in any of its views (E142). */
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
  const shownLive = useShownLive(live);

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
        <OpenBoard store={store} content={state.content} me={meId} live={shownLive} />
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
                  <a href={HOME}>See your boards</a>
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
  const { cardId, view, sort, filter, openCard, setFilter, setView, setSort } = useAddress();
  const [menu, setMenu] = useState(false);
  const [rules, setRules] = useState(false);
  const [said, setSaid] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const now = useNow();
  const closed = board.closedAt !== null;
  const writable = canWrite(board.access) && !closed;
  const manageable = canManage(board.access);

  const tools = useMemo<BoardTools>(
    () => ({
      store,
      me,
      writable,
      manageable,
      openCard,
      announce: setSaid,
      shared: false,
      cardLink: (id) => cardHref(board.id, id),
      previewLink: previewUrl,
    }),
    [store, me, writable, manageable, openCard, board.id],
  );
  const shown = useShown(content, filter, now);

  const readAgain = useCallback(() => {
    setReading(true);
    void store.refresh().finally(() => setReading(false));
  }, [store]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTaken(event)) return;
      if (event.key === '/') search.current?.focus();
      else if (event.key === 'm') setMenu(true);
      else if (event.key === 'r') readAgain();
      else return;
      event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [readAgain]);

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
              href={HOME}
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
          <ViewSwitch view={view} onChange={setView} />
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
              shown={shown.cards.length}
              onChange={setFilter}
              field={search}
            />
            <IconButton
              label="Refresh the board"
              aria-busy={reading}
              className="hover:bg-white/15"
              onClick={readAgain}
            >
              <RefreshCw className={cn(reading && 'animate-spin motion-reduce:animate-none')} />
            </IconButton>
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
        <BoardBody
          view={view}
          sort={sort}
          filter={filter}
          now={now}
          shown={shown}
          setView={setView}
          setSort={setSort}
        />
      </div>
      <p aria-live="assertive" className="sr-only">
        {said}
      </p>
      {cardId !== null && (
        <CardDialog key={cardId} cardId={cardId} onClose={() => openCard(null)} />
      )}
      <BoardMenu open={menu} onClose={() => setMenu(false)} onRules={() => setRules(true)} />
      {rules && (
        <Suspense fallback={null}>
          <Automation onClose={() => setRules(false)} />
        </Suspense>
      )}
    </BoardToolsProvider>
  );
}

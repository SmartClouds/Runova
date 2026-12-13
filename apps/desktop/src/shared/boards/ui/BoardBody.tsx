import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo } from 'react';
import { type BoardFilter, matches } from '../filter';
import { type BoardCard, type BoardContent } from '../model';
import { inOrder } from '../order';
import { type TableSort } from '../table';
import { type BoardView, VIEWS } from './address';
import type { TileLookups } from './CardTile';
import { ColumnsView } from './ColumnsView';
import { isTaken } from './keys';

// Each is read when it is first opened, so a board that is only a board does not pay for them.
const TableView = lazy(() => import('./TableView'));
const CalendarView = lazy(() => import('./CalendarView'));
const TimelineView = lazy(() => import('./TimelineView'));
const DashboardView = lazy(() => import('./DashboardView'));

function ViewLoading() {
  return (
    <div role="status" className="flex min-h-0 flex-1 p-3">
      <span className="sr-only">Loading the view…</span>
      <div className="flex-1 animate-pulse rounded-box bg-black/30 motion-reduce:animate-none" />
    </div>
  );
}

/** The cards that pass the filter, and what they are drawn with. */
export function useShown(content: BoardContent, filter: BoardFilter, now: number) {
  const lookups = useMemo<TileLookups>(
    () => ({
      labels: new Map(inOrder(content.labels).map((label) => [label.id, label])),
      people: new Map(content.people.map((person) => [person.userId, person])),
      fields: inOrder(content.fields).filter((field) => field.onCard),
    }),
    [content.labels, content.people, content.fields],
  );
  // Typing in the filter goes first, and the cards follow when there is time.
  const applied = useDeferredValue(filter);
  const shows = useCallback((card: BoardCard) => matches(card, applied, now), [applied, now]);
  const cards = useMemo(() => content.cards.filter(shows), [content.cards, shows]);
  return { lookups, shows, cards };
}

/** The cards of a board, in the view that is open. The keys 1 to 5 switch between them. */
export function BoardBody({
  view,
  sort,
  filter,
  now,
  shown: { lookups, shows, cards },
  setView,
  setSort,
}: {
  view: BoardView;
  sort: TableSort;
  filter: BoardFilter;
  now: number;
  shown: ReturnType<typeof useShown>;
  setView: (view: BoardView, filter?: BoardFilter) => void;
  setSort: (sort: TableSort) => void;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const picked = VIEWS[Number(event.key) - 1];
      if (!picked || isTaken(event)) return;
      setView(picked);
      event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [setView]);
  const props = { cards, lookups, now, filter, setView };
  if (view === 'board') return <ColumnsView shows={shows} lookups={lookups} now={now} />;
  return (
    <Suspense fallback={<ViewLoading />}>
      {view === 'table' && <TableView {...props} sort={sort} setSort={setSort} />}
      {view === 'calendar' && <CalendarView {...props} />}
      {view === 'timeline' && <TimelineView {...props} />}
      {view === 'dashboard' && <DashboardView {...props} />}
    </Suspense>
  );
}

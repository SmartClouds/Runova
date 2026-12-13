import { useCallback, useEffect, useMemo, useReducer } from 'react';
import {
  type BoardFilter,
  filterFromQuery,
  filterToQuery,
  type TableColumn,
  type TableSort,
} from '@/lib/account/boards';

export type BoardView = 'board' | 'table' | 'calendar' | 'timeline' | 'dashboard';
export const VIEWS: readonly BoardView[] = ['board', 'table', 'calendar', 'timeline', 'dashboard'];

const ON_BOARD: TableSort = { by: 'board', down: false };
const COLUMN = /^(?:title|list|labels|people|start|due|progress|updated|field:\d{1,15})$/;

function sortFrom(text: string | null): TableSort {
  const down = text?.startsWith('-') ?? false;
  const by = down ? text?.slice(1) : text;
  return by && COLUMN.test(by) ? { by: by as TableColumn, down } : ON_BOARD;
}

const set = (query: URLSearchParams, key: string, value: string | null): void =>
  value === null ? query.delete(key) : query.set(key, value);

/**
 * What a board shows, kept in the address: the view, the filter, the order of the table and the
 * open card. So a page can be reloaded, gone back to, or sent to someone.
 */
export function useAddress() {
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
      go('push', (query) => set(query, 'card', id === null ? null : String(id))),
    [go],
  );
  const setFilter = useCallback(
    (filter: BoardFilter) => go('replace', (query) => filterToQuery(filter, query)),
    [go],
  );
  /** Another view, with another filter when a number of the dashboard was opened. */
  const setView = useCallback(
    (view: BoardView, filter?: BoardFilter) =>
      go('push', (query) => {
        set(query, 'view', view === 'board' ? null : view);
        if (filter) filterToQuery(filter, query);
      }),
    [go],
  );
  const setSort = useCallback(
    ({ by, down }: TableSort) =>
      go('replace', (query) =>
        set(query, 'sort', by === 'board' ? null : `${down ? '-' : ''}${by}`),
      ),
    [go],
  );

  const query = new URLSearchParams(window.location.search);
  const card = query.get('card') ?? '';
  const sortText = query.get('sort');
  const viewText = query.get('view') as BoardView | null;
  for (const key of ['card', 'sort', 'view']) query.delete(key);
  const wanted = query.toString();
  const filter = useMemo(() => filterFromQuery(new URLSearchParams(wanted)), [wanted]);
  const sort = useMemo(() => sortFrom(sortText), [sortText]);
  return {
    cardId: /^[1-9]\d{0,14}$/.test(card) ? Number(card) : null,
    view: viewText !== null && VIEWS.includes(viewText) ? viewText : ('board' as const),
    sort,
    filter,
    openCard,
    setFilter,
    setView,
    setSort,
  };
}

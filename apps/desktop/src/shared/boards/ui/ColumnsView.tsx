import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type BoardCard } from '../model';
import { inOrder } from '../order';
import { AddList } from './AddCard';
import type { TileLookups } from './CardTile';
import { Column } from './Column';
import { useBoard } from './context';
import { draggedCard, draggedList, dropped } from './drag';
import { isTaken } from './keys';
import { type Direction, step } from './moves';

const NONE: BoardCard[] = [];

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

/** The board as lists side by side, which is how it opens. */
export function ColumnsView({
  shows,
  lookups,
  now,
}: {
  /** Whether a card passes the filter. */
  shows: (card: BoardCard) => boolean;
  lookups: TileLookups;
  now: number;
}) {
  const { content, store, writable, announce } = useBoard();
  const [folded, fold] = useFolded(content.board.id);
  const [adding, setAdding] = useState<{ listId: number; at: 'top' | 'bottom' } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const lists = useMemo(() => inOrder(content.lists), [content.lists]);
  const columns = useMemo(() => {
    const byList = new Map<number, { cards: BoardCard[]; total: number }>();
    for (const card of inOrder(content.cards)) {
      const column = byList.get(card.listId) ?? { cards: [], total: 0 };
      column.total += 1;
      if (shows(card)) column.cards.push(card);
      byList.set(card.listId, column);
    }
    return byList;
  }, [content.cards, shows]);

  // Read when something happens, so none of the handlers below change with every change on the board.
  const latest = useRef({ shows, lists });
  latest.current = { shows, lists };

  const onMove = useCallback(
    (id: number, direction: Direction) => {
      const current = store.getState().content;
      const move = current && step(current, id, direction, latest.current.shows);
      if (!move) {
        announce('It is already at the end.');
        return;
      }
      void store.moveCard(id, move.list.id, move.place);
      announce(`Moved to ${move.list.name}, ${move.at} of ${move.of}.`);
      // In another list it is another element, and the keyboard goes along with the card.
      requestAnimationFrame(() => {
        const link = document.querySelector<HTMLElement>(`[data-card-link="${id}"]`);
        link?.focus();
        link?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      });
    },
    [store, announce],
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
    if (!writable) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const [first] = latest.current.lists;
      if (event.key !== 'n' || !first || isTaken(event)) return;
      // In the list the focused card is in, or the first one.
      const focused = document.activeElement?.closest('[data-list]')?.getAttribute('data-list');
      setAdding({ listId: focused ? Number(focused) : first.id, at: 'bottom' });
      event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [writable]);

  return (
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
  );
}

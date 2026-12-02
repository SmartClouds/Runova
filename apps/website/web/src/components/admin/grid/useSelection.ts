import { useState } from 'react';

const NONE: ReadonlySet<number> = new Set();

export interface Selection<T> {
  /** The selected rows of the page being shown. */
  selected: T[];
  isSelected: (row: T) => boolean;
  isSelectable: (row: T) => boolean;
  /** How much of what can be selected on this page is. */
  all: 'none' | 'some' | 'all';
  toggle: (row: T) => void;
  /** Selects everything on the page, or nothing when everything already is. */
  togglePage: () => void;
  clear: () => void;
  /** Leaves only these selected, such as what a bulk action could not do. */
  keep: (ids: number[]) => void;
}

/**
 * The checked rows of one page. `resetKey` names what is shown (filters, order, page): a new one
 * forgets the selection, while loading the same page again keeps the rows still there.
 */
export function useSelection<T>(
  rows: T[] | null,
  rowKey: (row: T) => number,
  resetKey: string,
  isSelectable: (row: T) => boolean = () => true,
): Selection<T> {
  const [state, setState] = useState({ key: resetKey, ids: NONE });
  if (state.key !== resetKey) setState({ key: resetKey, ids: NONE });
  const ids = state.key === resetKey ? state.ids : NONE;

  const selectable = (rows ?? []).filter(isSelectable);
  const selected = selectable.filter((row) => ids.has(rowKey(row)));
  const set = (next: Iterable<number>) => setState({ key: resetKey, ids: new Set(next) });

  return {
    selected,
    isSelected: (row) => ids.has(rowKey(row)) && isSelectable(row),
    isSelectable,
    all: selected.length === 0 ? 'none' : selected.length === selectable.length ? 'all' : 'some',
    toggle: (row) => {
      const next = new Set(ids);
      if (!next.delete(rowKey(row))) next.add(rowKey(row));
      set(next);
    },
    togglePage: () => set(selected.length === selectable.length ? [] : selectable.map(rowKey)),
    clear: () => set([]),
    keep: set,
  };
}

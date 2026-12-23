import type { Place } from './model';

/** The room the server leaves between two rows (`Positions.Step`). */
export const STEP = 65_536;

interface Placed {
  id: number;
  position: number;
}

/** Rows as people see them. Two with one position go by id, as on the server. */
export const byPlace = (a: Placed, b: Placed): number => a.position - b.position || a.id - b.id;

export const inOrder = <T extends Placed>(rows: readonly T[]): T[] => [...rows].sort(byPlace);

/**
 * The position a row gets at a place among others, as the server will work it out. Only a guess for
 * the moment until it answers, so rows that are too close to fit another between them are no concern.
 */
export function positionAt(others: readonly Placed[], place: Place, movingId?: number): number {
  const rows = inOrder(others.filter((row) => row.id !== movingId));
  let index = place.place === 'top' ? 0 : rows.length;
  if (place.afterId !== undefined) {
    const after = rows.findIndex((row) => row.id === place.afterId);
    if (after >= 0) index = after + 1;
  }
  const before = rows[index - 1]?.position;
  const next = rows[index]?.position;
  if (before === undefined) return next === undefined ? STEP : next / 2;
  return next === undefined ? before + STEP : before + (next - before) / 2;
}

/** The rows with the one at an index taken out and put in at another. */
export function moved<T>(rows: readonly T[], from: number, to: number): T[] {
  const next = [...rows];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/**
 * The rows named take the places they already have among all of them, in the order they are named,
 * and the others stay where they are. As on the server (`BoardOrder.Arrange`), which keeps one
 * order for each person whatever group a board is shown in.
 */
export function arranged<T extends { id: number }>(
  rows: readonly T[],
  ids: readonly number[],
): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const moving = ids.flatMap((id) => byId.get(id) ?? []);
  const taken = new Set(moving);
  let next = 0;
  return rows.map((row) => (taken.has(row) ? (moving[next++] ?? row) : row));
}

/** How to ask for a row to be at an index among its neighbours, itself left out of them. */
export function placeAt(others: readonly Placed[], index: number): Place {
  const before = inOrder(others)[index - 1];
  return before === undefined || index <= 0 ? { place: 'top' } : { afterId: before.id };
}

/**
 * Where a dragged row lands next to the one it was dropped on. Null when that is where it is.
 */
export function placeBeside(
  rows: readonly Placed[],
  movingId: number,
  targetId: number,
  edge: 'before' | 'after',
): Place | null {
  if (movingId === targetId) return null;
  const ordered = inOrder(rows);
  const others = ordered.filter((row) => row.id !== movingId);
  const target = others.findIndex((row) => row.id === targetId);
  if (target < 0) return null;
  const index = edge === 'before' ? target : target + 1;
  return ordered.findIndex((row) => row.id === movingId) === index ? null : placeAt(others, index);
}

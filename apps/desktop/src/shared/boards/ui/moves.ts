import { type BoardCard, type BoardContent, type BoardList, type Place } from '../model';
import { inOrder, placeAt, placeBeside } from '../order';

export type Direction = 'up' | 'down' | 'left' | 'right' | 'top' | 'bottom';

export interface Move {
  list: BoardList;
  place: Place;
  /** Where the card is after it, for a screen reader. */
  at: number;
  of: number;
}

export const cardsOf = (content: BoardContent, listId: number): BoardCard[] =>
  inOrder(content.cards.filter((card) => card.listId === listId));

/**
 * Where a card goes one step in a direction, or null at the end of the way. `shows` leaves out cards
 * a filter hides, so a step is always one the person can see.
 */
export function step(
  content: BoardContent,
  cardId: number,
  direction: Direction,
  shows: (card: BoardCard) => boolean = () => true,
): Move | null {
  const card = content.cards.find((each) => each.id === cardId);
  const lists = inOrder(content.lists);
  const from = lists.findIndex((list) => list.id === card?.listId);
  const list = lists[from];
  if (!card || !list) return null;
  const here = cardsOf(content, list.id);

  if (direction === 'left' || direction === 'right') {
    const to = lists[from + (direction === 'left' ? -1 : 1)];
    if (!to) return null;
    const there = cardsOf(content, to.id);
    const at = Math.min(here.indexOf(card), there.length);
    return { list: to, place: placeAt(there, at), at: at + 1, of: there.length + 1 };
  }

  const others = here.filter((each) => each !== card && shows(each));
  const before = others.filter((each) => here.indexOf(each) < here.indexOf(card));
  const after = others.filter((each) => here.indexOf(each) > here.indexOf(card));
  const beside = {
    up: before.at(-1),
    top: before[0],
    down: after[0],
    bottom: after.at(-1),
  }[direction];
  if (!beside) return null;
  const edge = direction === 'up' || direction === 'top' ? 'before' : 'after';
  const place = placeBeside(here, card.id, beside.id, edge);
  const at = {
    up: before.length,
    top: 1,
    down: before.length + 2,
    bottom: others.length + 1,
  }[direction];
  return place && { list, place, at, of: others.length + 1 };
}

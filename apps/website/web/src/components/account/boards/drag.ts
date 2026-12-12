import {
  attachClosestEdge,
  extractClosestEdge,
} from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import type { BoardContent, Place } from '@/lib/account/boards';
import { inOrder, placeBeside } from '@/lib/account/boards';
import { cardsOf } from './moves';

/** What is being dragged, and what it can be dropped on. */
export type Dragged = { type: 'card'; cardId: number } | { type: 'list'; listId: number };
type Data = Record<string | symbol, unknown>;

export const draggedCard = (data: Data): number | null =>
  data.type === 'card' ? Number(data.cardId) : null;
export const draggedList = (data: Data): number | null =>
  data.type === 'list' ? Number(data.listId) : null;

export const withEdge = attachClosestEdge;
export const edgeOf = extractClosestEdge;

export type Drop =
  | { type: 'card'; cardId: number; listId: number; place: Place }
  | { type: 'list'; listId: number; place: Place };

/**
 * What a drop means: which row goes where. Null when it was let go of where it already is, or
 * outside every list.
 */
export function dropped(
  content: BoardContent,
  source: Data,
  target: Data | undefined,
): Drop | null {
  if (!target) return null;
  const before = ['top', 'left'].includes(String(edgeOf(target)));
  const edge = before ? 'before' : 'after';
  const listId = Number(target.listId);

  const movingList = draggedList(source);
  if (movingList !== null) {
    const place = placeBeside(inOrder(content.lists), movingList, listId, edge);
    return place && { type: 'list', listId: movingList, place };
  }

  const cardId = draggedCard(source);
  if (cardId === null) return null;
  const there = cardsOf(content, listId);
  const beside = target.type === 'card' ? Number(target.cardId) : there.at(-1)?.id;
  // An empty list, or the room below the cards of one.
  if (beside === undefined) return { type: 'card', cardId, listId, place: {} };
  const place = placeBeside(there, cardId, beside, target.type === 'card' ? edge : 'after');
  return place && { type: 'card', cardId, listId, place };
}

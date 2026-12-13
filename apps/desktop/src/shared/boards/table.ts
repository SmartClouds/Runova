import type { BoardCard, BoardContent, BoardField } from './model';
import { byPlace, inOrder } from './order';

export type TableColumn =
  | 'board'
  | 'number'
  | 'title'
  | 'list'
  | 'labels'
  | 'people'
  | 'start'
  | 'due'
  | 'progress'
  | 'updated'
  | `field:${number}`;

export interface TableSort {
  /** `board` is the order the cards have on the board. */
  by: TableColumn;
  down: boolean;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

type Key = string | number | null;

const fieldKey = (field: BoardField) => {
  const places = new Map(field.options.map((option, index) => [option.id, index]));
  return (card: BoardCard): Key => {
    const value = card.fields.find((each) => each.fieldId === field.id)?.value;
    if (!value) return null;
    if (field.type === 'number') return Number(value);
    // A choice goes by the place it has among the others: High, Medium, Low.
    return field.type === 'select' ? (places.get(value) ?? null) : value;
  };
};

function keyOf(content: BoardContent, by: TableColumn): ((card: BoardCard) => Key) | null {
  const names = <T>(rows: readonly T[], id: (row: T) => number, name: (row: T) => string) => {
    const all = new Map(rows.map((row) => [id(row), name(row)]));
    return (ids: readonly number[]): Key =>
      ids
        .map((each) => all.get(each) ?? '')
        .sort(collator.compare)
        .join(' ') || null;
  };
  switch (by) {
    case 'number':
      return (card) => card.number;
    case 'title':
      return (card) => card.title;
    case 'labels': {
      const text = names(
        content.labels,
        (label) => label.id,
        (label) => label.name || label.color,
      );
      return (card) => text(card.labelIds);
    }
    case 'people': {
      const text = names(
        content.people,
        (person) => person.userId,
        (person) => person.displayName,
      );
      return (card) => text(card.memberIds);
    }
    case 'start':
      return (card) => (card.startAt ? Date.parse(card.startAt) : null);
    case 'due':
      return (card) => (card.dueAt ? Date.parse(card.dueAt) : null);
    case 'progress':
      return (card) =>
        card.completedAt
          ? 2
          : card.checklistItems
            ? card.checklistDone / card.checklistItems
            : null;
    case 'updated':
      return (card) => Date.parse(card.updatedAt);
    default: {
      const field = content.fields.find((each) => `field:${each.id}` === by);
      return field ? fieldKey(field) : null;
    }
  }
}

/** The cards as the table has them. Those with nothing in the column come last, either way round. */
export function sortCards(
  content: BoardContent,
  cards: readonly BoardCard[],
  { by, down }: TableSort,
): BoardCard[] {
  const lists = new Map(inOrder(content.lists).map((list, index) => [list.id, index]));
  const place = (card: BoardCard): number => lists.get(card.listId) ?? lists.size;
  const onBoard = [...cards].sort((a, b) => place(a) - place(b) || byPlace(a, b));
  const key = by === 'list' ? place : keyOf(content, by);
  if (!key) return onBoard;
  const turn = down ? -1 : 1;
  return onBoard
    .map((card) => ({ card, key: key(card) }))
    .sort((a, b) => {
      if (a.key === null || b.key === null) return Number(a.key === null) - Number(b.key === null);
      return (
        turn *
        (typeof a.key === 'number' && typeof b.key === 'number'
          ? a.key - b.key
          : collator.compare(String(a.key), String(b.key)))
      );
    })
    .map(({ card }) => card);
}

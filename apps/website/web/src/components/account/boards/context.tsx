import { createContext, useContext, useSyncExternalStore } from 'react';
import {
  type BoardCard,
  type BoardContent,
  type BoardPerson,
  type BoardStore,
  type CardChange,
  previewUrl,
} from '@/lib/account/boards';

/** What every part of an open board works with. It stays the same while the cards change. */
export interface BoardTools {
  store: BoardStore;
  /** Who is signed in. */
  me: number;
  /** Whether cards can be changed: not by a Viewer, and by nobody on a closed board. */
  writable: boolean;
  /** Whether the board itself can be. */
  manageable: boolean;
  openCard: (id: number | null) => void;
  /** Whether this is the page of a share link: it shows no people, and nothing can be changed. */
  shared: boolean;
  cardLink: (cardId: number) => string;
  previewLink: (attachmentId: number) => string;
  /** Says something to a screen reader that the eye sees by itself. */
  announce: (text: string) => void;
}

/** Where things are for someone who is signed in. */
export const ACCOUNT_LINKS = {
  shared: false,
  // On the board's own page, so in a new tab it opens over its board.
  cardLink: (cardId: number) => `?card=${cardId}`,
  previewLink: previewUrl,
};

const Context = createContext<BoardTools | null>(null);
export const BoardToolsProvider = Context.Provider;

export function useBoardTools(): BoardTools {
  const tools = useContext(Context);
  if (!tools) throw new Error('This part belongs on a board.');
  return tools;
}

/** The tools, and the board as it is now. Draws again with every change. */
export function useBoard(): BoardTools & { content: BoardContent } {
  const tools = useBoardTools();
  const { content } = useSyncExternalStore(tools.store.subscribe, tools.store.getState);
  if (!content) throw new Error('The board is not open.');
  return { ...tools, content };
}

/** Those who can be put on a card: whoever can open the board. */
export const readers = (content: BoardContent): BoardPerson[] =>
  content.people.filter((person) => person.access !== 'name');

/** What a menu or a popover changes about a card, wherever the card is open from. */
export interface CardActions {
  card: BoardCard;
  change: (patch: CardChange) => void;
  setLabel: (labelId: number, on: boolean) => void;
  setMember: (userId: number, on: boolean) => void;
}

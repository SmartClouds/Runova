import type {
  BoardContent,
  BoardResult,
  BoardTransport,
  SharedBoard,
  SharedCard,
} from '../../../../../../desktop/src/shared/boards/model';
import { apiRequest } from '../api';

/**
 * A board as its share link shows it (E142), in the shape the board's own views read. Who is on a
 * card, how much was said about it and when it was made are not sent, so they are empty here, and
 * the views leave out what is made of them.
 */
export const SHARED_BOARD_ID = 0;

const aCard = (card: SharedCard): BoardContent['cards'][number] => ({
  ...card,
  boardId: SHARED_BOARD_ID,
  isTemplate: false,
  repeats: false,
  memberIds: [],
  comments: 0,
  attachments: 0,
  votes: 0,
  createdAt: '',
  updatedAt: '',
  archivedAt: null,
  revision: 0,
});

export function sharedContent(shared: SharedBoard): BoardContent {
  const own = { boardId: SHARED_BOARD_ID, revision: 0 };
  return {
    board: {
      id: SHARED_BOARD_ID,
      teamId: 0,
      teamName: '',
      name: shared.name,
      description: shared.description,
      background: shared.background,
      // There is a picture or not. Its address is the same either way, and has the link's key in it.
      backgroundFileId: shared.hasPicture ? shared.revision : null,
      visibility: 'team',
      access: 'read',
      starred: false,
      watching: false,
      lastOpenedAt: null,
      openCards: null,
      isTemplate: false,
      shared: true,
      createdAt: '',
      closedAt: null,
      revision: shared.revision,
    },
    lists: shared.lists.map((list) => ({ ...list, ...own, wipLimit: null, archivedAt: null })),
    labels: shared.labels.map((label) => ({ ...label, ...own })),
    fields: shared.fields.map((field) => ({ ...field, ...own })),
    people: [],
    buttons: [],
    cards: shared.cards.map(aCard),
  };
}

export const sharedPath = (token: string): string => `/shared-boards/${encodeURIComponent(token)}`;

/** What a board's store needs, for a board that is only read. */
export const sharedTransport = (token: string): BoardTransport => ({
  async request<T>(): Promise<BoardResult<T>> {
    const answer = (await apiRequest<SharedBoard>(sharedPath(token))) as BoardResult<SharedBoard>;
    return answer.ok
      ? { ok: true, value: sharedContent(answer.value) as T, etag: null }
      : (answer as BoardResult<T>);
  },
});

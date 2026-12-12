import type {
  BoardCard,
  BoardContent,
  BoardList,
  BoardMethod,
  BoardProblem,
  BoardResult,
  BoardSummary,
  BoardTransport,
} from './model';

/** Boards and an API to answer for them, for tests on the website and in the desktop app. */

export const aBoard = (over: Partial<BoardSummary> = {}): BoardSummary => ({
  id: 1,
  teamId: 7,
  teamName: 'Studio',
  name: 'Launch',
  description: null,
  background: 'slate',
  backgroundFileId: null,
  visibility: 'team',
  access: 'manage',
  starred: false,
  watching: false,
  lastOpenedAt: null,
  openCards: 0,
  isTemplate: false,
  shared: false,
  createdAt: '2026-12-01T09:00:00Z',
  closedAt: null,
  revision: 10,
  ...over,
});

export const aList = (id: number, over: Partial<BoardList> = {}): BoardList => ({
  id,
  boardId: 1,
  name: `List ${id}`,
  color: null,
  position: id * 100,
  wipLimit: null,
  archivedAt: null,
  revision: 1,
  ...over,
});

export const aCard = (id: number, over: Partial<BoardCard> = {}): BoardCard => ({
  id,
  boardId: 1,
  listId: 1,
  number: id,
  title: `Card ${id}`,
  hasDescription: false,
  isTemplate: false,
  coverColor: null,
  coverFileId: null,
  location: null,
  startAt: null,
  dueAt: null,
  completedAt: null,
  repeats: false,
  labelIds: [],
  memberIds: [],
  fields: [],
  checklistItems: 0,
  checklistDone: 0,
  comments: 0,
  attachments: 0,
  votes: 0,
  position: id * 100,
  createdAt: '2026-12-01T09:00:00Z',
  updatedAt: '2026-12-01T09:00:00Z',
  archivedAt: null,
  revision: 1,
  ...over,
});

export const aContent = (over: Partial<BoardContent> = {}): BoardContent => ({
  board: aBoard(),
  lists: [aList(1), aList(2)],
  labels: [],
  fields: [],
  people: [],
  buttons: [],
  cards: [aCard(1), aCard(2), aCard(3, { listId: 2 })],
  ...over,
});

export const aProblem = (status: number, detail = 'No.'): BoardProblem => ({
  status,
  type: 'problem',
  title: 'Problem',
  detail,
  errors: {},
});

interface Asked {
  method: BoardMethod;
  path: string;
  body: unknown;
  ifMatch: string | undefined;
  answer: (value?: unknown) => Promise<void>;
  refuse: (problem: BoardProblem) => Promise<void>;
}

/** An API that answers when the test says so, so a test can look at what shows in between. */
export class FakeBoardApi implements BoardTransport {
  readonly asked: Asked[] = [];
  private waiting: Asked[] = [];

  request<T>(
    path: string,
    init: { method?: BoardMethod; body?: unknown; ifMatch?: string } = {},
  ): Promise<BoardResult<T>> {
    return new Promise((resolve) => {
      const end = async (result: BoardResult<unknown>): Promise<void> => {
        this.waiting = this.waiting.filter((each) => each !== asked);
        resolve(result as BoardResult<T>);
        await settled();
      };
      const asked: Asked = {
        method: init.method ?? 'GET',
        path,
        body: init.body,
        ifMatch: init.ifMatch,
        answer: (value = null) => end({ ok: true, value, etag: null }),
        refuse: (problem) => end({ ok: false, problem }),
      };
      this.asked.push(asked);
      this.waiting.push(asked);
    });
  }

  /** The request that has waited longest for its answer. */
  get next(): Asked {
    const [first] = this.waiting;
    if (!first) throw new Error('Nothing was asked.');
    return first;
  }

  get open(): number {
    return this.waiting.length;
  }
}

/** Lets the promises that are ready run. */
export const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

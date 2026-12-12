import type {
  BoardCard,
  BoardChanges,
  BoardContent,
  BoardField,
  BoardLabel,
  BoardList,
  BoardMethod,
  BoardPerson,
  BoardProblem,
  BoardResult,
  BoardRole,
  BoardSummary,
  BoardTransport,
  Place,
} from './model';
import { positionAt } from './order';
import { Overlay } from './overlay';

export interface BoardState {
  /** `gone`: the board was deleted, or is not this person's to see any more. */
  phase: 'loading' | 'ready' | 'failed' | 'gone';
  content: BoardContent | null;
  /** Why it did not load. */
  problem: BoardProblem | null;
  /** Whether a change is on its way. */
  saving: boolean;
}

export interface BoardStoreOptions {
  /** A change the server refused, after it was taken back. */
  refused?: (problem: BoardProblem) => void;
  now?: () => string;
}

interface Row {
  id: number;
  revision: number;
}

/** Puts a row in, unless what is there is newer: answers can come out of order. */
function upsert<T extends Row>(rows: T[], row: T): T[] {
  const at = rows.findIndex((each) => each.id === row.id);
  if (at < 0) return [...rows, row];
  const old = rows[at] as T;
  if (old.revision > row.revision) return rows;
  const next = [...rows];
  next[at] = row;
  return next;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const without = <T extends { id: number }>(rows: T[], id: number): T[] =>
  rows.some((row) => row.id === id) ? rows.filter((row) => row.id !== id) : rows;

const changeRow = <T extends { id: number }>(rows: T[], id: number, change: (row: T) => T): T[] =>
  rows.map((row) => (row.id === id ? change(row) : row));

export function putCard(content: BoardContent, card: BoardCard): BoardContent {
  const shows =
    card.archivedAt === null &&
    card.boardId === content.board.id &&
    content.lists.some((list) => list.id === card.listId);
  return {
    ...content,
    cards: shows ? upsert(content.cards, card) : without(content.cards, card.id),
  };
}

export function putList(content: BoardContent, list: BoardList): BoardContent {
  if (list.archivedAt === null && list.boardId === content.board.id)
    return { ...content, lists: upsert(content.lists, list) };
  // Its cards go with it. When it comes back, the server sends them again.
  return {
    ...content,
    lists: without(content.lists, list.id),
    cards: content.cards.filter((card) => card.listId !== list.id),
  };
}

/** The content with what changed since. */
export function mergeChanges(content: BoardContent, changes: BoardChanges): BoardContent {
  let next: BoardContent = {
    ...content,
    board: changes.board,
    // Always sent whole. The old ones stay when nothing changed, so nothing is drawn again for it.
    people: same(content.people, changes.people) ? content.people : changes.people,
    buttons: changes.buttons ?? content.buttons,
    labels: changes.labels.reduce(upsert, content.labels),
    fields: changes.fields.reduce(upsert, content.fields),
  };
  // Lists first: a card in a list that is new needs the list to be there.
  next = changes.lists.reduce(putList, next);
  next = changes.cards.reduce(putCard, next);
  for (const { kind, id } of changes.deleted) {
    if (kind === 'card') next = { ...next, cards: without(next.cards, id) };
    if (kind === 'label') next = { ...next, labels: without(next.labels, id) };
    if (kind === 'field') next = { ...next, fields: without(next.fields, id) };
    if (kind === 'list')
      next = {
        ...next,
        lists: without(next.lists, id),
        cards: next.cards.filter((card) => card.listId !== id),
      };
  }
  return next;
}

export type CardChange = Partial<
  Pick<
    BoardCard,
    | 'title'
    | 'coverColor'
    | 'coverFileId'
    | 'location'
    | 'startAt'
    | 'dueAt'
    | 'isTemplate'
    | 'completedAt'
  >
> & { archived?: boolean };

/** One open board: what is on it, the changes this person makes, and those that others do. */
export class BoardStore {
  private readonly listeners = new Set<() => void>();
  private readonly content: Overlay<BoardContent>;
  private readonly ids = new Map<number, number>();
  private state: BoardState = { phase: 'loading', content: null, problem: null, saving: false };
  private phase: BoardState['phase'] = 'loading';
  private problem: BoardProblem | null = null;
  private reading: Promise<void> | null = null;
  private again = false;
  private nextId = -1;

  constructor(
    readonly boardId: number,
    private readonly transport: BoardTransport,
    private readonly options: BoardStoreOptions = {},
  ) {
    this.content = new Overlay(() => this.publish());
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): BoardState => this.state;

  private publish(): void {
    this.state = {
      phase: this.phase,
      content: this.content.value,
      problem: this.problem,
      saving: this.content.waiting > 0,
    };
    for (const listener of this.listeners) listener();
  }

  private end(problem: BoardProblem): void {
    this.phase = problem.status === 404 ? 'gone' : 'failed';
    this.problem = problem;
    if (this.phase === 'gone') this.content.replace(null);
    else this.publish();
  }

  async load(): Promise<void> {
    const answer = await this.transport.request<BoardContent>(`/boards/${this.boardId}`);
    if (!answer.ok) {
      // A board that is open stays open through a bad connection.
      if (this.content.settled === null || answer.problem.status === 404) this.end(answer.problem);
      return;
    }
    this.phase = 'ready';
    this.problem = null;
    this.content.replace(answer.value);
  }

  /** The hub says the board is at a revision. */
  heard(revision: number): void {
    const known = this.content.settled?.board.revision;
    if (known === undefined || revision > known) void this.refresh();
  }

  /** Reads what changed. Asked again while it reads, it reads once more after. */
  refresh(): Promise<void> {
    if (this.reading) {
      this.again = true;
      return this.reading;
    }
    this.reading = this.read().finally(() => {
      this.reading = null;
      if (this.again) {
        this.again = false;
        void this.refresh();
      }
    });
    return this.reading;
  }

  private async read(): Promise<void> {
    const since = this.content.settled?.board.revision;
    if (since === undefined) return this.load();
    const answer = await this.transport.request<BoardChanges>(
      `/boards/${this.boardId}/changes?since=${since}`,
    );
    if (!answer.ok) {
      if (answer.problem.status === 404) this.end(answer.problem);
      return;
    }
    if (answer.value.reload) return this.load();
    this.phase = 'ready';
    this.content.update((base) => mergeChanges(base, answer.value));
  }

  /** The id the server gave a row that was made here a moment ago. */
  private readonly real = (id: number): number => this.ids.get(id) ?? id;

  private realPlace(place: Place): Place {
    if (place.afterId === undefined) return place;
    const afterId = this.real(place.afterId);
    return afterId < 0 ? {} : { afterId };
  }

  private async change<R>(
    method: BoardMethod,
    path: () => string,
    body: (() => unknown) | undefined,
    apply: (content: BoardContent) => BoardContent,
    settle?: (content: BoardContent, answer: R) => BoardContent,
    ifMatch?: string,
  ): Promise<BoardResult<R>> {
    const answer = await this.content.run<R>({
      apply,
      settle,
      send: () => {
        const at = path();
        // Something made just before this that the server refused: there is nothing to change.
        if (/\/-\d/.test(at)) return Promise.resolve({ ok: false, problem: NEVER_MADE });
        return this.transport.request<R>(at, {
          method,
          ...(body && { body: body() }),
          ...(ifMatch && { ifMatch }),
        });
      },
    });
    if (!answer.ok && answer.problem !== NEVER_MADE) this.options.refused?.(answer.problem);
    if (this.content.waiting === 0) void this.refresh();
    return answer;
  }

  private now(): string {
    return this.options.now?.() ?? new Date().toISOString();
  }

  private applyCard(
    id: number,
    change: (card: BoardCard, content: BoardContent) => BoardCard,
  ): (content: BoardContent) => BoardContent {
    return (content) => ({
      ...content,
      cards: changeRow(content.cards, this.real(id), (card) => change(card, content)),
    });
  }

  // ---- The board itself

  patchBoard(
    patch: Partial<
      Pick<BoardSummary, 'name' | 'description' | 'background' | 'visibility' | 'isTemplate'>
    > & { closed?: boolean },
  ): Promise<BoardResult<BoardSummary>> {
    const { closed, ...shown } = patch;
    return this.change<BoardSummary>(
      'PATCH',
      () => `/boards/${this.boardId}`,
      () => patch,
      (content) => ({
        ...content,
        board: {
          ...content.board,
          ...shown,
          ...(shown.background !== undefined && { backgroundFileId: null }),
          ...(closed !== undefined && { closedAt: closed ? this.now() : null }),
        },
      }),
      // The revision stays what it was: the rows that came with it have yet to be read.
      (content, board) => ({ ...content, board: { ...board, revision: content.board.revision } }),
    );
  }

  star(on: boolean): Promise<BoardResult<null>> {
    return this.change<null>(
      on ? 'PUT' : 'DELETE',
      () => `/boards/${this.boardId}/stars/current`,
      undefined,
      (content) => ({ ...content, board: { ...content.board, starred: on } }),
    );
  }

  watch(on: boolean): Promise<BoardResult<null>> {
    return this.change<null>(
      on ? 'PUT' : 'DELETE',
      () => `/boards/${this.boardId}/watches/current`,
      undefined,
      (content) => ({ ...content, board: { ...content.board, watching: on } }),
    );
  }

  setMember(userId: number, role: BoardRole): Promise<BoardResult<BoardPerson>> {
    return this.change<BoardPerson>(
      'PUT',
      () => `/boards/${this.boardId}/members/${userId}`,
      () => ({ role }),
      (content) => ({
        ...content,
        people: content.people.map((each) =>
          each.userId === userId ? { ...each, boardRole: role } : each,
        ),
      }),
      (content, person) => ({
        ...content,
        people: content.people.some((each) => each.userId === userId)
          ? content.people.map((each) => (each.userId === userId ? person : each))
          : [...content.people, person],
      }),
    );
  }

  removeMember(userId: number): Promise<BoardResult<null>> {
    return this.change<null>(
      'DELETE',
      () => `/boards/${this.boardId}/members/${userId}`,
      undefined,
      (content) => ({
        ...content,
        // On a team board the person still has it through the team.
        people:
          content.board.visibility === 'private'
            ? content.people.filter((each) => each.userId !== userId)
            : content.people.map((each) =>
                each.userId === userId ? { ...each, boardRole: null } : each,
              ),
      }),
    );
  }

  // ---- Lists

  addList(name: string, place: Place = {}): Promise<BoardResult<BoardList>> {
    const id = this.nextId--;
    return this.change<BoardList>(
      'POST',
      () => `/boards/${this.boardId}/lists`,
      () => ({ name, ...this.realPlace(place) }),
      (content) => ({
        ...content,
        lists: [
          ...content.lists,
          {
            id,
            boardId: this.boardId,
            name,
            color: null,
            position: positionAt(content.lists, this.realPlace(place)),
            wipLimit: null,
            archivedAt: null,
            revision: 0,
          },
        ],
      }),
      (content, list) => {
        this.ids.set(id, list.id);
        return putList(content, list);
      },
    );
  }

  patchList(
    id: number,
    patch: Partial<Pick<BoardList, 'name' | 'color' | 'wipLimit'>> & { archived?: boolean },
  ): Promise<BoardResult<BoardList>> {
    const { archived, ...shown } = patch;
    return this.change<BoardList>(
      'PATCH',
      () => `/board-lists/${this.real(id)}`,
      () => patch,
      (content) => {
        const list = content.lists.find((each) => each.id === this.real(id));
        return list
          ? putList(content, { ...list, ...shown, archivedAt: archived ? this.now() : null })
          : content;
      },
      putList,
    );
  }

  moveList(id: number, place: Place): Promise<BoardResult<BoardList>> {
    return this.change<BoardList>(
      'POST',
      () => `/board-lists/${this.real(id)}/moves`,
      () => this.realPlace(place),
      (content) => ({
        ...content,
        lists: changeRow(content.lists, this.real(id), (list) => ({
          ...list,
          position: positionAt(content.lists, this.realPlace(place), list.id),
        })),
      }),
      putList,
    );
  }

  moveListToBoard(id: number, boardId: number): Promise<BoardResult<BoardList>> {
    return this.change<BoardList>(
      'POST',
      () => `/board-lists/${this.real(id)}/moves`,
      () => ({ boardId }),
      (content) => {
        const list = content.lists.find((each) => each.id === this.real(id));
        return list ? putList(content, { ...list, boardId }) : content;
      },
      putList,
    );
  }

  copyList(id: number, name?: string): Promise<BoardResult<BoardList>> {
    return this.change<BoardList>(
      'POST',
      () => `/board-lists/${this.real(id)}/copies`,
      () => ({ name }),
      (content) => content,
      putList,
    );
  }

  sortList(id: number, by: 'title' | 'due' | 'created' | 'newest'): Promise<BoardResult<null>> {
    return this.change<null>(
      'POST',
      () => `/board-lists/${this.real(id)}/sorts`,
      () => ({ by }),
      (content) => content,
    );
  }

  moveAllCards(id: number, toListId: number): Promise<BoardResult<null>> {
    return this.change<null>(
      'POST',
      () => `/board-lists/${this.real(id)}/card-moves`,
      () => ({ toListId: this.real(toListId) }),
      (content) => {
        const to = this.real(toListId);
        const last = positionAt(
          content.cards.filter((card) => card.listId === to),
          {},
        );
        return {
          ...content,
          cards: content.cards.map((card) =>
            card.listId === this.real(id)
              ? { ...card, listId: to, position: last + card.position }
              : card,
          ),
        };
      },
    );
  }

  archiveAllCards(id: number): Promise<BoardResult<null>> {
    return this.change<null>(
      'POST',
      () => `/board-lists/${this.real(id)}/card-archives`,
      undefined,
      (content) => ({
        ...content,
        cards: content.cards.filter((card) => card.listId !== this.real(id)),
      }),
    );
  }

  // ---- Labels and fields

  addLabel(name: string, color: string): Promise<BoardResult<BoardLabel>> {
    return this.change<BoardLabel>(
      'POST',
      () => `/boards/${this.boardId}/labels`,
      () => ({ name, color }),
      (content) => content,
      (content, label) => ({ ...content, labels: upsert(content.labels, label) }),
    );
  }

  patchLabel(
    id: number,
    patch: { name?: string; color?: string },
  ): Promise<BoardResult<BoardLabel>> {
    return this.change<BoardLabel>(
      'PATCH',
      () => `/board-labels/${id}`,
      () => patch,
      (content) => ({
        ...content,
        labels: changeRow(content.labels, id, (label) => ({ ...label, ...patch })),
      }),
      (content, label) => ({ ...content, labels: upsert(content.labels, label) }),
    );
  }

  deleteLabel(id: number): Promise<BoardResult<null>> {
    return this.change<null>(
      'DELETE',
      () => `/board-labels/${id}`,
      undefined,
      (content) => ({
        ...content,
        labels: without(content.labels, id),
        cards: content.cards.map((card) =>
          card.labelIds.includes(id)
            ? { ...card, labelIds: card.labelIds.filter((each) => each !== id) }
            : card,
        ),
      }),
    );
  }

  addField(field: {
    name: string;
    type: BoardField['type'];
    options?: { name: string; color?: string | null }[];
    onCard?: boolean;
  }): Promise<BoardResult<BoardField>> {
    return this.change<BoardField>(
      'POST',
      () => `/boards/${this.boardId}/fields`,
      () => field,
      (content) => content,
      (content, made) => ({ ...content, fields: upsert(content.fields, made) }),
    );
  }

  patchField(
    id: number,
    patch: {
      name?: string;
      onCard?: boolean;
      options?: { id?: string; name: string; color?: string | null }[];
    },
  ): Promise<BoardResult<BoardField>> {
    const { options: _, ...shown } = patch;
    return this.change<BoardField>(
      'PATCH',
      () => `/board-fields/${id}`,
      () => patch,
      (content) => ({
        ...content,
        fields: changeRow(content.fields, id, (field) => ({ ...field, ...shown })),
      }),
      (content, field) => ({ ...content, fields: upsert(content.fields, field) }),
    );
  }

  deleteField(id: number): Promise<BoardResult<null>> {
    return this.change<null>(
      'DELETE',
      () => `/board-fields/${id}`,
      undefined,
      (content) => ({
        ...content,
        fields: without(content.fields, id),
        cards: content.cards.map((card) => ({
          ...card,
          fields: card.fields.filter((value) => value.fieldId !== id),
        })),
      }),
    );
  }

  // ---- Cards

  addCard(
    listId: number,
    card: { title: string; labelIds?: number[]; memberIds?: number[]; dueAt?: string | null },
    place: Place = {},
  ): Promise<BoardResult<BoardCard>> {
    const id = this.nextId--;
    const made = this.now();
    return this.change<BoardCard>(
      'POST',
      () => `/board-lists/${this.real(listId)}/cards`,
      () => ({ ...card, ...this.realPlace(place) }),
      (content) => ({
        ...content,
        cards: [
          ...content.cards,
          {
            id,
            boardId: this.boardId,
            listId: this.real(listId),
            number: 0,
            title: card.title,
            hasDescription: false,
            isTemplate: false,
            coverColor: null,
            coverFileId: null,
            location: null,
            startAt: null,
            dueAt: card.dueAt ?? null,
            completedAt: null,
            repeats: false,
            labelIds: card.labelIds ?? [],
            memberIds: card.memberIds ?? [],
            fields: [],
            checklistItems: 0,
            checklistDone: 0,
            comments: 0,
            attachments: 0,
            votes: 0,
            position: positionAt(
              content.cards.filter((each) => each.listId === this.real(listId)),
              this.realPlace(place),
            ),
            createdAt: made,
            updatedAt: made,
            archivedAt: null,
            revision: 0,
          },
        ],
      }),
      (content, answer) => {
        this.ids.set(id, answer.id);
        return putCard(content, answer);
      },
    );
  }

  moveCard(id: number, listId: number, place: Place): Promise<BoardResult<BoardCard>> {
    return this.change<BoardCard>(
      'POST',
      () => `/cards/${this.real(id)}/moves`,
      () => ({ listId: this.real(listId), ...this.realPlace(place) }),
      this.applyCard(id, (card, content) => ({
        ...card,
        listId: this.real(listId),
        position: positionAt(
          content.cards.filter((each) => each.listId === this.real(listId)),
          this.realPlace(place),
          card.id,
        ),
      })),
      putCard,
    );
  }

  /** To a list of another board, which takes the card off this one. */
  moveCardToBoard(id: number, listId: number): Promise<BoardResult<BoardCard>> {
    return this.change<BoardCard>(
      'POST',
      () => `/cards/${this.real(id)}/moves`,
      () => ({ listId }),
      (content) => ({ ...content, cards: without(content.cards, this.real(id)) }),
      putCard,
    );
  }

  copyCard(id: number, listId: number, title?: string): Promise<BoardResult<BoardCard>> {
    return this.change<BoardCard>(
      'POST',
      () => `/cards/${this.real(id)}/copies`,
      () => ({ listId: this.real(listId), title }),
      (content) => content,
      putCard,
    );
  }

  /** Anything on the card's face. A title sent from here goes over whatever is there. */
  patchCard(id: number, patch: CardChange): Promise<BoardResult<{ card: BoardCard }>> {
    const { archived, completedAt, ...shown } = patch;
    return this.change<{ card: BoardCard }>(
      'PATCH',
      () => `/cards/${this.real(id)}`,
      () => ({
        ...shown,
        ...(completedAt !== undefined && { completed: completedAt !== null }),
        ...(archived !== undefined && { archived }),
      }),
      (content) => {
        const card = content.cards.find((each) => each.id === this.real(id));
        return card
          ? putCard(content, {
              ...card,
              ...shown,
              ...(completedAt !== undefined && { completedAt }),
              archivedAt: archived ? this.now() : null,
            })
          : content;
      },
      (content, answer) => putCard(content, answer.card),
      shown.title === undefined ? undefined : '*',
    );
  }

  completeCard(id: number, completed: boolean): Promise<BoardResult<{ card: BoardCard }>> {
    return this.patchCard(id, { completedAt: completed ? this.now() : null });
  }

  deleteCard(id: number): Promise<BoardResult<null>> {
    return this.change<null>(
      'DELETE',
      () => `/cards/${this.real(id)}`,
      undefined,
      (content) => ({
        ...content,
        cards: without(content.cards, this.real(id)),
      }),
    );
  }

  setLabel(id: number, labelId: number, on: boolean): Promise<BoardResult<null>> {
    return this.change<null>(
      on ? 'PUT' : 'DELETE',
      () => `/cards/${this.real(id)}/labels/${labelId}`,
      undefined,
      this.applyCard(id, (card) => ({ ...card, labelIds: toggled(card.labelIds, labelId, on) })),
    );
  }

  setCardMember(id: number, userId: number, on: boolean): Promise<BoardResult<null>> {
    return this.change<null>(
      on ? 'PUT' : 'DELETE',
      () => `/cards/${this.real(id)}/members/${userId}`,
      undefined,
      this.applyCard(id, (card) => ({ ...card, memberIds: toggled(card.memberIds, userId, on) })),
    );
  }

  setFieldValue(id: number, fieldId: number, value: string | null): Promise<BoardResult<null>> {
    return this.change<null>(
      'PUT',
      () => `/cards/${this.real(id)}/fields/${fieldId}`,
      () => ({ value }),
      this.applyCard(id, (card) => ({
        ...card,
        fields: [
          ...card.fields.filter((each) => each.fieldId !== fieldId),
          ...(value === null ? [] : [{ fieldId, value }]),
        ],
      })),
    );
  }

  /** Presses a button. What it did comes with the next changes. */
  press(
    ruleId: number,
    cardId?: number,
  ): Promise<BoardResult<{ problem: string | null; cards: number }>> {
    return this.change<{ problem: string | null; cards: number }>(
      'POST',
      () => `/board-rules/${ruleId}/runs`,
      () => ({ cardId: cardId === undefined ? undefined : this.real(cardId) }),
      (content) => content,
      (content) => content,
    );
  }
}

const NEVER_MADE: BoardProblem = {
  status: 0,
  type: 'never-made',
  title: '',
  detail: '',
  errors: {},
};

const toggled = (ids: number[], id: number, on: boolean): number[] =>
  on ? (ids.includes(id) ? ids : [...ids, id]) : ids.filter((each) => each !== id);

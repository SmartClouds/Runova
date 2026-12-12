import type {
  BoardPageOf,
  BoardProblem,
  BoardResult,
  BoardTransport,
  CardAttachment,
  CardComment,
  CardDetail,
  Checklist,
  ChecklistItem,
  Place,
  RelationKind,
  RepeatUnit,
} from './model';
import { positionAt } from './order';
import { Overlay } from './overlay';

/** What is on an open card besides its face, which the board's store has. */
export interface CardContent {
  detail: CardDetail;
  /** Newest first. */
  comments: CardComment[];
  moreComments: boolean;
}

/** Someone else saved another text while this one was being written. */
export interface TextConflict {
  field: 'title' | 'description';
  mine: string;
  theirs: string;
}

export interface CardState {
  phase: 'loading' | 'ready' | 'failed' | 'gone';
  content: CardContent | null;
  problem: BoardProblem | null;
  conflict: TextConflict | null;
  saving: boolean;
}

export interface CardStoreOptions {
  /** Who is signed in, for their own votes and reactions. */
  me: number;
  refused?: (problem: BoardProblem) => void;
  /** Something changed that shows on the card's face too. */
  changed?: () => void;
  now?: () => string;
}

const COMMENTS_A_PAGE = 30;

const item = (
  content: CardContent,
  id: number,
  change: (each: ChecklistItem) => ChecklistItem,
): CardContent =>
  lists(content, (all) =>
    all.map((list) =>
      list.items.some((each) => each.id === id)
        ? { ...list, items: list.items.map((each) => (each.id === id ? change(each) : each)) }
        : list,
    ),
  );

const lists = (content: CardContent, change: (all: Checklist[]) => Checklist[]): CardContent => ({
  ...content,
  detail: { ...content.detail, checklists: change(content.detail.checklists) },
});

const put = <T extends { id: number }>(rows: T[], row: T): T[] =>
  rows.some((each) => each.id === row.id)
    ? rows.map((each) => (each.id === row.id ? row : each))
    : [...rows, row];

/** One open card: its texts, checklists, files, relations and comments. */
export class CardStore {
  private readonly listeners = new Set<() => void>();
  private readonly content: Overlay<CardContent>;
  private state: CardState = {
    phase: 'loading',
    content: null,
    problem: null,
    conflict: null,
    saving: false,
  };
  private phase: CardState['phase'] = 'loading';
  private problem: BoardProblem | null = null;
  private conflict: TextConflict | null = null;
  private pages = 1;
  private nextId = -1;

  constructor(
    readonly cardId: number,
    private readonly transport: BoardTransport,
    private readonly options: CardStoreOptions,
  ) {
    this.content = new Overlay(() => this.publish());
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): CardState => this.state;

  private publish(): void {
    this.state = {
      phase: this.phase,
      content: this.content.value,
      problem: this.problem,
      conflict: this.conflict,
      saving: this.content.waiting > 0,
    };
    for (const listener of this.listeners) listener();
  }

  private readComments(
    page: number,
    pageSize: number,
  ): Promise<BoardResult<BoardPageOf<CardComment>>> {
    return this.transport.request(
      `/cards/${this.cardId}/comments?page=${page}&pageSize=${pageSize}`,
    );
  }

  /** Reads the card again, with as many comments as are open. */
  async load(): Promise<void> {
    const [detail, comments] = await Promise.all([
      this.transport.request<CardDetail>(`/cards/${this.cardId}`),
      this.readComments(1, Math.min(COMMENTS_A_PAGE * this.pages, 100)),
    ]);
    if (!detail.ok || !comments.ok) {
      const problem = detail.ok ? (comments as { problem: BoardProblem }).problem : detail.problem;
      if (this.content.settled !== null && problem.status !== 404) return;
      this.phase = problem.status === 404 ? 'gone' : 'failed';
      this.problem = problem;
      this.content.replace(null);
      return;
    }
    this.phase = 'ready';
    this.problem = null;
    // Answers can cross: the one that knows the later revision stays.
    const known = this.content.settled?.detail.card.revision ?? 0;
    if (
      detail.value.card.boardId === this.content.settled?.detail.card.boardId &&
      detail.value.card.revision < known
    )
      return;
    this.content.replace({
      detail: detail.value,
      comments: comments.value.items,
      moreComments: comments.value.totalItems > comments.value.items.length,
    });
  }

  async loadMoreComments(): Promise<void> {
    this.pages += 1;
    const answer = await this.readComments(this.pages, COMMENTS_A_PAGE);
    if (!answer.ok) {
      this.options.refused?.(answer.problem);
      return;
    }
    this.content.update((base) => {
      const seen = new Set(base.comments.map((each) => each.id));
      return {
        ...base,
        comments: [...base.comments, ...answer.value.items.filter((each) => !seen.has(each.id))],
        moreComments: answer.value.page < answer.value.totalPages,
      };
    });
  }

  private now(): string {
    return this.options.now?.() ?? new Date().toISOString();
  }

  private async change<R>(
    init: Parameters<BoardTransport['request']>[1] & { path: string },
    apply: (content: CardContent) => CardContent,
    settle?: (content: CardContent, answer: R) => CardContent,
  ): Promise<BoardResult<R>> {
    const { path, ...rest } = init;
    const answer = await this.content.run<R>({
      apply,
      settle,
      send: () => this.transport.request<R>(path, rest),
    });
    if (answer.ok) this.options.changed?.();
    else this.options.refused?.(answer.problem);
    return answer;
  }

  private detail(
    change: (detail: CardDetail) => Partial<CardDetail>,
  ): (content: CardContent) => CardContent {
    return (content) => ({ ...content, detail: { ...content.detail, ...change(content.detail) } });
  }

  // ---- Texts

  /**
   * Saves the title or the description over the version the person started from. When someone else
   * was first, nothing is lost: the state has both texts until one is chosen.
   */
  async saveText(
    field: 'title' | 'description',
    text: string,
    version: string,
  ): Promise<BoardResult<CardDetail>> {
    const value = field === 'description' && text.trim() === '' ? null : text;
    const answer = await this.content.run<CardDetail>({
      apply: this.detail((detail) =>
        field === 'title' ? { card: { ...detail.card, title: text } } : { description: value },
      ),
      settle: (content, detail) => ({ ...content, detail }),
      send: () =>
        this.transport.request<CardDetail>(`/cards/${this.cardId}`, {
          method: 'PATCH',
          body: { [field]: value },
          ifMatch: version === '*' ? '*' : `"${version}"`,
        }),
    });
    if (answer.ok) {
      this.options.changed?.();
    } else if (answer.problem.status === 412) {
      await this.load();
      const now = this.content.settled?.detail;
      const theirs = (field === 'title' ? now?.card.title : now?.description) ?? '';
      // The other change may have been to the other text, or the same words: then there is no choice to make.
      if (now && theirs === text) return { ok: true, value: now, etag: null };
      this.conflict = { field, mine: text, theirs };
      this.publish();
    } else {
      this.options.refused?.(answer.problem);
    }
    return answer;
  }

  /** Ends a conflict: with the text to keep, or null to leave theirs. */
  async resolve(text: string | null): Promise<void> {
    const conflict = this.conflict;
    this.conflict = null;
    this.publish();
    const version = this.content.settled?.detail.version;
    if (conflict && text !== null && version) await this.saveText(conflict.field, text, version);
  }

  // ---- Reminders, repeats, watching and votes

  setReminder(minutes: number | null): Promise<BoardResult<CardDetail>> {
    return this.change<CardDetail>(
      { path: `/cards/${this.cardId}`, method: 'PATCH', body: { remindMinutes: minutes } },
      this.detail(() => ({ remindMinutes: minutes })),
      (content, detail) => ({ ...content, detail }),
    );
  }

  setRepeat(
    repeat: { unit: RepeatUnit; every: number } | null,
    offsetMinutes: number,
  ): Promise<BoardResult<CardDetail>> {
    return this.change<CardDetail>(
      {
        path: `/cards/${this.cardId}`,
        method: 'PATCH',
        body: { repeat: repeat && { ...repeat, offsetMinutes } },
      },
      this.detail(() => ({ repeat })),
      (content, detail) => ({ ...content, detail }),
    );
  }

  watch(on: boolean): Promise<BoardResult<null>> {
    return this.change<null>(
      { path: `/cards/${this.cardId}/watches/current`, method: on ? 'PUT' : 'DELETE' },
      this.detail(() => ({ watching: on })),
    );
  }

  vote(on: boolean): Promise<BoardResult<null>> {
    const { me } = this.options;
    return this.change<null>(
      { path: `/cards/${this.cardId}/votes/current`, method: on ? 'PUT' : 'DELETE' },
      this.detail(({ voterIds }) => ({
        voterIds: on ? [...new Set([...voterIds, me])] : voterIds.filter((id) => id !== me),
      })),
    );
  }

  // ---- Checklists

  addChecklist(name: string, copyOfId?: number): Promise<BoardResult<Checklist>> {
    return this.change<Checklist>(
      { path: `/cards/${this.cardId}/checklists`, method: 'POST', body: { name, copyOfId } },
      (content) => content,
      (content, made) => lists(content, (all) => put(all, made)),
    );
  }

  renameChecklist(id: number, name: string): Promise<BoardResult<Checklist>> {
    return this.change<Checklist>(
      { path: `/checklists/${id}`, method: 'PATCH', body: { name } },
      (content) =>
        lists(content, (all) => all.map((each) => (each.id === id ? { ...each, name } : each))),
      (content, made) => lists(content, (all) => put(all, made)),
    );
  }

  deleteChecklist(id: number): Promise<BoardResult<null>> {
    return this.change<null>({ path: `/checklists/${id}`, method: 'DELETE' }, (content) =>
      lists(content, (all) => all.filter((each) => each.id !== id)),
    );
  }

  addItem(checklistId: number, text: string): Promise<BoardResult<ChecklistItem>> {
    const id = this.nextId--;
    const into = (content: CardContent, row: ChecklistItem): CardContent =>
      lists(content, (all) =>
        all.map((each) =>
          each.id === checklistId ? { ...each, items: put(each.items, row) } : each,
        ),
      );
    return this.change<ChecklistItem>(
      { path: `/checklists/${checklistId}/items`, method: 'POST', body: { text } },
      (content) =>
        into(content, {
          id,
          checklistId,
          text,
          position: positionAt(
            content.detail.checklists.find((each) => each.id === checklistId)?.items ?? [],
            {},
          ),
          completedAt: null,
          assigneeId: null,
          dueAt: null,
        }),
      into,
    );
  }

  patchItem(
    id: number,
    patch: {
      text?: string;
      completed?: boolean;
      assigneeId?: number | null;
      dueAt?: string | null;
    },
  ): Promise<BoardResult<ChecklistItem>> {
    const { completed, ...shown } = patch;
    return this.change<ChecklistItem>(
      { path: `/checklist-items/${id}`, method: 'PATCH', body: patch },
      (content) =>
        item(content, id, (each) => ({
          ...each,
          ...shown,
          ...(completed !== undefined && { completedAt: completed ? this.now() : null }),
        })),
      (content, row) => item(content, id, () => row),
    );
  }

  deleteItem(id: number): Promise<BoardResult<null>> {
    return this.change<null>({ path: `/checklist-items/${id}`, method: 'DELETE' }, (content) =>
      withoutItem(content, id),
    );
  }

  moveItem(id: number, checklistId: number, place: Place): Promise<BoardResult<ChecklistItem>> {
    const into = (content: CardContent, row: ChecklistItem): CardContent =>
      lists(withoutItem(content, id), (all) =>
        all.map((each) =>
          each.id === row.checklistId ? { ...each, items: [...each.items, row] } : each,
        ),
      );
    return this.change<ChecklistItem>(
      { path: `/checklist-items/${id}/moves`, method: 'POST', body: { checklistId, ...place } },
      (content) => {
        const all = content.detail.checklists;
        const row = all.flatMap((each) => each.items).find((each) => each.id === id);
        const to = all.find((each) => each.id === checklistId);
        return row && to
          ? into(content, { ...row, checklistId, position: positionAt(to.items, place, id) })
          : content;
      },
      into,
    );
  }

  /** Makes an item a card of its own, right below this one. */
  itemToCard(id: number): Promise<BoardResult<unknown>> {
    return this.change<unknown>(
      { path: `/checklist-items/${id}/cards`, method: 'POST' },
      (content) => withoutItem(content, id),
      (content) => withoutItem(content, id),
    );
  }

  // ---- Files and links

  private addAttachment(content: CardContent, made: CardAttachment): CardContent {
    return {
      ...content,
      detail: {
        ...content.detail,
        attachments: [made, ...content.detail.attachments.filter((each) => each.id !== made.id)],
      },
    };
  }

  /** Puts in a file the client has uploaded itself: how that goes is different for each. */
  uploaded(made: CardAttachment): void {
    this.content.update((base) => this.addAttachment(base, made));
    this.options.changed?.();
  }

  addLink(url: string, name?: string): Promise<BoardResult<CardAttachment>> {
    return this.change<CardAttachment>(
      {
        path: `/cards/${this.cardId}/links`,
        method: 'POST',
        body: { url, name: name || undefined },
      },
      (content) => content,
      (content, made) => this.addAttachment(content, made),
    );
  }

  renameAttachment(id: number, name: string): Promise<BoardResult<CardAttachment>> {
    const change = (content: CardContent, next: (each: CardAttachment) => CardAttachment) => ({
      ...content,
      detail: {
        ...content.detail,
        attachments: content.detail.attachments.map((each) => (each.id === id ? next(each) : each)),
      },
    });
    return this.change<CardAttachment>(
      { path: `/card-attachments/${id}`, method: 'PATCH', body: { name } },
      (content) => change(content, (each) => ({ ...each, name })),
      (content, row) => change(content, () => row),
    );
  }

  deleteAttachment(id: number): Promise<BoardResult<null>> {
    return this.change<null>(
      { path: `/card-attachments/${id}`, method: 'DELETE' },
      this.detail(({ attachments }) => ({
        attachments: attachments.filter((each) => each.id !== id),
      })),
    );
  }

  // ---- Other cards

  async relate(
    otherId: number,
    kind: Exclude<RelationKind, 'blocked-by'>,
  ): Promise<BoardResult<null>> {
    const answer = await this.change<null>(
      { path: `/cards/${this.cardId}/relations/${otherId}`, method: 'PUT', body: { kind } },
      (content) => content,
    );
    // The answer is empty, and the other card's title is the server's to know.
    if (answer.ok) await this.load();
    return answer;
  }

  unrelate(otherId: number): Promise<BoardResult<null>> {
    return this.change<null>(
      { path: `/cards/${this.cardId}/relations/${otherId}`, method: 'DELETE' },
      this.detail(({ relations }) => ({
        relations: relations.filter((each) => each.cardId !== otherId),
      })),
    );
  }

  // ---- Comments

  addComment(text: string): Promise<BoardResult<CardComment>> {
    return this.change<CardComment>(
      { path: `/cards/${this.cardId}/comments`, method: 'POST', body: { text } },
      (content) => content,
      (content, made) => ({
        ...content,
        comments: [made, ...content.comments.filter((each) => each.id !== made.id)],
      }),
    );
  }

  editComment(id: number, text: string): Promise<BoardResult<CardComment>> {
    const change = (content: CardContent, next: (each: CardComment) => CardComment) => ({
      ...content,
      comments: content.comments.map((each) => (each.id === id ? next(each) : each)),
    });
    return this.change<CardComment>(
      { path: `/card-comments/${id}`, method: 'PATCH', body: { text } },
      (content) => change(content, (each) => ({ ...each, text, editedAt: this.now() })),
      (content, row) => change(content, () => row),
    );
  }

  deleteComment(id: number): Promise<BoardResult<null>> {
    return this.change<null>({ path: `/card-comments/${id}`, method: 'DELETE' }, (content) => ({
      ...content,
      comments: content.comments.filter((each) => each.id !== id),
    }));
  }

  react(id: number, name: string, on: boolean): Promise<BoardResult<null>> {
    const { me } = this.options;
    return this.change<null>(
      { path: `/card-comments/${id}/reactions/${name}`, method: on ? 'PUT' : 'DELETE' },
      (content) => ({
        ...content,
        comments: content.comments.map((each) =>
          each.id === id ? { ...each, reactions: reacted(each.reactions, name, me, on) } : each,
        ),
      }),
    );
  }
}

const withoutItem = (content: CardContent, id: number): CardContent =>
  lists(content, (all) =>
    all.map((each) =>
      each.items.some((row) => row.id === id)
        ? { ...each, items: each.items.filter((row) => row.id !== id) }
        : each,
    ),
  );

function reacted(
  all: CardComment['reactions'],
  name: string,
  me: number,
  on: boolean,
): CardComment['reactions'] {
  const others = (all.find((each) => each.name === name)?.userIds ?? []).filter((id) => id !== me);
  const userIds = on ? [...others, me] : others;
  if (all.some((each) => each.name === name))
    return all
      .map((each) => (each.name === name ? { name, userIds } : each))
      .filter((each) => each.userIds.length > 0);
  return on ? [...all, { name, userIds }] : all;
}

import { describe, expect, it, vi } from 'vitest';
import { CardStore } from './cardStore';
import type { CardAttachment, CardComment, CardDetail, CardRelation, ChecklistItem } from './model';
import { aCard, aProblem, FakeBoardApi, settled } from './testing';

const ME = 8;

const anItem = (id: number, over: Partial<ChecklistItem> = {}): ChecklistItem => ({
  id,
  checklistId: 1,
  text: `Item ${id}`,
  position: id * 100,
  completedAt: null,
  assigneeId: null,
  dueAt: null,
  ...over,
});

const aComment = (id: number, over: Partial<CardComment> = {}): CardComment => ({
  id,
  cardId: 1,
  authorId: ME,
  authorName: 'Mia',
  via: null,
  text: `Comment ${id}`,
  createdAt: '2026-12-10T10:00:00Z',
  editedAt: null,
  reactions: [],
  ...over,
});

const aDetail = (over: Partial<CardDetail> = {}): CardDetail => ({
  card: aCard(1),
  description: 'Old',
  createdBy: ME,
  createdByName: 'Mia',
  version: '3',
  checklists: [
    { id: 1, cardId: 1, name: 'Steps', position: 100, items: [anItem(1), anItem(2)] },
    { id: 2, cardId: 1, name: 'Later', position: 200, items: [] },
  ],
  attachments: [],
  relations: [],
  voterIds: [],
  watching: false,
  remindMinutes: null,
  repeat: null,
  ...over,
});

const anAttachment = (id: number, over: Partial<CardAttachment> = {}): CardAttachment => ({
  id,
  cardId: 1,
  name: `File ${id}`,
  url: null,
  size: 10,
  previewWidth: null,
  previewHeight: null,
  createdBy: ME,
  createdByName: 'Mia',
  createdAt: '2026-12-10T10:00:00Z',
  ...over,
});

const aRelation = (cardId: number): CardRelation => ({
  cardId,
  kind: 'relates',
  title: `Card ${cardId}`,
  number: cardId,
  boardId: 1,
  boardName: 'Launch',
  listName: 'List 1',
  completedAt: null,
  archivedAt: null,
});

const page = (items: CardComment[], totalItems = items.length, at = 1): unknown => ({
  items,
  page: at,
  pageSize: 30,
  totalItems,
  totalPages: Math.ceil(totalItems / 30),
});

async function opened(detail = aDetail(), comments = [aComment(1)], total = comments.length) {
  const api = new FakeBoardApi();
  const refused = vi.fn();
  const changed = vi.fn();
  const store = new CardStore(1, api, { me: ME, refused, changed });
  void store.load();
  await api.next.answer(detail);
  await api.next.answer(page(comments, total));
  const read = () => {
    const { content } = store.getState();
    if (!content) throw new Error('The card is not open.');
    return content;
  };
  return { api, store, refused, changed, read };
}

describe('opening a card', () => {
  it('reads it and its comments', async () => {
    const { store, read } = await opened();
    expect(store.getState().phase).toBe('ready');
    expect(read().comments.map((each) => each.id)).toEqual([1]);
    expect(read().moreComments).toBe(false);
  });

  it('says when the card is gone', async () => {
    const api = new FakeBoardApi();
    const store = new CardStore(1, api, { me: ME });
    void store.load();
    await api.next.refuse(aProblem(404));
    await api.next.refuse(aProblem(404));
    expect(store.getState().phase).toBe('gone');
  });

  it('adds older comments, without those it has', async () => {
    const { api, store, read } = await opened(aDetail(), [aComment(9), aComment(8)], 31);
    expect(read().moreComments).toBe(true);
    void store.loadMoreComments();
    expect(api.next.path).toBe('/cards/1/comments?page=2&pageSize=30');
    await api.next.answer(page([aComment(8), aComment(7)], 31, 2));
    expect(read().comments.map((each) => each.id)).toEqual([9, 8, 7]);
    expect(read().moreComments).toBe(false);
  });

  it('keeps what it has when an older answer comes late', async () => {
    const { api, store, read } = await opened(aDetail({ card: aCard(1, { revision: 9 }) }));
    void store.load();
    await api.next.answer(aDetail({ description: 'Older', card: aCard(1, { revision: 4 }) }));
    await api.next.answer(page([]));
    expect(read().detail.description).toBe('Old');
  });
});

describe('the texts', () => {
  it('are saved over the version they started from', async () => {
    const { api, store, read, changed } = await opened();
    void store.saveText('description', 'New', '3');
    expect(read().detail.description).toBe('New');
    await settled();
    expect(api.next).toMatchObject({
      method: 'PATCH',
      path: '/cards/1',
      ifMatch: '"3"',
      body: { description: 'New' },
    });
    await api.next.answer(aDetail({ description: 'New', version: '4' }));
    expect(read().detail.version).toBe('4');
    expect(changed).toHaveBeenCalledOnce();
  });

  it('send nothing as no description', async () => {
    const { api, store } = await opened();
    void store.saveText('description', '  \n', '3');
    await settled();
    expect(api.next.body).toEqual({ description: null });
  });

  it('show both when someone else was first, and save the one picked', async () => {
    const { api, store, read, refused } = await opened();
    void store.saveText('description', 'Mine', '3');
    await settled();
    await api.next.refuse(aProblem(412));
    await api.next.answer(aDetail({ description: 'Theirs', version: '5' }));
    await api.next.answer(page([]));
    expect(store.getState().conflict).toEqual({
      field: 'description',
      mine: 'Mine',
      theirs: 'Theirs',
    });
    expect(read().detail.description).toBe('Theirs');
    expect(refused).not.toHaveBeenCalled();

    void store.resolve('Mine');
    expect(store.getState().conflict).toBeNull();
    await settled();
    expect(api.next).toMatchObject({ ifMatch: '"5"', body: { description: 'Mine' } });
  });

  it('ask nothing when the other person wrote the same', async () => {
    const { api, store } = await opened();
    void store.saveText('description', 'Same', '3');
    await settled();
    await api.next.refuse(aProblem(412));
    await api.next.answer(aDetail({ description: 'Same', version: '5' }));
    await api.next.answer(page([]));
    expect(store.getState().conflict).toBeNull();
  });

  it('leave theirs when that is the choice', async () => {
    const { api, store } = await opened();
    void store.saveText('title', 'Mine', '3');
    await settled();
    await api.next.refuse(aProblem(412));
    await api.next.answer(
      aDetail({ card: aCard(1, { title: 'Theirs', revision: 2 }), version: '5' }),
    );
    await api.next.answer(page([]));
    const asked = api.asked.length;
    await store.resolve(null);
    expect(api.asked).toHaveLength(asked);
  });
});

describe('checklists', () => {
  const items = (content: ReturnType<Awaited<ReturnType<typeof opened>>['read']>, at = 0) =>
    content.detail.checklists[at]?.items ?? [];

  it('tick an item at once, and put it back when refused', async () => {
    const { api, store, read, refused } = await opened();
    void store.patchItem(1, { completed: true });
    expect(items(read())[0]?.completedAt).not.toBeNull();
    await settled();
    expect(api.next.body).toEqual({ completed: true });
    await api.next.refuse(aProblem(403));
    expect(items(read())[0]?.completedAt).toBeNull();
    expect(refused).toHaveBeenCalledOnce();
  });

  it('add an item at the end', async () => {
    const { api, store, read } = await opened();
    void store.addItem(1, 'Third');
    expect(items(read()).map((each) => each.text)).toEqual(['Item 1', 'Item 2', 'Third']);
    await settled();
    await api.next.answer(anItem(3, { text: 'Third' }));
    expect(items(read()).map((each) => each.id)).toEqual([1, 2, 3]);
  });

  it('move an item to another list', async () => {
    const { store, read } = await opened();
    void store.moveItem(1, 2, {});
    expect(items(read()).map((each) => each.id)).toEqual([2]);
    expect(items(read(), 1).map((each) => each.id)).toEqual([1]);
  });

  it('take the item the server sends back', async () => {
    const { api, store, read } = await opened();
    void store.patchItem(2, { text: 'Call the printer', assigneeId: 5 });
    expect(items(read())[1]).toMatchObject({ text: 'Call the printer', assigneeId: 5 });
    await settled();
    const row = anItem(2, { text: 'Call the printer', assigneeId: 5, dueAt: '2026-12-12' });
    await api.next.answer(row);
    expect(items(read())[1]).toEqual(row);
  });

  it('add a checklist the server has made, and rename one at once', async () => {
    const { api, store, read } = await opened();
    void store.addChecklist('QA', 2);
    await settled();
    expect(api.next).toMatchObject({
      method: 'POST',
      path: '/cards/1/checklists',
      body: { name: 'QA', copyOfId: 2 },
    });
    await api.next.answer({ id: 3, cardId: 1, name: 'QA', position: 300, items: [] });
    expect(read().detail.checklists.map((each) => each.name)).toEqual(['Steps', 'Later', 'QA']);

    void store.renameChecklist(1, 'Plan');
    expect(read().detail.checklists[0]?.name).toBe('Plan');
    await settled();
    expect(api.next).toMatchObject({
      method: 'PATCH',
      path: '/checklists/1',
      body: { name: 'Plan' },
    });
    await api.next.answer({ id: 1, cardId: 1, name: 'Plan', position: 100, items: [anItem(1)] });
    expect(read().detail.checklists.map((each) => each.name)).toEqual(['Plan', 'Later', 'QA']);
    expect(items(read()).map((each) => each.id)).toEqual([1]);
  });

  it('delete a checklist, or one item, at once', async () => {
    const { api, store, read } = await opened();
    void store.deleteItem(2);
    expect(items(read()).map((each) => each.id)).toEqual([1]);
    await settled();
    expect(api.next).toMatchObject({ method: 'DELETE', path: '/checklist-items/2' });
    await api.next.answer();
    void store.deleteChecklist(2);
    expect(read().detail.checklists.map((each) => each.id)).toEqual([1]);
    await settled();
    expect(api.next).toMatchObject({ method: 'DELETE', path: '/checklists/2' });
  });

  it('take an item off when it becomes a card', async () => {
    const { api, store, read } = await opened();
    void store.itemToCard(2);
    await settled();
    expect(api.next.path).toBe('/checklist-items/2/cards');
    await api.next.answer(aCard(44));
    expect(items(read()).map((each) => each.id)).toEqual([1]);
  });
});

describe('reminders, repeats and watching', () => {
  it('tell each listener of a change, until it stops listening', async () => {
    const { store } = await opened();
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    void store.watch(true);
    expect(listener).toHaveBeenCalled();
    listener.mockClear();
    stop();
    void store.watch(false);
    expect(listener).not.toHaveBeenCalled();
  });

  it('set a reminder at once, and take the card the server sends back', async () => {
    const { api, store, read, changed } = await opened();
    void store.setReminder(30);
    expect(read().detail.remindMinutes).toBe(30);
    await settled();
    expect(api.next).toMatchObject({
      method: 'PATCH',
      path: '/cards/1',
      body: { remindMinutes: 30 },
    });
    await api.next.answer(aDetail({ remindMinutes: 30, version: '4' }));
    expect(read().detail.version).toBe('4');
    expect(changed).toHaveBeenCalledOnce();
  });

  it('send a repeat with when in the day it falls, and none as nothing', async () => {
    const { api, store, read } = await opened();
    const weekly = { unit: 'week' as const, every: 1 };
    void store.setRepeat(weekly, 540);
    expect(read().detail.repeat).toEqual(weekly);
    await settled();
    expect(api.next.body).toEqual({ repeat: { unit: 'week', every: 1, offsetMinutes: 540 } });
    await api.next.answer(aDetail({ repeat: weekly, version: '4' }));
    void store.setRepeat(null, 0);
    expect(read().detail.repeat).toBeNull();
    await settled();
    expect(api.next.body).toEqual({ repeat: null });
  });

  it('watch the card at once', async () => {
    const { api, store, read } = await opened();
    void store.watch(true);
    expect(read().detail.watching).toBe(true);
    await settled();
    expect(api.next).toMatchObject({ method: 'PUT', path: '/cards/1/watches/current' });
  });
});

describe('votes and comments', () => {
  it('edit a comment at once, and take the one the server keeps', async () => {
    const { api, store, read } = await opened(aDetail(), [aComment(2), aComment(1)]);
    void store.editComment(1, 'Hello');
    expect(read().comments[1]).toMatchObject({ text: 'Hello', editedAt: expect.any(String) });
    expect(read().comments[0]?.text).toBe('Comment 2');
    await settled();
    expect(api.next).toMatchObject({
      method: 'PATCH',
      path: '/card-comments/1',
      body: { text: 'Hello' },
    });
    const row = aComment(1, { text: 'Hello', editedAt: '2026-12-10T11:00:00Z' });
    await api.next.answer(row);
    expect(read().comments).toEqual([aComment(2), row]);
  });

  it('count this person once', async () => {
    const { store, read } = await opened(aDetail({ voterIds: [5] }));
    void store.vote(true);
    void store.vote(true);
    expect(read().detail.voterIds).toEqual([5, ME]);
    void store.vote(false);
    expect(read().detail.voterIds).toEqual([5]);
  });

  it('put a new comment first and drop a deleted one', async () => {
    const { api, store, read } = await opened();
    void store.addComment('Hi');
    await settled();
    await api.next.answer(aComment(2, { text: 'Hi' }));
    expect(read().comments.map((each) => each.id)).toEqual([2, 1]);
    void store.deleteComment(1);
    expect(read().comments.map((each) => each.id)).toEqual([2]);
  });

  it('add and take back a reaction, and drop one nobody has', async () => {
    const { store, read } = await opened(aDetail(), [
      aComment(1, { reactions: [{ name: 'heart', userIds: [5] }] }),
    ]);
    void store.react(1, 'heart', true);
    void store.react(1, 'rocket', true);
    expect(read().comments[0]?.reactions).toEqual([
      { name: 'heart', userIds: [5, ME] },
      { name: 'rocket', userIds: [ME] },
    ]);
    void store.react(1, 'rocket', false);
    expect(read().comments[0]?.reactions).toEqual([{ name: 'heart', userIds: [5, ME] }]);
  });
});

describe('files and other cards', () => {
  it('put an uploaded file first', async () => {
    const { store, read, changed } = await opened();
    const made = {
      id: 3,
      cardId: 1,
      name: 'plan.pdf',
      url: null,
      size: 10,
      previewWidth: null,
      previewHeight: null,
      createdBy: ME,
      createdByName: 'Mia',
      createdAt: '2026-12-10T10:00:00Z',
    };
    store.uploaded(made);
    expect(read().detail.attachments).toEqual([made]);
    expect(changed).toHaveBeenCalledOnce();
  });

  it('add a link first, with no name when it has none', async () => {
    const old = anAttachment(3);
    const { api, store, read } = await opened(aDetail({ attachments: [old] }));
    void store.addLink('https://example.com/plan', '');
    await settled();
    expect(api.next).toMatchObject({
      method: 'POST',
      path: '/cards/1/links',
      body: { url: 'https://example.com/plan', name: undefined },
    });
    const link = anAttachment(4, { url: 'https://example.com/plan' });
    await api.next.answer(link);
    expect(read().detail.attachments).toEqual([link, old]);
  });

  it('rename a file at once, and take the name the server keeps', async () => {
    const { api, store, read } = await opened(
      aDetail({ attachments: [anAttachment(3), anAttachment(4)] }),
    );
    void store.renameAttachment(3, 'Plan');
    expect(read().detail.attachments.map((each) => each.name)).toEqual(['Plan', 'File 4']);
    await settled();
    expect(api.next).toMatchObject({
      method: 'PATCH',
      path: '/card-attachments/3',
      body: { name: 'Plan' },
    });
    await api.next.answer(anAttachment(3, { name: 'Plan.pdf' }));
    expect(read().detail.attachments.map((each) => each.name)).toEqual(['Plan.pdf', 'File 4']);
  });

  it('delete a file at once', async () => {
    const { api, store, read } = await opened(
      aDetail({ attachments: [anAttachment(3), anAttachment(4)] }),
    );
    void store.deleteAttachment(3);
    expect(read().detail.attachments.map((each) => each.id)).toEqual([4]);
    await settled();
    expect(api.next).toMatchObject({ method: 'DELETE', path: '/card-attachments/3' });
  });

  it('take another card off at once', async () => {
    const { api, store, read } = await opened(
      aDetail({ relations: [aRelation(9), aRelation(10)] }),
    );
    void store.unrelate(9);
    expect(read().detail.relations.map((each) => each.cardId)).toEqual([10]);
    await settled();
    expect(api.next).toMatchObject({ method: 'DELETE', path: '/cards/1/relations/9' });
  });

  it('read the card again after relating another, for its title', async () => {
    const { api, store } = await opened();
    void store.relate(9, 'blocks');
    await settled();
    expect(api.next).toMatchObject({ path: '/cards/1/relations/9', body: { kind: 'blocks' } });
    await api.next.answer();
    expect(api.next.path).toBe('/cards/1');
  });
});

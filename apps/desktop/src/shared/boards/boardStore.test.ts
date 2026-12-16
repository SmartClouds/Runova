import { describe, expect, it, vi } from 'vitest';
import { BoardStore, mergeChanges } from './boardStore';
import type {
  BoardChanges,
  BoardContent,
  BoardField,
  BoardLabel,
  BoardList,
  BoardPerson,
} from './model';
import { inOrder } from './order';
import { aBoard, aCard, aContent, aList, aProblem, FakeBoardApi, settled } from './testing';

const changes = (over: Partial<BoardChanges> = {}): BoardChanges => ({
  revision: 11,
  reload: false,
  board: aBoard({ revision: 11 }),
  people: [],
  lists: [],
  labels: [],
  fields: [],
  buttons: null,
  cards: [],
  deleted: [],
  ...over,
});

async function opened(content: BoardContent = aContent()) {
  const api = new FakeBoardApi();
  const refused = vi.fn();
  const store = new BoardStore(1, api, { refused, now: () => '2026-12-10T10:00:00Z' });
  void store.load();
  await api.next.answer(content);
  const titles = (listId: number): string[] =>
    inOrder(store.getState().content?.cards.filter((card) => card.listId === listId) ?? []).map(
      (card) => card.title,
    );
  return { api, store, refused, titles };
}

describe('opening a board', () => {
  it('is loading, then ready', async () => {
    const api = new FakeBoardApi();
    const store = new BoardStore(1, api);
    void store.load();
    expect(store.getState().phase).toBe('loading');
    expect(api.next.path).toBe('/boards/1');
    await api.next.answer(aContent());
    expect(store.getState().phase).toBe('ready');
    expect(store.getState().content?.cards).toHaveLength(3);
  });

  it('tells a board that is gone from one that did not load', async () => {
    for (const [status, phase] of [
      [404, 'gone'],
      [500, 'failed'],
      [0, 'failed'],
    ] as const) {
      const api = new FakeBoardApi();
      const store = new BoardStore(1, api);
      void store.load();
      await api.next.refuse(aProblem(status));
      expect(store.getState().phase).toBe(phase);
    }
  });

  it('keeps an open board open when reading it again fails', async () => {
    const { api, store } = await opened();
    void store.load();
    await api.next.refuse(aProblem(0));
    expect(store.getState().phase).toBe('ready');
    expect(store.getState().content).not.toBeNull();
  });
});

describe('a change', () => {
  it('shows at once, and the answer takes its place', async () => {
    const { api, store, titles } = await opened();
    void store.moveCard(1, 2, { afterId: 3 });
    expect(titles(2)).toEqual(['Card 3', 'Card 1']);
    expect(store.getState().saving).toBe(true);
    await settled();
    expect(api.next).toMatchObject({
      method: 'POST',
      path: '/cards/1/moves',
      body: { listId: 2, afterId: 3 },
    });
    await api.next.answer(aCard(1, { listId: 2, position: 999, revision: 11 }));
    expect(titles(2)).toEqual(['Card 3', 'Card 1']);
    expect(store.getState().saving).toBe(false);
    expect(store.getState().content?.cards.find((card) => card.id === 1)?.position).toBe(999);
  });

  it('is taken back when the server refuses, with the reason', async () => {
    const { api, store, titles, refused } = await opened();
    void store.moveCard(1, 2, {});
    await settled();
    await api.next.refuse(aProblem(403, 'You can only read this board.'));
    expect(titles(1)).toEqual(['Card 1', 'Card 2']);
    expect(titles(2)).toEqual(['Card 3']);
    expect(refused).toHaveBeenCalledWith(
      expect.objectContaining({ detail: 'You can only read this board.' }),
    );
  });

  it('takes back only itself, and leaves what came after it', async () => {
    const { api, store, titles } = await opened();
    void store.moveCard(1, 2, {});
    void store.patchCard(2, { title: 'Press kit' });
    await settled();
    await api.next.refuse(aProblem(409));
    expect(titles(1)).toEqual(['Card 1', 'Press kit']);
  });

  it('stays on top of what others do meanwhile', async () => {
    const { api, store, titles } = await opened();
    void store.moveCard(1, 2, { place: 'top' });
    await settled();
    const move = api.next;
    store.heard(11);
    const read = api.asked.at(-1);
    expect(read?.path).toBe('/boards/1/changes?since=10');
    await read?.answer(
      changes({ cards: [aCard(3, { listId: 2, title: 'Theirs', revision: 11 })] }),
    );
    expect(titles(2)).toEqual(['Card 1', 'Theirs']);
    await move.answer(aCard(1, { listId: 2, position: 1, revision: 12 }));
    expect(titles(2)).toEqual(['Card 1', 'Theirs']);
  });

  it('goes out after the one before it', async () => {
    const { api, store } = await opened();
    void store.star(true);
    void store.watch(true);
    await settled();
    expect(api.open).toBe(1);
    expect(api.next.path).toBe('/boards/1/stars/current');
    await api.next.answer();
    expect(api.next.path).toBe('/boards/1/watches/current');
  });

  it('is followed by a read, since a rule may have done more', async () => {
    const { api, store } = await opened();
    void store.completeCard(1, true);
    await settled();
    await api.next.answer({
      card: aCard(1, { completedAt: '2026-12-10T10:00:00Z', revision: 11 }),
    });
    await settled();
    expect(api.next.path).toBe('/boards/1/changes?since=10');
  });
});

describe('a new card', () => {
  it('can be moved before the server has answered', async () => {
    const { api, store, titles } = await opened();
    void store.addCard(1, { title: 'New' });
    const made = store.getState().content?.cards.find((card) => card.title === 'New');
    expect(made?.id).toBeLessThan(0);
    void store.moveCard(made?.id ?? 0, 2, { place: 'top' });
    expect(titles(2)).toEqual(['New', 'Card 3']);
    await settled();
    expect(api.next.path).toBe('/board-lists/1/cards');
    await api.next.answer(aCard(50, { title: 'New', position: 300, revision: 11 }));
    expect(titles(2)).toEqual(['New', 'Card 3']);
    expect(api.next.path).toBe('/cards/50/moves');
  });

  it('that the server refuses takes what was done to it along, with one message', async () => {
    const { api, store, titles, refused } = await opened();
    void store.addCard(1, { title: 'New' });
    void store.moveCard(-1, 2, {});
    await settled();
    await api.next.refuse(aProblem(409, 'The board is full.'));
    await settled();
    expect(titles(1)).toEqual(['Card 1', 'Card 2']);
    expect(titles(2)).toEqual(['Card 3']);
    expect(refused).toHaveBeenCalledTimes(1);
    expect(api.asked.some((each) => each.path.startsWith('/cards/-'))).toBe(false);
  });

  it('after another new card goes after the real one', async () => {
    const { api, store, titles } = await opened();
    void store.addCard(1, { title: 'A' });
    void store.addCard(1, { title: 'B' }, { afterId: -1 });
    expect(titles(1)).toEqual(['Card 1', 'Card 2', 'A', 'B']);
    await settled();
    await api.next.answer(aCard(50, { title: 'A', position: 300, revision: 11 }));
    expect(api.next.body).toEqual({ title: 'B', afterId: 50 });
  });
});

describe('what others did', () => {
  it('is read once for many calls, and once more after', async () => {
    const { api, store } = await opened();
    store.heard(11);
    store.heard(12);
    store.heard(13);
    expect(api.open).toBe(1);
    await api.next.answer(changes());
    expect(api.next.path).toBe('/boards/1/changes?since=11');
  });

  it('is not read when the board is already there', async () => {
    const { api, store } = await opened();
    store.heard(10);
    expect(api.open).toBe(0);
  });

  it('reads the whole board when too much changed', async () => {
    const { api, store } = await opened();
    store.heard(900);
    await api.next.answer(changes({ reload: true, revision: 900 }));
    expect(api.next.path).toBe('/boards/1');
  });

  it('closes a board this person may not see any more', async () => {
    const { api, store } = await opened();
    store.heard(11);
    await api.next.refuse(aProblem(404));
    expect(store.getState()).toMatchObject({ phase: 'gone', content: null });
  });
});

describe('merging changes', () => {
  it('takes new rows, drops deleted ones and keeps the rest as they were', () => {
    const before = aContent();
    const after = mergeChanges(
      before,
      changes({
        lists: [aList(3, { revision: 11 })],
        cards: [aCard(9, { listId: 3, revision: 11 })],
        deleted: [{ kind: 'card', id: 1 }],
      }),
    );
    expect(after.cards.map((card) => card.id)).toEqual([2, 3, 9]);
    expect(after.lists.map((list) => list.id)).toEqual([1, 2, 3]);
    expect(after.cards[0]).toBe(before.cards[1]);
  });

  it('drops archived cards, and a list that is archived or deleted with its cards', () => {
    const archived = mergeChanges(
      aContent(),
      changes({
        lists: [aList(2, { archivedAt: '2026-12-10T10:00:00Z', revision: 11 })],
        cards: [aCard(1, { archivedAt: '2026-12-10T10:00:00Z', revision: 11 })],
      }),
    );
    expect(archived.lists.map((list) => list.id)).toEqual([1]);
    expect(archived.cards.map((card) => card.id)).toEqual([2]);
    const deleted = mergeChanges(aContent(), changes({ deleted: [{ kind: 'list', id: 1 }] }));
    expect(deleted.cards.map((card) => card.id)).toEqual([3]);
  });

  it('never goes back to an older row', () => {
    const before = aContent({ cards: [aCard(1, { title: 'Newer', revision: 20 })] });
    const after = mergeChanges(before, changes({ cards: [aCard(1, { revision: 11 })] }));
    expect(after.cards[0]?.title).toBe('Newer');
  });

  it('keeps the same people when they did not change, so no card is drawn again', () => {
    const person = {
      userId: 5,
      displayName: 'Mia',
      teamRole: 'member',
      boardRole: null,
      access: 'write' as const,
    };
    const before = aContent({ people: [person] });
    expect(mergeChanges(before, changes({ people: [{ ...person }] })).people).toBe(before.people);
  });

  it('keeps the buttons unless rules changed', () => {
    const button = { id: 4, name: 'Ship', trigger: 'card-button' as const, color: null };
    const before = aContent({ buttons: [button] });
    expect(mergeChanges(before, changes()).buttons).toEqual([button]);
    expect(mergeChanges(before, changes({ buttons: [] })).buttons).toEqual([]);
  });
});

describe('the rest of a board', () => {
  it('moves, archives and renames lists', async () => {
    const { api, store } = await opened();
    const names = (): string[] =>
      inOrder(store.getState().content?.lists ?? []).map((list) => list.name);
    void store.moveList(2, { place: 'top' });
    expect(names()).toEqual(['List 2', 'List 1']);
    void store.patchList(1, { name: 'Doing' });
    expect(names()).toEqual(['List 2', 'Doing']);
    void store.patchList(2, { archived: true });
    expect(names()).toEqual(['Doing']);
    expect(store.getState().content?.cards.map((card) => card.id)).toEqual([1, 2]);
    await settled();
    expect(api.next.body).toEqual({ place: 'top' });
  });

  it('moves all cards of a list below those of the other, in their order', async () => {
    const { store, titles } = await opened();
    void store.moveAllCards(1, 2);
    expect(titles(2)).toEqual(['Card 3', 'Card 1', 'Card 2']);
    expect(titles(1)).toEqual([]);
  });

  it('keeps the revision it has read when the board itself is patched', async () => {
    const { api, store } = await opened();
    void store.patchBoard({ name: 'Autumn launch' });
    expect(store.getState().content?.board.name).toBe('Autumn launch');
    await settled();
    await api.next.answer(aBoard({ name: 'Autumn launch', revision: 15 }));
    expect(api.next.path).toBe('/boards/1/changes?since=10');
  });

  it('sends a title with a version that fits any, and a done card as completed', async () => {
    const { api, store } = await opened();
    void store.patchCard(1, { title: 'Press kit' });
    await settled();
    expect(api.next).toMatchObject({ ifMatch: '*', body: { title: 'Press kit' } });
    await api.next.answer({ card: aCard(1, { title: 'Press kit', revision: 11 }) });
    void store.completeCard(1, true);
    expect(store.getState().content?.cards[0]?.completedAt).toBe('2026-12-10T10:00:00Z');
    await settled();
    expect(api.asked.at(-1)).toMatchObject({ ifMatch: undefined, body: { completed: true } });
  });

  it('toggles labels, people and field values on a card', async () => {
    const { store } = await opened();
    void store.setLabel(1, 5, true);
    void store.setLabel(1, 5, true);
    void store.setCardMember(1, 8, true);
    void store.setFieldValue(1, 3, 'High');
    void store.setFieldValue(1, 3, 'Low');
    const card = (): unknown => store.getState().content?.cards[0];
    expect(card()).toMatchObject({
      labelIds: [5],
      memberIds: [8],
      fields: [{ fieldId: 3, value: 'Low' }],
    });
    void store.setLabel(1, 5, false);
    void store.setFieldValue(1, 3, null);
    expect(card()).toMatchObject({ labelIds: [], fields: [] });
  });

  it('takes a deleted label off every card', async () => {
    const { store } = await opened(aContent({ cards: [aCard(1, { labelIds: [5, 6] })] }));
    void store.deleteLabel(5);
    expect(store.getState().content?.cards[0]?.labelIds).toEqual([6]);
  });
});

/**
 * Answers the one change on its way, and lets the read that follows it fail on the connection, so
 * the content stays what the change made it.
 */
async function answered(api: FakeBoardApi, value?: unknown) {
  await settled();
  const change = api.next;
  await change.answer(value);
  if (api.open > 0) await api.next.refuse(aProblem(0));
  return change;
}

const mia: BoardPerson = {
  userId: 5,
  displayName: 'Mia',
  teamRole: 'member',
  boardRole: 'member',
  access: 'write',
};

const aLabel = (id: number, over: Partial<BoardLabel> = {}): BoardLabel => ({
  id,
  boardId: 1,
  name: `Label ${id}`,
  color: 'green',
  position: id * 100,
  revision: 1,
  ...over,
});

const aField = (id: number, over: Partial<BoardField> = {}): BoardField => ({
  id,
  boardId: 1,
  name: `Field ${id}`,
  type: 'text',
  options: [],
  onCard: false,
  position: id * 100,
  revision: 1,
  ...over,
});

describe('listening', () => {
  it('tells each listener of a change, until it stops listening', async () => {
    const { store } = await opened();
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    void store.star(true);
    expect(listener).toHaveBeenCalled();
    listener.mockClear();
    stop();
    void store.star(false);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('the people of a board', () => {
  it('get a role at once, and the server says what it gives them', async () => {
    const { api, store } = await opened(aContent({ people: [mia] }));
    void store.setMember(5, 'admin');
    expect(store.getState().content?.people[0]?.boardRole).toBe('admin');
    const sent = await answered(api, { ...mia, boardRole: 'admin', access: 'manage' });
    expect(sent).toMatchObject({
      method: 'PUT',
      path: '/boards/1/members/5',
      body: { role: 'admin' },
    });
    expect(store.getState().content?.people).toEqual([
      { ...mia, boardRole: 'admin', access: 'manage' },
    ]);
  });

  it('take in someone who was not there yet', async () => {
    const { api, store } = await opened(aContent({ people: [mia] }));
    const lee = { ...mia, userId: 6, displayName: 'Lee', boardRole: 'viewer' as const };
    void store.setMember(6, 'viewer');
    await answered(api, lee);
    expect(store.getState().content?.people).toEqual([mia, lee]);
  });

  it('keep someone on a team board without a role, and drop them from a private one', async () => {
    const team = await opened(aContent({ people: [mia] }));
    void team.store.removeMember(5);
    expect(team.store.getState().content?.people).toEqual([{ ...mia, boardRole: null }]);
    expect(await answered(team.api)).toMatchObject({
      method: 'DELETE',
      path: '/boards/1/members/5',
    });

    const own = await opened(aContent({ board: aBoard({ visibility: 'private' }), people: [mia] }));
    void own.store.removeMember(5);
    expect(own.store.getState().content?.people).toEqual([]);
  });
});

describe('the rest of the lists', () => {
  it('adds a list at the end, under the id the server gives it', async () => {
    const { api, store } = await opened();
    void store.addList('Done');
    const lists = (): BoardList[] => inOrder(store.getState().content?.lists ?? []);
    expect(lists().map((list) => list.name)).toEqual(['List 1', 'List 2', 'Done']);
    expect(lists().at(-1)?.id).toBeLessThan(0);
    const sent = await answered(api, aList(3, { name: 'Done', revision: 11 }));
    expect(sent).toMatchObject({ method: 'POST', path: '/boards/1/lists', body: { name: 'Done' } });
    expect(lists().map((list) => list.id)).toEqual([1, 2, 3]);
  });

  it('takes a list moved to another board off this one, with its cards', async () => {
    const { api, store, titles } = await opened();
    void store.moveListToBoard(2, 9);
    expect(store.getState().content?.lists.map((list) => list.id)).toEqual([1]);
    expect(titles(2)).toEqual([]);
    const sent = await answered(api, aList(2, { boardId: 9, revision: 11 }));
    expect(sent).toMatchObject({ path: '/board-lists/2/moves', body: { boardId: 9 } });
    expect(store.getState().content?.lists.map((list) => list.id)).toEqual([1]);
  });

  it('shows a copy of a list once the server has made it', async () => {
    const { api, store } = await opened();
    void store.copyList(1, 'Copy');
    expect(store.getState().content?.lists).toHaveLength(2);
    const sent = await answered(api, aList(4, { name: 'Copy', position: 400, revision: 11 }));
    expect(sent).toMatchObject({ path: '/board-lists/1/copies', body: { name: 'Copy' } });
    expect(store.getState().content?.lists.map((list) => list.name)).toContain('Copy');
  });

  it('leaves sorting a list to the server, which sends the new order with its changes', async () => {
    const { api, store, titles } = await opened();
    void store.sortList(1, 'newest');
    expect(titles(1)).toEqual(['Card 1', 'Card 2']);
    expect(await answered(api)).toMatchObject({
      path: '/board-lists/1/sorts',
      body: { by: 'newest' },
    });
  });

  it('archives every card of a list at once', async () => {
    const { api, store, titles } = await opened();
    void store.archiveAllCards(1);
    expect(titles(1)).toEqual([]);
    expect(titles(2)).toEqual(['Card 3']);
    expect(await answered(api)).toMatchObject({
      method: 'POST',
      path: '/board-lists/1/card-archives',
      body: undefined,
    });
  });
});

describe('labels and fields', () => {
  it('adds a label the server has made, and renames one at once', async () => {
    const { api, store } = await opened(aContent({ labels: [aLabel(5)] }));
    void store.addLabel('Urgent', 'red');
    const added = await answered(api, aLabel(6, { name: 'Urgent', color: 'red', revision: 11 }));
    expect(added).toMatchObject({
      path: '/boards/1/labels',
      body: { name: 'Urgent', color: 'red' },
    });
    expect(store.getState().content?.labels.map((label) => label.name)).toEqual([
      'Label 5',
      'Urgent',
    ]);

    void store.patchLabel(5, { name: 'Later' });
    expect(store.getState().content?.labels[0]?.name).toBe('Later');
    const patched = await answered(api, aLabel(5, { name: 'Later', color: 'blue', revision: 12 }));
    expect(patched).toMatchObject({
      method: 'PATCH',
      path: '/board-labels/5',
      body: { name: 'Later' },
    });
    expect(store.getState().content?.labels[0]?.color).toBe('blue');
  });

  it('adds a field the server has made', async () => {
    const { api, store } = await opened();
    const field = { name: 'Size', type: 'select' as const, options: [{ name: 'S' }] };
    void store.addField(field);
    const sent = await answered(api, aField(3, { name: 'Size', type: 'select', revision: 11 }));
    expect(sent).toMatchObject({ method: 'POST', path: '/boards/1/fields', body: field });
    expect(store.getState().content?.fields.map((each) => each.name)).toEqual(['Size']);
  });

  it('renames a field at once, and leaves its options to the answer', async () => {
    const old = [{ id: 'a', name: 'S', color: null }];
    const { api, store } = await opened(aContent({ fields: [aField(3, { options: old })] }));
    const patch = { name: 'Size', options: [{ name: 'M' }] };
    void store.patchField(3, patch);
    expect(store.getState().content?.fields[0]).toMatchObject({ name: 'Size', options: old });
    const now = [{ id: 'b', name: 'M', color: null }];
    const sent = await answered(api, aField(3, { name: 'Size', options: now, revision: 11 }));
    expect(sent).toMatchObject({ method: 'PATCH', path: '/board-fields/3', body: patch });
    expect(store.getState().content?.fields[0]?.options).toEqual(now);
  });

  it('takes a deleted field and its values off every card', async () => {
    const { api, store } = await opened(
      aContent({
        fields: [aField(3), aField(4)],
        cards: [
          aCard(1, {
            fields: [
              { fieldId: 3, value: 'High' },
              { fieldId: 4, value: 'Blue' },
            ],
          }),
        ],
      }),
    );
    void store.deleteField(3);
    expect(store.getState().content?.fields.map((each) => each.id)).toEqual([4]);
    expect(store.getState().content?.cards[0]?.fields).toEqual([{ fieldId: 4, value: 'Blue' }]);
    expect(await answered(api)).toMatchObject({ method: 'DELETE', path: '/board-fields/3' });
  });
});

describe('the rest of the cards', () => {
  it('takes a card moved to another board off this one', async () => {
    const { api, store, titles } = await opened();
    void store.moveCardToBoard(1, 40);
    expect(titles(1)).toEqual(['Card 2']);
    const sent = await answered(api, aCard(1, { boardId: 2, listId: 40, revision: 11 }));
    expect(sent).toMatchObject({ path: '/cards/1/moves', body: { listId: 40 } });
    expect(titles(1)).toEqual(['Card 2']);
  });

  it('shows a copy of a card once the server has made it', async () => {
    const { api, store, titles } = await opened();
    void store.copyCard(1, 2, 'Copy');
    expect(titles(2)).toEqual(['Card 3']);
    const sent = await answered(api, aCard(9, { listId: 2, title: 'Copy', revision: 11 }));
    expect(sent).toMatchObject({ path: '/cards/1/copies', body: { listId: 2, title: 'Copy' } });
    expect(titles(2)).toEqual(['Card 3', 'Copy']);
  });

  it('deletes a card at once', async () => {
    const { api, store, titles } = await opened();
    void store.deleteCard(2);
    expect(titles(1)).toEqual(['Card 1']);
    expect(await answered(api)).toMatchObject({ method: 'DELETE', path: '/cards/2' });
  });

  it('sends people and field values to the card they are on', async () => {
    const { api, store } = await opened();
    void store.setCardMember(1, 8, true);
    expect(await answered(api)).toMatchObject({ method: 'PUT', path: '/cards/1/members/8' });
    void store.setFieldValue(1, 3, 'High');
    expect(await answered(api)).toMatchObject({
      method: 'PUT',
      path: '/cards/1/fields/3',
      body: { value: 'High' },
    });
  });

  it('presses a button for a card or for the whole board, and changes nothing itself', async () => {
    const { api, store } = await opened();
    const before = store.getState().content;
    void store.press(4, 1);
    expect(await answered(api, { problem: null, cards: 1 })).toMatchObject({
      method: 'POST',
      path: '/board-rules/4/runs',
      body: { cardId: 1 },
    });
    void store.press(4);
    expect((await answered(api, { problem: null, cards: 3 })).body).toEqual({
      cardId: undefined,
    });
    expect(store.getState().content).toEqual(before);
  });
});

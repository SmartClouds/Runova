// @vitest-environment jsdom
import '../setup/dom';
import type { BoardChanges, BoardPerson, CardDetail } from '@boards-shared/model';
import { aBoard, aCard, aContent, aList } from '@boards-shared/testing';
import BoardPage, { CONNECTING_GRACE_MS } from '@boards-shared/ui/BoardPage';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HubHandlers } from '../../src/components/account/hub';
import { fakeFetch, json, problem } from '../helpers/fakeAdminFetch';

/** One board, open (E141): its columns, the keyboard, filters, live changes, and a card over it. */

const hub = vi.hoisted(() => ({ handlers: null as HubHandlers | null, answers: true }));
vi.mock('../../src/components/account/hub', () => ({
  connectHub: (handlers: HubHandlers) => {
    hub.handlers = handlers;
    if (hub.answers) {
      handlers.state('live');
      handlers.connected(false);
    } else handlers.state('connecting');
    return () => undefined;
  },
}));

const person = (userId: number, displayName: string): BoardPerson => ({
  userId,
  displayName,
  teamRole: 'member',
  boardRole: null,
  access: 'write',
});

const CONTENT = aContent({
  board: aBoard({ name: 'Launch plan' }),
  lists: [aList(1, { name: 'To do' }), aList(2, { name: 'Doing', wipLimit: 1 })],
  labels: [
    { id: 5, name: 'Bug', color: 'red', position: 100, boardId: 1, revision: 1 },
    { id: 6, name: 'Idea', color: 'blue', position: 200, boardId: 1, revision: 1 },
  ],
  people: [person(3, 'Sam Reed'), person(4, 'Kai Oz')],
  cards: [
    aCard(1, { title: 'Write the brief', labelIds: [5], memberIds: [4] }),
    aCard(2, { title: 'Book the venue', dueAt: '2020-01-02T12:00:00Z' }),
    aCard(3, { title: 'Draw the logo', listId: 2, checklistItems: 4, checklistDone: 1 }),
    aCard(4, { title: 'Pick a date', listId: 2, completedAt: '2026-12-01T00:00:00Z' }),
  ],
});

const detail = (over: Partial<CardDetail> = {}): CardDetail => ({
  card: CONTENT.cards[0],
  version: 'v1',
  description: 'The **why** of it.',
  remindMinutes: null,
  repeat: null,
  checklists: [
    {
      id: 30,
      cardId: 1,
      name: 'Steps',
      position: 100,
      items: [
        {
          id: 31,
          checklistId: 30,
          text: 'Ask the client',
          assigneeId: null,
          dueAt: null,
          completedAt: null,
          position: 100,
        },
      ],
    },
  ],
  attachments: [],
  relations: [],
  voterIds: [],
  watching: false,
  createdBy: 3,
  createdByName: 'Sam Reed',
  ...over,
});

const NOTHING_NEW: BoardChanges = {
  revision: 10,
  reload: false,
  board: CONTENT.board,
  people: CONTENT.people,
  lists: [],
  labels: [],
  fields: [],
  buttons: null,
  cards: [],
  deleted: [],
};

const NO_COMMENTS = json({ items: [], page: 1, pageSize: 30, totalItems: 0, totalPages: 0 });

function routes(over: Parameters<typeof fakeFetch>[0] = {}) {
  return fakeFetch({
    'GET /api/v1/boards/1': json(CONTENT),
    'GET /api/v1/boards/1/changes*': json({
      ...NOTHING_NEW,
    }),
    'POST /api/v1/boards/1/visits': new Response(null, { status: 204 }),
    'GET /api/v1/cards/1': json(detail()),
    'GET /api/v1/cards/1/comments*': NO_COMMENTS,
    ...over,
  });
}

const open = () => render(<BoardPage boardId={1} meId={3} />);
const column = (name: string) => screen.findByRole('region', { name });
const titles = (within_: HTMLElement) =>
  within(within_)
    .getAllByRole('link')
    .map((link) => link.textContent);

beforeEach(() => {
  hub.answers = true;
  document.cookie = 'XSRF-TOKEN=xsrf; path=/';
  window.history.replaceState(null, '', '/account/boards/1');
  localStorage.clear();
  window.HTMLElement.prototype.scrollIntoView = () => undefined;
});

describe('an open board', () => {
  it('shows its lists with their cards', async () => {
    const api = routes();
    open();
    expect(await screen.findByRole('heading', { level: 1, name: 'Launch plan' })).toBeVisible();
    expect(titles(await column('To do'))).toEqual(['Write the brief', 'Book the venue']);
    const doing = await column('Doing');
    expect(within(doing).getByText('1 of 4 items done')).toBeInTheDocument();
    // The visit is what "Recent" on the home page is made of.
    await waitFor(() => expect(api.calls('POST /api/v1/boards/1/visits')).toHaveLength(1));
  });

  it('adds a card and is ready for the next one', async () => {
    const api = routes({
      'POST /api/v1/board-lists/1/cards': json(
        aCard(50, { title: 'Order chairs', position: 900 }),
        {
          status: 201,
        },
      ),
    });
    open();
    const todo = await column('To do');
    await userEvent.click(within(todo).getByRole('button', { name: /^Add a card/ }));
    const field = within(todo).getByLabelText('New card in To do');
    await userEvent.type(field, 'Order chairs{Enter}');
    expect(await within(todo).findByRole('link', { name: 'Order chairs' })).toBeVisible();
    expect(field).toHaveValue('');
    expect(field).toHaveFocus();
    expect(api.calls('POST /api/v1/board-lists/1/cards')[0].json()).toMatchObject({
      title: 'Order chairs',
    });
  });

  it('moves a card with the keyboard, at once, and says where it went', async () => {
    const api = routes({
      'POST /api/v1/cards/2/moves': json(aCard(2, { title: 'Book the venue', position: 50 })),
    });
    open();
    const todo = await column('To do');
    const card = within(todo).getByRole('link', { name: 'Book the venue' });
    act(() => card.focus());
    fireEvent.keyDown(card, { key: 'ArrowUp', altKey: true });
    expect(titles(todo)).toEqual(['Book the venue', 'Write the brief']);
    expect(screen.getByText('Moved to To do, 1 of 2.')).toBeInTheDocument();
    await waitFor(() =>
      expect(api.calls('POST /api/v1/cards/2/moves')[0]?.json()).toMatchObject({ place: 'top' }),
    );
  });

  it('puts a card back when the server refuses the move', async () => {
    routes({
      'POST /api/v1/cards/2/moves': problem(409, 'conflict', { detail: 'The list is full.' }),
    });
    open();
    const todo = await column('To do');
    const card = within(todo).getByRole('link', { name: 'Book the venue' });
    fireEvent.keyDown(card, { key: 'ArrowUp', altKey: true });
    expect(await screen.findByText('The list is full.')).toBeVisible();
    expect(titles(todo)).toEqual(['Write the brief', 'Book the venue']);
  });

  it('marks a card as done from its front', async () => {
    const api = routes({
      'PATCH /api/v1/cards/1': json(
        detail({ card: { ...CONTENT.cards[0], completedAt: '2026-12-13T00:00:00Z' } }),
      ),
    });
    open();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Mark Write the brief as done' }),
    );
    expect(
      await screen.findByRole('button', { name: 'Write the brief is done. Reopen it' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(api.calls('PATCH /api/v1/cards/1')).toHaveLength(1);
  });

  it('hears about a change another person made', async () => {
    const api = routes({
      'GET /api/v1/boards/1/changes*': json({
        ...NOTHING_NEW,
        revision: 11,
        board: { ...CONTENT.board, revision: 11 },
        cards: [aCard(60, { title: 'From Kai', position: 5_000, revision: 11 })],
      }),
    });
    open();
    const todo = await column('To do');
    act(() => hub.handlers?.on.BoardChanged({ teamId: 7, boardId: 2, revision: 99, home: false }));
    expect(api.seen.some((each) => each.path.includes('/changes'))).toBe(false);
    act(() => hub.handlers?.on.BoardChanged({ teamId: 7, boardId: 1, revision: 11, home: false }));
    expect(await within(todo).findByRole('link', { name: 'From Kai' })).toBeVisible();
  });

  it('reads the board again from a button, and with R', async () => {
    const api = routes();
    open();
    await column('To do');
    const changes = () => api.seen.filter((each) => each.path.includes('/changes')).length;
    expect(changes()).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Refresh the board' }));
    await waitFor(() => expect(changes()).toBe(1));
    await userEvent.keyboard('r');
    await waitFor(() => expect(changes()).toBe(2));
  });

  it('does not say it is connecting for ever when the connection does not come', async () => {
    hub.answers = false;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      routes();
      open();
      await column('To do');
      expect(screen.getByText('Connecting')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(CONNECTING_GRACE_MS));
      expect(screen.queryByText('Connecting')).not.toBeInTheDocument();
      expect(screen.getByText('Not live')).toBeInTheDocument();
      // Trying again does not bring "Connecting" back; only being live does.
      act(() => hub.handlers?.state('away'));
      act(() => hub.handlers?.state('connecting'));
      expect(screen.getByText('Not live')).toBeInTheDocument();
      act(() => hub.handlers?.state('live'));
      expect(screen.queryByText('Not live')).not.toBeInTheDocument();
      expect(screen.queryByText('Connecting')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('filters by words and keeps the filter in the address', async () => {
    routes();
    open();
    await column('To do');
    fireEvent.keyDown(document.body, { key: '/' });
    const field = screen.getByRole('searchbox');
    expect(field).toHaveFocus();
    await userEvent.type(field, 'venue');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Write the brief' })).toBeNull());
    expect(screen.getByRole('link', { name: 'Book the venue' })).toBeVisible();
    expect(window.location.search).toContain('venue');
    await userEvent.click(screen.getByRole('button', { name: 'Clear the filter' }));
    expect(await screen.findByRole('link', { name: 'Write the brief' })).toBeVisible();
    expect(window.location.search).toBe('');
  });

  it('is read only for a Viewer', async () => {
    routes({
      'GET /api/v1/boards/1': json({ ...CONTENT, board: aBoard({ access: 'read' }) }),
    });
    open();
    await column('To do');
    expect(screen.getByText('Read only')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Add a/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /as done/ })).toBeNull();
  });

  it('says there is no board instead of which one it is', async () => {
    routes({ 'GET /api/v1/boards/1': problem(404, 'not-found') });
    open();
    expect(await screen.findByText('There is no board here for you')).toBeVisible();
  });

  it('moves a list to another board one can change', async () => {
    const api = routes({
      'GET /api/v1/boards': json({
        items: [
          CONTENT.board,
          aBoard({ id: 2, name: 'Next year' }),
          aBoard({ id: 3, name: 'Only to read', access: 'read' }),
        ],
      }),
      'POST /api/v1/board-lists/1/moves': json({ ...CONTENT.lists[0], boardId: 2 }),
    });
    open();
    const todo = await column('To do');
    await userEvent.click(within(todo).getByRole('button', { name: 'Actions for the list To do' }));
    const item = await screen.findByRole('menuitem', { name: 'Move to another board' });
    await waitFor(() => expect(item).not.toHaveAttribute('aria-disabled', 'true'));
    act(() => item.focus());
    await userEvent.keyboard('{ArrowRight}');
    expect(await screen.findByRole('menuitem', { name: 'Next year' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Only to read' })).toBeNull();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Next year' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'To do' })).toBeNull());
    expect(api.calls('POST /api/v1/board-lists/1/moves')[0].json()).toEqual({ boardId: 2 });
  });

  it('folds a list away and remembers it', async () => {
    routes();
    const first = open();
    const todo = await column('To do');
    await userEvent.click(within(todo).getByRole('button', { name: 'Actions for the list To do' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Fold/ }));
    expect(screen.queryByRole('link', { name: 'Write the brief' })).toBeNull();
    first.unmount();
    open();
    expect(await screen.findByRole('button', { name: 'Unfold the list To do' })).toBeVisible();
  });
});

describe('an open card', () => {
  const openCard = async () => {
    open();
    await userEvent.click(await screen.findByRole('link', { name: 'Write the brief' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('why');
    return dialog;
  };

  it('opens over the board, has its address, and closes with Escape', async () => {
    routes();
    const dialog = await openCard();
    expect(window.location.search).toBe('?card=1');
    expect(within(dialog).getByText('why').tagName).toBe('STRONG');
    expect(within(dialog).getByText('Ask the client')).toBeVisible();
    expect(within(dialog).getAllByText('Kai Oz').length).toBeGreaterThan(0);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.search).toBe('');
  });

  it('opens straight from a link', async () => {
    routes();
    window.history.replaceState(null, '', '/account/boards/1?card=1');
    open();
    expect(
      await within(await screen.findByRole('dialog')).findByText('Ask the client'),
    ).toBeVisible();
  });

  it('says when the card is gone', async () => {
    routes({ 'GET /api/v1/cards/1': problem(404, 'not-found') });
    window.history.replaceState(null, '', '/account/boards/1?card=1');
    open();
    expect(await screen.findByText('This card is gone')).toBeVisible();
  });

  it('renames the card with the version it read', async () => {
    const api = routes({
      'PATCH /api/v1/cards/1': json(
        detail({ version: 'v2', card: { ...CONTENT.cards[0], title: 'Write the pitch' } }),
        {
          headers: { etag: '"v2"' },
        },
      ),
    });
    const dialog = await openCard();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Change the title Write the brief' }),
    );
    const title = within(dialog).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await userEvent.type(title, 'Write the pitch{Enter}');
    await waitFor(() => expect(api.calls('PATCH /api/v1/cards/1')).toHaveLength(1));
    const [request] = api.calls('PATCH /api/v1/cards/1');
    expect(request.json()).toEqual({ title: 'Write the pitch' });
    expect(request.headers.get('If-Match')).toContain('v1');
  });

  it('lets a person choose when someone else changed the description first', async () => {
    routes({
      'GET /api/v1/cards/1': [
        json(detail()),
        json(detail({ version: 'v2', description: 'What Kai wrote.' })),
      ],
      'PATCH /api/v1/cards/1': problem(412, 'conflict'),
    });
    const dialog = await openCard();
    await userEvent.click(within(dialog).getByRole('button', { name: /^(Edit|Change)$/ }));
    const field = within(dialog).getByRole('textbox', { name: 'Description' });
    await userEvent.clear(field);
    await userEvent.type(field, 'What I wrote.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('What Kai wrote.');
    expect(alert).toHaveTextContent('What I wrote.');
  });

  it('ticks an item and adds another', async () => {
    const item = detail().checklists[0].items[0];
    const api = routes({
      'PATCH /api/v1/checklist-items/31': json({ ...item, completedAt: '2026-12-13T00:00:00Z' }),
      'POST /api/v1/checklists/30/items': json(
        { ...item, id: 32, text: 'Send it', position: 200 },
        { status: 201 },
      ),
    });
    const dialog = await openCard();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Ask the client' }));
    await waitFor(() =>
      expect(within(dialog).getByRole('checkbox', { name: 'Ask the client' })).toBeChecked(),
    );
    await userEvent.type(within(dialog).getByLabelText('New item in Steps'), 'Send it{Enter}');
    expect(await within(dialog).findByText('Send it')).toBeVisible();
    expect(api.calls('PATCH /api/v1/checklist-items/31')).toHaveLength(1);
  });

  it('joins the card and gives it a label', async () => {
    const api = routes({
      'PUT /api/v1/cards/1/members/3': json({ ...CONTENT.cards[0], memberIds: [4, 3] }),
      'PUT /api/v1/cards/1/labels/6': json({ ...CONTENT.cards[0], labelIds: [5, 6] }),
    });
    const dialog = await openCard();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Join' }));
    expect(await within(dialog).findByRole('button', { name: 'You are on it' })).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Labels' }));
    const labels = await screen.findByRole('dialog', { name: 'Labels' });
    await userEvent.click(within(labels).getByRole('checkbox', { name: 'Idea' }));
    await waitFor(() => expect(api.calls('PUT /api/v1/cards/1/labels/6')).toHaveLength(1));
  });

  it('shows only what a Viewer can use', async () => {
    routes({
      'GET /api/v1/boards/1': json({ ...CONTENT, board: aBoard({ access: 'read' }) }),
    });
    const dialog = await openCard();
    expect(within(dialog).queryByRole('complementary', { name: 'Add to the card' })).toBeNull();
    expect(within(dialog).getByRole('checkbox', { name: 'Ask the client' })).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: 'Save' })).toBeNull();
  });
});

describe('the board menu', () => {
  const openMenu = async () => {
    open();
    await userEvent.click(await screen.findByRole('button', { name: /menu/i }));
    return screen.findByRole('dialog', { name: 'Board menu' });
  };

  it('closes a board only after a question', async () => {
    const api = routes({
      'PATCH /api/v1/boards/1': json({ ...CONTENT.board, closedAt: '2026-12-13T00:00:00Z' }),
    });
    const menu = await openMenu();
    await userEvent.click(within(menu).getByRole('button', { name: 'Close the board' }));
    expect(api.calls('PATCH /api/v1/boards/1')).toHaveLength(0);
    await userEvent.click(await screen.findByRole('button', { name: 'Close it' }));
    await waitFor(() =>
      expect(api.calls('PATCH /api/v1/boards/1')[0]?.json()).toEqual({ closed: true }),
    );
  });

  it('changes what a person may do', async () => {
    const api = routes({
      'PUT /api/v1/boards/1/members/4': json({ ...person(4, 'Kai Oz'), boardRole: 'viewer' }),
    });
    const menu = await openMenu();
    await userEvent.click(within(menu).getByRole('button', { name: 'People' }));
    const role = await screen.findByLabelText('Role of Kai Oz');
    await userEvent.selectOptions(role, 'viewer');
    await waitFor(() =>
      expect(api.calls('PUT /api/v1/boards/1/members/4')[0]?.json()).toEqual({ role: 'viewer' }),
    );
  });

  it('adds a field with its choices', async () => {
    const api = routes({
      'POST /api/v1/boards/1/fields': json(
        { id: 9, name: 'Priority', type: 'select', position: 100, onCard: true, options: [] },
        { status: 201 },
      ),
    });
    const menu = await openMenu();
    await userEvent.click(within(menu).getByRole('button', { name: 'Fields' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Add a field' }));
    await userEvent.type(screen.getByLabelText('Name'), 'Priority');
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'select');
    await userEvent.type(screen.getByLabelText('Choice 1'), 'High');
    await userEvent.click(screen.getByRole('button', { name: 'Add the field' }));
    await waitFor(() =>
      expect(api.calls('POST /api/v1/boards/1/fields')[0]?.json()).toEqual({
        name: 'Priority',
        type: 'select',
        onCard: true,
        options: [{ name: 'High', color: null }],
      }),
    );
  });

  it('brings an archived card back', async () => {
    const away = aCard(70, { title: 'Old idea', archivedAt: '2026-12-01T00:00:00Z' });
    const api = routes({
      'GET /api/v1/boards/1/archived-cards*': json({
        items: [away],
        page: 1,
        pageSize: 25,
        totalItems: 1,
        totalPages: 1,
      }),
      'PATCH /api/v1/cards/70': json(detail({ card: { ...away, archivedAt: null } })),
    });
    const menu = await openMenu();
    await userEvent.click(within(menu).getByRole('button', { name: 'Archive' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Bring back Old idea' }));
    expect(await screen.findByRole('link', { name: 'Old idea', hidden: true })).toBeInTheDocument();
    expect(api.calls('PATCH /api/v1/cards/70')[0].json()).toEqual({ archived: false });
  });
});

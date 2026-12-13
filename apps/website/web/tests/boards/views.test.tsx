// @vitest-environment jsdom
import '../setup/dom';
// The page loads each view when first opened. Loaded here instead, so a cold Vite cache does not eat
// into the time a test waits for it.
import '@boards-shared/ui/CalendarView';
import '@boards-shared/ui/DashboardView';
import '@boards-shared/ui/TableView';
import '@boards-shared/ui/TimelineView';
import { aBoard, aCard, aContent, aList } from '@boards-shared/testing';
import BoardPage from '@boards-shared/ui/BoardPage';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeFetch, json } from '../helpers/fakeAdminFetch';

/** One board in its other views (E142): table, calendar, timeline and dashboard. */

vi.mock('../../src/components/account/hub', () => ({
  connectHub: (handlers: { state: (state: string) => void }) => {
    handlers.state('live');
    return () => undefined;
  },
}));

const local = (day: number, hour = 17, month = 12): string =>
  new Date(2026, month - 1, day, hour).toISOString();

const CONTENT = aContent({
  board: aBoard({ name: 'Launch plan' }),
  lists: [aList(1, { name: 'To do' }), aList(2, { name: 'Doing' })],
  labels: [{ id: 5, name: 'Bug', color: 'red', position: 100, boardId: 1, revision: 1 }],
  people: [
    { userId: 3, displayName: 'Sam Reed', teamRole: 'owner', boardRole: null, access: 'manage' },
    { userId: 4, displayName: 'Kai Oz', teamRole: 'member', boardRole: null, access: 'write' },
  ],
  fields: [
    {
      id: 8,
      boardId: 1,
      name: 'Points',
      type: 'number',
      options: [],
      onCard: false,
      position: 1,
      revision: 1,
    },
  ],
  cards: [
    aCard(1, { title: 'Write the brief', labelIds: [5], memberIds: [4], dueAt: local(10) }),
    aCard(2, {
      title: 'Book the venue',
      startAt: local(14, 9),
      dueAt: local(16),
      fields: [{ fieldId: 8, value: '3' }],
    }),
    aCard(3, { title: 'Draw the logo', listId: 2, fields: [{ fieldId: 8, value: '12' }] }),
    aCard(4, { title: 'Pick a date', listId: 2, completedAt: local(11), dueAt: local(11) }),
  ],
});

/** What the last request to an address said. */
const sent = (api: ReturnType<typeof fakeFetch>, key: string) => api.calls(key).at(-1)?.json();

const PATCHED = json({ card: CONTENT.cards[0] });

function open(view: string, over: Parameters<typeof fakeFetch>[0] = {}, content = CONTENT) {
  window.history.replaceState(null, '', `/account/boards/1${view}`);
  const api = fakeFetch({
    'GET /api/v1/boards/1': json(content),
    'GET /api/v1/boards/1/changes*': json({
      revision: 10,
      reload: false,
      board: content.board,
      people: content.people,
      lists: [],
      labels: [],
      fields: [],
      buttons: null,
      cards: [],
      deleted: [],
    }),
    'POST /api/v1/boards/1/visits': new Response(null, { status: 204 }),
    ...over,
  });
  render(<BoardPage boardId={1} meId={3} />);
  return api;
}

beforeEach(() => {
  document.cookie = 'XSRF-TOKEN=xsrf; path=/';
  localStorage.clear();
  window.HTMLElement.prototype.scrollIntoView = () => undefined;
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 13, 12) });
});
afterEach(() => vi.useRealTimers());

describe('the view', () => {
  it('is picked in the header or with a key, and is in the address', async () => {
    open('');
    const views = await screen.findByRole('group', { name: 'View' });
    expect(within(views).getByRole('button', { name: 'Board' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(within(views).getByRole('button', { name: 'Table' }));
    expect(await screen.findByRole('table', { name: 'Cards' })).toBeInTheDocument();
    expect(window.location.search).toBe('?view=table');
    fireEvent.keyDown(document.body, { key: '3' });
    expect(await screen.findByRole('heading', { name: 'December 2026' })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: '1' });
    expect(await screen.findByRole('region', { name: 'To do' })).toBeInTheDocument();
    expect(window.location.search).toBe('');
  });

  it('keeps the filter', async () => {
    open('?view=table&labels=5');
    const table = await screen.findByRole('table', { name: 'Cards' });
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByText('Write the brief')).toBeInTheDocument();
  });
});

describe('the table', () => {
  const rows = async () =>
    within(await screen.findByRole('table', { name: 'Cards' }))
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getByRole('link').textContent);

  it('sorts by a column, then the other way round, then not at all', async () => {
    open('?view=table');
    expect(await rows()).toEqual([
      'Write the brief',
      'Book the venue',
      'Draw the logo',
      'Pick a date',
    ]);
    const points = screen.getByRole('columnheader', { name: /Points/ });
    await userEvent.click(within(points).getByRole('button'));
    expect(points).toHaveAttribute('aria-sort', 'ascending');
    expect((await rows()).slice(0, 2)).toEqual(['Book the venue', 'Draw the logo']);
    await userEvent.click(within(points).getByRole('button'));
    expect(points).toHaveAttribute('aria-sort', 'descending');
    expect((await rows()).slice(0, 2)).toEqual(['Draw the logo', 'Book the venue']);
    expect(window.location.search).toContain('sort=-field%3A8');
    await userEvent.click(within(points).getByRole('button'));
    expect(points).toHaveAttribute('aria-sort', 'none');
  });

  it('changes a card in its cells', async () => {
    const api = open('?view=table', {
      'POST /api/v1/cards/1/moves': json({ ...CONTENT.cards[0], listId: 2 }),
      'PUT /api/v1/cards/1/members/3': new Response(null, { status: 204 }),
      'PUT /api/v1/cards/1/fields/8': new Response(null, { status: 204 }),
      'PATCH /api/v1/cards/1': PATCHED,
    });
    await userEvent.click(await screen.findByRole('button', { name: 'List of Write the brief' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Doing' }));
    await waitFor(() =>
      expect(sent(api, 'POST /api/v1/cards/1/moves')).toMatchObject({ listId: 2 }),
    );

    await userEvent.click(screen.getByRole('button', { name: 'People of Write the brief' }));
    await userEvent.click(await screen.findByRole('checkbox', { name: /Sam Reed/ }));
    await waitFor(() => expect(api.calls('PUT /api/v1/cards/1/members/3')).toHaveLength(1));
    await userEvent.keyboard('{Escape}');

    await userEvent.click(screen.getByRole('button', { name: 'Points of Write the brief' }));
    await userEvent.type(await screen.findByRole('textbox', { name: 'Points' }), '5{Enter}');
    await waitFor(() => expect(sent(api, 'PUT /api/v1/cards/1/fields/8')).toEqual({ value: '5' }));
  });

  it('only shows to someone who reads', async () => {
    open('?view=table', {}, { ...CONTENT, board: aBoard({ access: 'read' }) });
    await screen.findByRole('table', { name: 'Cards' });
    expect(screen.queryByRole('button', { name: 'List of Write the brief' })).toBeNull();
  });
});

describe('the calendar', () => {
  const cell = (name: string) => screen.findByRole('group', { name });

  it('has each card on its days, and those without one beside it', async () => {
    open('?view=calendar');
    expect(await screen.findByRole('heading', { name: 'December 2026' })).toBeInTheDocument();
    expect(await cell('Sunday, December 13, 2026')).toHaveAttribute('aria-current', 'date');
    expect(screen.getByRole('link', { name: 'Book the venue, Dec 14 to Dec 16' })).toBeVisible();
    const aside = screen.getByRole('region', { name: 'Without a date' });
    expect(within(aside).getByText('Draw the logo')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('heading', { name: 'January 2027' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Book the venue/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeInTheDocument();
  });

  it('moves a card by a day or a week from the keyboard, and keeps its hours', async () => {
    const api = open('?view=calendar', { 'PATCH /api/v1/cards/2': PATCHED });
    const bar = await screen.findByRole('link', { name: /Book the venue/ });
    fireEvent.keyDown(bar, { key: 'ArrowDown', altKey: true });
    await waitFor(() =>
      expect(sent(api, 'PATCH /api/v1/cards/2')).toEqual({
        startAt: local(21, 9),
        dueAt: local(23),
      }),
    );
    expect(screen.getByText(/Book the venue is now on/)).toBeInTheDocument();
  });

  it('makes a card on a day', async () => {
    const api = open('?view=calendar', {
      'POST /api/v1/board-lists/1/cards': json(aCard(9, { title: 'Order cake' })),
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'New card on Thursday, December 17, 2026' }),
    );
    await userEvent.type(await screen.findByRole('textbox', { name: 'Title' }), 'Order cake');
    await userEvent.click(screen.getByRole('button', { name: 'Add card' }));
    await waitFor(() =>
      expect(sent(api, 'POST /api/v1/board-lists/1/cards')).toEqual({
        title: 'Order cake',
        dueAt: local(17),
      }),
    );
  });

  it('says how many more a full day has, and shows them', async () => {
    const full = Array.from({ length: 7 }, (_, i) =>
      aCard(20 + i, { title: `Task ${i}`, dueAt: local(9, 8 + i) }),
    );
    open('?view=calendar', {}, { ...CONTENT, cards: full });
    await userEvent.click(
      await screen.findByRole('button', { name: /more on Wednesday, December 9, 2026/ }),
    );
    const all = await screen.findByRole('dialog', { name: 'Wednesday, December 9, 2026' });
    expect(within(all).getAllByRole('link')).toHaveLength(7);
  });
});

describe('the timeline', () => {
  it('has bars by list, person or label', async () => {
    open('?view=timeline');
    const lane = await screen.findByRole('region', { name: 'To do' });
    expect(within(lane).getAllByRole('link')).toHaveLength(2);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Lanes' }), 'person');
    expect(screen.getByRole('region', { name: 'Kai Oz' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Nobody' })).toBeInTheDocument();
    expect(screen.getByText(/1 card without a date/)).toBeInTheDocument();
  });

  it('is left for another view in a browser where scrolling answers with a promise', async () => {
    const before = Element.prototype.scrollTo;
    Element.prototype.scrollTo = (() => Promise.resolve()) as unknown as typeof before;
    try {
      open('?view=timeline');
      await screen.findByRole('region', { name: 'To do' });
      await userEvent.keyboard('5');
      expect(await screen.findByRole('region', { name: 'Cards by list' })).toBeInTheDocument();
    } finally {
      Element.prototype.scrollTo = before;
    }
  });

  it('moves a bar and its end from the keyboard', async () => {
    const api = open('?view=timeline', { 'PATCH /api/v1/cards/2': PATCHED });
    const bar = await screen.findByRole('link', { name: /Book the venue/ });
    fireEvent.keyDown(bar, { key: 'ArrowRight', altKey: true, shiftKey: true });
    await waitFor(() => expect(sent(api, 'PATCH /api/v1/cards/2')).toEqual({ dueAt: local(17) }));
  });

  it('follows the pointer, and a click still opens the card', async () => {
    const api = open('?view=timeline', { 'PATCH /api/v1/cards/2': PATCHED });
    const bar = await screen.findByRole('link', { name: /Book the venue/ });
    // Two weeks at 16 pixels a day.
    fireEvent.pointerDown(bar, { button: 0, pointerId: 1, clientX: 100 });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 100 + 14 * 16 });
    fireEvent.pointerUp(bar, { pointerId: 1, clientX: 100 + 14 * 16 });
    fireEvent.click(bar);
    await waitFor(() =>
      expect(sent(api, 'PATCH /api/v1/cards/2')).toEqual({
        startAt: local(28, 9),
        dueAt: local(30),
      }),
    );
    expect(window.location.search).not.toContain('card=');
  });
});

describe('the dashboard', () => {
  it('counts the cards, and a number opens those behind it', async () => {
    open('?view=dashboard');
    const late = await screen.findByRole('button', { name: /1 overdue/i });
    expect(screen.getByRole('button', { name: /3 open/i })).toBeInTheDocument();
    const lists = screen.getByRole('region', { name: 'Cards by list' });
    expect(within(lists).getByRole('row', { name: /Doing 1 1/ })).toBeInTheDocument();
    await userEvent.click(late);
    const table = await screen.findByRole('table', { name: 'Cards' });
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(window.location.search).toContain('due=overdue');
  });
});

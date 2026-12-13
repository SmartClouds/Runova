// @vitest-environment jsdom
import '../setup/dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aBoard, aCard } from '../../../../desktop/src/shared/boards/testing';
import BoardsHome from '../../src/components/account/boards/BoardsHome';
import MyWork from '../../src/components/account/boards/MyWork';
import SearchCards from '../../src/components/account/boards/SearchCards';
import { fakeFetch, json, problem } from '../helpers/fakeAdminFetch';

/** Cards across boards (E142): what is mine, what a search finds, and boards from a file. */

vi.mock('../../src/components/account/hub', () => ({ connectHub: () => () => undefined }));

const hit = (id: number, over: Parameters<typeof aCard>[1] = {}) => ({
  card: aCard(id, over),
  boardName: 'Launch',
  background: 'ocean',
  listName: 'To do',
  teamId: 7,
  teamName: 'Studio',
});
const page = (items: unknown[], totalItems = items.length) =>
  json({ items, page: 1, pageSize: 30, totalItems, totalPages: Math.ceil(totalItems / 30) });

beforeEach(() => {
  document.cookie = 'XSRF-TOKEN=xsrf; path=/';
  window.history.replaceState(null, '', '/account/boards');
});

describe('my work', () => {
  const work = {
    cards: [
      hit(1, { title: 'Pay the printer', dueAt: '2020-01-01T10:00:00Z' }),
      hit(2, { title: 'Ask Kai', dueAt: null }),
    ],
    items: [
      {
        id: 70,
        text: 'Order paper',
        dueAt: null,
        cardId: 3,
        cardTitle: 'Print run',
        cardNumber: 3,
        boardId: 1,
        boardName: 'Launch',
        background: 'ocean',
      },
    ],
  };

  it('is in groups by when it is due, and is ticked off in place', async () => {
    const api = fakeFetch({
      'GET /api/v1/accounts/me/assignments': json(work),
      'PATCH /api/v1/cards/1': json({ card: work.cards[0].card }),
      'PATCH /api/v1/checklist-items/70': json({ id: 70 }),
    });
    render(<MyWork />);
    const late = await screen.findByRole('region', { name: 'Overdue' });
    expect(within(late).getByRole('link', { name: 'Pay the printer' })).toHaveAttribute(
      'href',
      '/account/boards/1?card=1',
    );
    const none = screen.getByRole('region', { name: 'No due date' });
    expect(within(none).getByText(/Print run/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark Pay the printer as done' }));
    await waitFor(() =>
      expect(api.calls('PATCH /api/v1/cards/1').at(-1)?.json()).toEqual({ completed: true }),
    );
    expect(screen.queryByRole('region', { name: 'Overdue' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(api.calls('PATCH /api/v1/cards/1').at(-1)?.json()).toEqual({ completed: false }),
    );
    expect(await screen.findByRole('region', { name: 'Overdue' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark Order paper as done' }));
    await waitFor(() =>
      expect(api.calls('PATCH /api/v1/checklist-items/70').at(-1)?.json()).toEqual({
        completed: true,
      }),
    );
  });

  it('brings back what the server refused', async () => {
    fakeFetch({
      'GET /api/v1/accounts/me/assignments': json(work),
      'PATCH /api/v1/cards/1': problem(403, 'forbidden', { detail: 'Only to read.' }),
    });
    render(<MyWork />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Mark Pay the printer as done' }),
    );
    expect(await screen.findByText('Only to read.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Pay the printer' })).toBeInTheDocument();
  });

  it('says so when there is nothing', async () => {
    fakeFetch({ 'GET /api/v1/accounts/me/assignments': json({ cards: [], items: [] }) });
    render(<MyWork />);
    expect(await screen.findByText('Nothing is waiting for you')).toBeInTheDocument();
  });
});

describe('the search', () => {
  it('reads its words from the address and marks them in what it finds', async () => {
    window.history.replaceState(null, '', '/account/boards/search?q=brief%20is%3Aopen');
    const api = fakeFetch({
      'GET /api/v1/cards?*': page([hit(1, { title: 'Write the Brief' })], 1),
    });
    render(<SearchCards />);
    const found = await screen.findByRole('link', { name: /Write the Brief/ });
    expect(found).toHaveAttribute('href', '/account/boards/1?card=1');
    expect(found.querySelector('mark')).toHaveTextContent('Brief');
    expect(new URL(`https://x${api.seen[0].path}`).searchParams.get('q')).toBe('brief is:open');
    expect(screen.getByText('1 card')).toBeInTheDocument();
  });

  it('takes an operator from its buttons', async () => {
    const api = fakeFetch({ 'GET /api/v1/cards?*': page([]) });
    render(<SearchCards />);
    const field = await screen.findByRole('searchbox', { name: 'Search cards' });
    expect(api.seen).toHaveLength(0);
    await userEvent.type(field, 'logo');
    await userEvent.click(screen.getByRole('button', { name: 'Overdue' }));
    expect(field).toHaveValue('logo due:overdue ');
    expect(screen.getByRole('button', { name: 'Overdue' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(window.location.search).toBe('?q=logo+due%3Aoverdue'));
    expect(await screen.findByText('No card fits')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Overdue' }));
    expect(field).toHaveValue('logo');
  });

  it('shows more on request', async () => {
    const many = Array.from({ length: 30 }, (_, i) => hit(i + 1));
    const api = fakeFetch({ 'GET /api/v1/cards?*': [page(many, 31), page([hit(31)], 31)] });
    window.history.replaceState(null, '', '/account/boards/search?q=card');
    render(<SearchCards />);
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByRole('link', { name: /Card 31/ })).toBeInTheDocument();
    expect(api.seen.at(-1)?.path).toContain('page=2');
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });
});

describe('a board from a file', () => {
  const home = (over: Parameters<typeof fakeFetch>[0]) =>
    fakeFetch({
      'GET /api/v1/boards': json({ items: [] }),
      'GET /api/v1/teams': json({
        items: [{ id: 7, name: 'Studio', role: 'owner', memberCount: 1 }],
      }),
      'GET /api/v1/board-templates': json({ items: [] }),
      ...over,
    });
  const file = new File(['{}'], 'trello.json', { type: 'application/json' });

  it('is made from a Trello export, and says what did not come along', async () => {
    const api = home({
      'POST /api/v1/board-imports?*': json({
        board: aBoard({ id: 12, name: 'Old plans' }),
        lists: 3,
        cards: 41,
        comments: 7,
        notes: ['2 files were left out: Trello keeps them behind its own sign-in.'],
      }),
    });
    render(<BoardsHome navigate={() => undefined} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Import' }));
    await userEvent.upload(await screen.findByLabelText('Choose a file'), file);
    await userEvent.click(screen.getByRole('button', { name: 'Import the board' }));
    expect(await screen.findByText(/3 lists, 41 cards and 7 comments/)).toBeInTheDocument();
    expect(screen.getByText(/2 files were left out/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the board' })).toHaveAttribute(
      'href',
      '/account/boards/12',
    );
    const [request] = api.calls('POST /api/v1/board-imports?teamId=7&visibility=team');
    expect((request.body as FormData).get('file')).toBeInstanceOf(File);
  });

  it('is refused in words, and can be tried again', async () => {
    home({
      'POST /api/v1/board-imports?*': problem(400, 'validation', {
        detail: 'This is not the export of a board.',
      }),
    });
    render(<BoardsHome navigate={() => undefined} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Import' }));
    fireEvent.change(await screen.findByLabelText('Choose a file'), { target: { files: [file] } });
    await userEvent.click(screen.getByRole('button', { name: 'Import the board' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not the export of a board');
    expect(screen.getByRole('button', { name: 'Import the board' })).toBeEnabled();
  });
});

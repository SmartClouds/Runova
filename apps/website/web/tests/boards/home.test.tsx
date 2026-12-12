// @vitest-environment jsdom
import '../setup/dom';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aBoard } from '../../../../desktop/src/shared/boards/testing';
import BoardsHome from '../../src/components/account/boards/BoardsHome';
import type { HubHandlers } from '../../src/components/account/hub';
import { fakeFetch, json, problem } from '../helpers/fakeAdminFetch';

/** Every board of every team (E141): the tiles, stars, making one, and what an Owner can take over. */

const hub = vi.hoisted(() => ({ handlers: null as HubHandlers | null }));
vi.mock('../../src/components/account/hub', () => ({
  connectHub: (handlers: HubHandlers) => {
    hub.handlers = handlers;
    return () => undefined;
  },
}));

const team = (id: number, name: string, role = 'owner') => ({
  id,
  name,
  role,
  memberCount: 2,
  createdAt: '2026-12-01T00:00:00Z',
});
const items = (...of: unknown[]) => json({ items: of });

function routes(over: Parameters<typeof fakeFetch>[0] = {}) {
  return fakeFetch({
    'GET /api/v1/teams': items(team(7, 'Studio'), team(8, 'Clients', 'viewer')),
    'GET /api/v1/boards': items(
      aBoard({ id: 1, name: 'Launch', openCards: 12 }),
      aBoard({ id: 2, name: 'Hiring', visibility: 'private', starred: true, openCards: 1 }),
      aBoard({ id: 3, name: 'Salaries', visibility: 'private', access: 'name', openCards: null }),
      aBoard({ id: 4, name: 'Site', teamId: 8, teamName: 'Clients', access: 'read' }),
    ),
    ...over,
  });
}

beforeEach(() => {
  document.cookie = 'XSRF-TOKEN=xsrf; path=/';
  window.history.replaceState(null, '', '/account/boards');
});

describe('BoardsHome', () => {
  it('shows the boards of each team, the starred ones first', async () => {
    routes();
    render(<BoardsHome />);
    const studio = await screen.findByRole('region', { name: 'Studio' });
    expect(within(studio).getByRole('link', { name: 'Launch' })).toHaveAttribute(
      'href',
      '/account/boards/1',
    );
    expect(within(studio).getByText('12 cards')).toBeVisible();
    expect(within(studio).getByText('1 card')).toBeVisible();
    const starred = screen.getByRole('region', { name: 'Starred' });
    expect(within(starred).getByRole('link', { name: 'Hiring' })).toBeVisible();
    // A Viewer reads boards and makes none.
    const clients = screen.getByRole('region', { name: 'Clients' });
    expect(within(clients).queryByRole('button', { name: /board/i })).toBeNull();
    expect(within(studio).getByRole('button', { name: 'New board' })).toBeVisible();
  });

  it('stars a board at once, and takes it back when refused', async () => {
    const api = routes({
      'PUT /api/v1/boards/1/stars/current': problem(500, 'server-error', { detail: 'Not now.' }),
    });
    render(<BoardsHome />);
    const star = await screen.findByRole('button', { name: 'Star Launch' });
    await userEvent.click(star);
    expect(api.calls('PUT /api/v1/boards/1/stars/current')).toHaveLength(1);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Star Launch' })).toBeVisible());
    expect(await screen.findByText('Not now.')).toBeVisible();
  });

  it('hears about a new board without a reload', async () => {
    routes({
      'GET /api/v1/boards': [items(aBoard()), items(aBoard(), aBoard({ id: 9, name: 'Budget' }))],
    });
    render(<BoardsHome />);
    await screen.findByRole('link', { name: 'Launch' });
    act(() => hub.handlers?.on.BoardChanged({ boardId: 1, home: false }));
    expect(screen.queryByRole('link', { name: 'Budget' })).toBeNull();
    act(() => hub.handlers?.on.BoardChanged({ boardId: 9, home: true }));
    expect(await screen.findByRole('link', { name: 'Budget' })).toBeVisible();
  });

  it('makes a board and opens it', async () => {
    const api = routes({
      'GET /api/v1/board-templates': items(),
      'GET /api/v1/boards?state=template': items(),
      'POST /api/v1/boards': json(aBoard({ id: 20 }), { status: 201 }),
    });
    const navigate = vi.fn();
    render(<BoardsHome navigate={navigate} />);
    const [make] = await screen.findAllByRole('button', { name: 'New board' });
    await userEvent.click(make);
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Website');
    await userEvent.click(within(dialog).getByRole('radio', { name: /only people/i }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create board' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/account/boards/20'));
    expect(api.calls('POST /api/v1/boards')[0].json()).toMatchObject({
      name: 'Website',
      teamId: 7,
      visibility: 'private',
    });
  });

  it('asks an Owner before they take over a private board', async () => {
    const api = routes({
      'POST /api/v1/boards/3/claims': json(aBoard({ id: 3 }), { status: 201 }),
    });
    const navigate = vi.fn();
    render(<BoardsHome navigate={navigate} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Salaries' }));
    expect(api.calls('POST /api/v1/boards/3/claims')).toHaveLength(0);
    await userEvent.click(await screen.findByRole('button', { name: 'Take it over' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/account/boards/3'));
  });

  it('takes a message about a card to the board it is on', async () => {
    routes({ 'GET /api/v1/cards/44': json({ card: { boardId: 2 } }) });
    window.history.replaceState(null, '', '/account/boards?card=44');
    const navigate = vi.fn();
    render(<BoardsHome navigate={navigate} />);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/account/boards/2?card=44'));
  });

  it('says so when that card is gone', async () => {
    routes({ 'GET /api/v1/cards/44': problem(404, 'not-found') });
    window.history.replaceState(null, '', '/account/boards?card=44');
    render(<BoardsHome />);
    expect(await screen.findByText(/That card is gone/)).toBeVisible();
  });

  it('sends someone without a team to make one', async () => {
    routes({ 'GET /api/v1/teams': items(), 'GET /api/v1/boards': items() });
    render(<BoardsHome />);
    expect(await screen.findByRole('link', { name: 'Make a team' })).toHaveAttribute(
      'href',
      '/account/teams',
    );
  });

  it('reopens a closed board', async () => {
    const closed = aBoard({ id: 5, name: 'Old site', closedAt: '2026-12-02T00:00:00Z' });
    const api = routes({
      'GET /api/v1/boards?state=closed': [items(closed), items()],
      'PATCH /api/v1/boards/5': json({ ...closed, closedAt: null }),
    });
    render(<BoardsHome />);
    await userEvent.click(await screen.findByRole('button', { name: 'Closed boards' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Reopen' }));
    expect(await screen.findByText('No closed boards')).toBeVisible();
    expect(api.calls('PATCH /api/v1/boards/5')[0].json()).toEqual({ closed: false });
  });
});

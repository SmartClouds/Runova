import type { AccountStatus } from '@shared/accountTypes';
import type { BoardRequest } from '@shared/boards/bridge';
import { aBoard, aCard, aContent, aList } from '@shared/boards/testing';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/renderer/renderWithProviders';
import BoardsPage from './BoardsPage';

/**
 * Boards in the app (E143). How a board behaves is tested where its files are shared with the
 * website; what matters here is that the app's own parts carry them: signing in, addresses, main
 * as the way to the server, and live changes.
 */

const SIGNED_IN = {
  state: 'signed-in',
  deviceId: 'd',
  sessionId: 9,
  account: { id: 42, email: 'sam@example.com', displayName: 'Sam Rivera' },
  rememberedOnDisk: true,
  needsSignIn: false,
} satisfies AccountStatus;
const SIGNED_OUT: AccountStatus = { state: 'signed-out', deviceId: 'd' };

const CONTENT = aContent({
  board: aBoard({ id: 3, name: 'Launch', revision: 4 }),
  lists: [aList(1, { name: 'To do' }), aList(2, { name: 'Done' })],
  cards: [aCard(11, { listId: 1, title: 'Write the post' })],
});
const gone = {
  ok: false,
  problem: { status: 404, type: 'not-found', title: 'Not found', detail: '', errors: {} },
};

function server(answers: Record<string, unknown>) {
  return vi.fn(async ({ path, method = 'GET' }: BoardRequest) => {
    const key = `${method} ${path.split('?')[0]}`;
    return key in answers ? { ok: true, value: answers[key], etag: null } : gone;
  });
}

const open = (
  route: string,
  answers: Record<string, unknown>,
  status: AccountStatus = SIGNED_IN,
) => {
  const request = server(answers);
  return {
    request,
    ...renderWithProviders(<BoardsPage />, {
      route,
      path: 'boards/*',
      bridge: {
        'account.status': status,
        'boards.request': request,
        'boards.liveState': async () => 'live',
      },
    }),
  };
};

describe('boards in the app', () => {
  it('need an account, and say what they are for until there is one', async () => {
    const { user, bridge, request } = open('/boards', {}, SIGNED_OUT);
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(bridge.$fn('account.signIn')).toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('say so when this computer was signed out from elsewhere', async () => {
    const { request } = open('/boards', {}, { ...SIGNED_IN, needsSignIn: true });
    expect(await screen.findByRole('button', { name: 'Sign in again' })).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });

  it('lead from the list to a board', async () => {
    open('/boards', {
      'GET /boards': { items: [aBoard({ id: 3, name: 'Launch', starred: true })] },
      'GET /teams': { items: [{ id: 1, name: 'Crew', role: 'owner' }] },
    });
    const [link] = await screen.findAllByRole('link', { name: 'Launch' });
    expect(link).toHaveAttribute('href', '#/boards/3');
    expect(screen.getByRole('link', { name: 'My work' })).toHaveAttribute('href', '#/boards/work');
  });

  it('show a board, and open a card in the address', async () => {
    const { user, request } = open('/boards/3', { 'GET /boards/3': CONTENT });
    await user.click(await screen.findByRole('link', { name: 'Write the post' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(expect.objectContaining({ path: '/cards/11' })),
    );
  });

  it('are read again when someone else changed one', async () => {
    const { bridge, request } = open('/boards/3', { 'GET /boards/3': CONTENT });
    await screen.findByRole('link', { name: 'Write the post' });
    act(() =>
      bridge.$emit('boards.onLive', {
        type: 'changed',
        change: { teamId: 1, boardId: 3, revision: 9, home: false },
      }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringContaining('/boards/3/changes') }),
      ),
    );
  });

  it('are read again from the refresh button', async () => {
    const { user, request } = open('/boards/3', { 'GET /boards/3': CONTENT });
    await screen.findByRole('link', { name: 'Write the post' });
    await user.click(screen.getByRole('button', { name: 'Refresh the board' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringContaining('/boards/3/changes') }),
      ),
    );
  });

  it('have my work and a search of their own', async () => {
    const { unmount } = open('/boards/work', {
      'GET /accounts/me/assignments': { cards: [], items: [] },
    });
    const nav = await screen.findByRole('navigation', { name: /boards/i });
    expect(within(nav).getByRole('link', { name: 'My work' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    unmount();
    open('/boards/search?q=post', {});
    expect(await screen.findByRole('searchbox')).toHaveValue('post');
  });

  it('go back to the list for an address that is no board', async () => {
    open('/boards/nonsense', { 'GET /boards': { items: [] }, 'GET /teams': { items: [] } });
    expect(await screen.findByRole('heading', { name: 'Boards' })).toBeInTheDocument();
  });
});

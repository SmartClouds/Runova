import { aBoard } from '@shared/boards/testing';
import { screen } from '@testing-library/react';
import { Command } from 'cmdk';
import { useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { BoardsPaletteGroup } from './BoardsPaletteGroup';

const SIGNED_IN = {
  state: 'signed-in',
  deviceId: 'd',
  sessionId: 9,
  account: { id: 42, email: 'sam@example.com', displayName: 'Sam' },
  rememberedOnDisk: true,
  needsSignIn: false,
};

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{`${pathname}${search}`}</p>;
}

function open(query: string, status: unknown = SIGNED_IN) {
  const onDone = vi.fn();
  const view = renderWithProviders(
    <>
      <Command shouldFilter={false}>
        <Command.List>
          <BoardsPaletteGroup enabled query={query} onDone={onDone} />
        </Command.List>
      </Command>
      <Where />
    </>,
    {
      bridge: {
        'account.status': status,
        'boards.request': {
          ok: true,
          value: {
            items: [
              aBoard({ id: 3, name: 'Launch' }),
              // A private one an Owner only sees the name of can not be opened from here.
              aBoard({ id: 4, name: 'Hidden', access: 'name' }),
            ],
          },
          etag: null,
        },
      },
    },
  );
  return { onDone, ...view };
}

describe('boards in the command palette', () => {
  it('finds a board and goes there', async () => {
    const { user, onDone } = open('lau');
    await user.click(await screen.findByText('Launch'));
    expect(screen.getByTestId('where')).toHaveTextContent('/boards/3');
    expect(onDone).toHaveBeenCalled();
    expect(screen.queryByText('Hidden')).toBeNull();
  });

  it('searches every card for what was typed', async () => {
    const { user } = open('ship & go');
    await user.click(await screen.findByText('Search cards for "ship & go"'));
    expect(screen.getByTestId('where')).toHaveTextContent('/boards/search?q=ship%20%26%20go');
  });

  it('is quiet with nothing typed, and without an account', async () => {
    const empty = open('  ');
    expect(screen.queryByText('My work')).toBeNull();
    empty.unmount();
    const out = open('lau', { state: 'signed-out', deviceId: 'd' });
    await vi.waitFor(() => expect(out.bridge.$fn('account.status')).toHaveBeenCalled());
    expect(screen.queryByText('My work')).toBeNull();
  });
});

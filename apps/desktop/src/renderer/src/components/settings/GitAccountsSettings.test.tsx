import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialogHost } from '@/components/ConfirmDialog';
import { useGitlabDialogs } from '@/components/forge/gitlabDialogsStore';
import { GitlabAccountSegment } from '@/components/layout/GitlabAccountSegment';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { GitAccountsSettings } from './GitAccountsSettings';

/** Every host the app is signed in to, in Settings and in the status bar. */

const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const connection = (overrides: Record<string, unknown> = {}) => ({
  id: 'g1',
  baseUrl: 'https://git.corp.example',
  sshHost: null,
  username: 'lin',
  name: 'Lin Chen',
  version: '18.6.0',
  scopes: ['api'],
  expiresAt: null,
  createdAt: 1,
  checkedAt: 1,
  problem: null,
  locked: false,
  ...overrides,
});

beforeEach(() => useGitlabDialogs.setState({ connect: null, unlock: false }));

describe('GitAccountsSettings', () => {
  function show(connections: unknown[], bridge: Record<string, unknown> = {}) {
    return renderWithProviders(
      <>
        <GitAccountsSettings />
        <ConfirmDialogHost />
      </>,
      {
        bridge: {
          'gitlab.list': connections,
          'git.githubAccount': {
            cliAvailable: true,
            authenticated: true,
            login: 'octo',
            owners: [],
          },
          ...bridge,
        },
      },
    );
  }

  it('lists GitHub and every GitLab server with its state', async () => {
    show([
      connection(),
      connection({ id: 'g2', baseUrl: 'https://gitlab.com', expiresAt: day(5) }),
      connection({ id: 'g3', baseUrl: 'https://old.example', expiresAt: day(-2) }),
      connection({ id: 'g4', baseUrl: 'https://bad.example', problem: 'The token was revoked.' }),
      connection({ id: 'g5', baseUrl: 'https://locked.example', locked: true }),
    ]);
    const list = await screen.findByRole('list', { name: 'Git accounts' });
    await within(list).findByText('git.corp.example');
    const row = (name: string) => within(list).getByText(name).closest('li') as HTMLElement;
    expect(within(row('GitHub')).getByText(/@octo/)).toBeInTheDocument();
    expect(within(row('git.corp.example')).getByText('Connected')).toBeInTheDocument();
    expect(within(row('gitlab.com')).getByText('Token ends in 5 days')).toBeInTheDocument();
    expect(within(row('old.example')).getByText('Token expired')).toBeInTheDocument();
    expect(within(row('bad.example')).getByText('The token was revoked.')).toBeInTheDocument();
    expect(within(row('locked.example')).getByText('Locked')).toBeInTheDocument();
  });

  it('adds a server, replaces a token, and removes a connection after asking', async () => {
    const remove = vi.fn(async () => undefined);
    const { user } = show([connection()], { 'gitlab.remove': remove });
    await user.click(await screen.findByRole('button', { name: 'Add a GitLab server' }));
    expect(useGitlabDialogs.getState().connect).toEqual({});
    await user.click(await screen.findByRole('button', { name: /Replace the token/ }));
    expect(useGitlabDialogs.getState().connect).toEqual({ server: 'https://git.corp.example' });
    await user.click(screen.getByRole('button', { name: /Remove git\.corp\.example/ }));
    const dialog = await screen.findByRole('dialog');
    expect(remove).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('g1'));
  });
});

describe('GitlabAccountSegment', () => {
  it('stays out of the status bar until a server is connected', async () => {
    const { container } = renderWithProviders(<GitlabAccountSegment />, {
      bridge: { 'gitlab.list': [] },
    });
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('names the account, or how many servers there are, and flags one that needs a look', async () => {
    const first = renderWithProviders(<GitlabAccountSegment />, {
      bridge: { 'gitlab.list': [connection()] },
    });
    expect(
      await screen.findByRole('button', { name: 'GitLab: signed in as lin' }),
    ).toHaveTextContent('@lin');
    first.unmount();
    const { user } = renderWithProviders(<GitlabAccountSegment />, {
      bridge: {
        'gitlab.list': [
          connection(),
          connection({ id: 'g2', baseUrl: 'https://gitlab.com', problem: 'Token expired.' }),
        ],
      },
    });
    const segment = await screen.findByRole('button', {
      name: 'GitLab: 2 servers, 1 needs a look',
    });
    await user.click(segment);
    expect(await screen.findByText('gitlab.com')).toBeInTheDocument();
    expect(screen.getByText('Token expired.')).toBeInTheDocument();
  });
});

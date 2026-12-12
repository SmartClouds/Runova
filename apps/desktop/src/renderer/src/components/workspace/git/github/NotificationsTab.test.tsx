import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { NotificationsTab } from './NotificationsTab';
import { notification } from './testing/fixtures';

/**
 * Notifications in the GitHub view: this repository's by default, everyone's on request, and
 * marking them read the same way the dashboard card does.
 */

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}));

const read = vi.fn();
const markOne = vi.fn();
const markAll = vi.fn();

function renderTab() {
  return renderWithProviders(<NotificationsTab projectId="p1" repo="acme/app" />, {
    bridge: {
      'git.githubNotifications': read,
      'git.githubMarkNotificationRead': markOne,
      'git.githubMarkNotificationsRead': markAll,
      'shell.openExternal': vi.fn(),
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  read.mockResolvedValue({
    ok: true,
    cliAvailable: true,
    authenticated: true,
    notifications: [
      notification({ id: '1', title: 'Review the GitHub view' }),
      notification({ id: '2', title: 'Elsewhere', repo: 'other/repo' }),
      // GitHub keeps the case the repository was created with.
      notification({ id: '3', title: 'Mixed case', repo: 'Acme/App' }),
    ],
  });
  markOne.mockResolvedValue({ ok: true, message: '' });
  markAll.mockResolvedValue({ ok: true, message: '' });
});

describe('NotificationsTab', () => {
  it("shows this repository's notifications first", async () => {
    renderTab();
    const rows = await screen.findByRole('list', { name: 'Notifications' });
    expect(within(rows).getByText('Review the GitHub view')).toBeInTheDocument();
    expect(within(rows).getByText('Mixed case')).toBeInTheDocument();
    expect(within(rows).queryByText('Elsewhere')).not.toBeInTheDocument();
  });

  it('shows every repository on request', async () => {
    const { user } = renderTab();
    await screen.findByRole('list', { name: 'Notifications' });
    await user.click(screen.getByRole('button', { name: 'All repositories' }));
    expect(screen.getByText('Elsewhere')).toBeInTheDocument();
    expect(screen.getByText('other/repo')).toBeInTheDocument();
  });

  it('marks one as read and drops it', async () => {
    const { user } = renderTab();
    const rows = await screen.findByRole('list', { name: 'Notifications' });
    await user.click(within(rows).getAllByRole('button', { name: 'Mark as read' })[0]);
    await waitFor(() => expect(markOne).toHaveBeenCalledWith('1'));
    await waitFor(() => expect(screen.queryByText('Review the GitHub view')).toBeNull());
  });

  it('marks all as read only from the every-repository view, where all means all', async () => {
    const { user } = renderTab();
    await screen.findByRole('list', { name: 'Notifications' });
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'All repositories' }));
    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(markAll).toHaveBeenCalled());
  });

  it('says when this repository has nothing new', async () => {
    read.mockResolvedValue({
      ok: true,
      cliAvailable: true,
      authenticated: true,
      notifications: [notification({ repo: 'other/repo' })],
    });
    renderTab();
    expect(await screen.findByText('All caught up')).toBeInTheDocument();
  });

  it('asks to sign in when gh is signed out', async () => {
    read.mockResolvedValue({
      ok: false,
      cliAvailable: true,
      authenticated: false,
      notifications: [],
    });
    renderTab();
    expect(await screen.findByRole('button', { name: 'gh auth login' })).toBeInTheDocument();
  });
});

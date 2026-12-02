import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { PullRequestsTab } from './PullRequestsTab';
import { ok, openPr, prItem, project, prStatus } from './testing/fixtures';

/**
 * Pull requests in the GitHub view: the branch's own PR with everything the panel can do with
 * it, and every other PR of the repository, by state and by search.
 */

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}));

const list = vi.fn();
const openExternal = vi.fn();
const onLeave = vi.fn();

function renderTab(status = prStatus()) {
  return renderWithProviders(
    <PullRequestsTab
      project={project}
      status={status}
      loading={false}
      onRetry={vi.fn()}
      onNewBranch={vi.fn()}
      onLeave={onLeave}
    />,
    {
      bridge: {
        'github.pullRequests': list,
        'shell.openExternal': openExternal,
        'settings.get': { reviewCommands: [] },
      },
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  list.mockResolvedValue(
    ok([
      prItem(),
      prItem({
        number: 8,
        title: 'Faster start',
        url: 'https://github.com/acme/app/pull/8',
        headRefName: 'perf/start',
        author: 'lin',
        isDraft: true,
        reviewDecision: 'CHANGES_REQUESTED',
        labels: [{ name: 'perf', color: 'zzzzzz' }],
      }),
    ]),
  );
});

describe('PullRequestsTab', () => {
  it("starts on the branch's own pull request, with the panel's cards", async () => {
    renderTab();
    expect(screen.getByRole('button', { name: 'This branch' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await screen.findByText(openPr.title)).toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });

  it('starts on the open list when there is no branch to speak of', async () => {
    renderTab({ ...prStatus(null), onDefaultBranch: true, branch: 'master' });
    expect(screen.getByRole('button', { name: 'Open' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() =>
      expect(list).toHaveBeenCalledWith({ projectId: 'p1', state: 'open', search: '' }),
    );
  });

  it('lists open pull requests with their review state, size and labels', async () => {
    const { user } = renderTab();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    const rows = await screen.findByRole('list', { name: 'Pull requests' });
    const faster = within(rows).getByText('Faster start').closest('li') as HTMLElement;
    expect(within(faster).getByText('Draft')).toBeInTheDocument();
    expect(within(faster).getByText('Changes requested')).toBeInTheDocument();
    expect(within(faster).getByText('perf')).toBeInTheDocument();
    expect(within(faster).getByText(/#8/)).toBeInTheDocument();
    expect(within(faster).getByText('perf/start')).toBeInTheDocument();

    const own = within(rows).getByText('Add the GitHub view').closest('li') as HTMLElement;
    expect(within(own).getByText('Approved')).toBeInTheDocument();
    expect(within(own).getByText('+10')).toBeInTheDocument();
    expect(within(own).getByText('−2')).toBeInTheDocument();
  });

  it('opens a pull request on GitHub, and the branch’s own one in place', async () => {
    const { user } = renderTab();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(await screen.findByRole('button', { name: /#8 Faster start/ }));
    expect(openExternal).toHaveBeenCalledWith('https://github.com/acme/app/pull/8');

    await user.click(screen.getByRole('button', { name: /#7 Add the GitHub view/ }));
    expect(screen.getByRole('button', { name: 'This branch' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('reads closed and merged lists on demand', async () => {
    const { user } = renderTab();
    await user.click(screen.getByRole('button', { name: 'Merged' }));
    await waitFor(() =>
      expect(list).toHaveBeenCalledWith({ projectId: 'p1', state: 'merged', search: '' }),
    );
    await user.click(screen.getByRole('button', { name: 'Closed' }));
    await waitFor(() =>
      expect(list).toHaveBeenCalledWith({ projectId: 'p1', state: 'closed', search: '' }),
    );
  });

  it('searches once the typing stops', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { user } = renderTab();
      await user.click(screen.getByRole('button', { name: 'Open' }));
      await user.type(screen.getByRole('searchbox', { name: 'Search pull requests' }), 'fast');
      await act(async () => {
        vi.advanceTimersByTime(400);
      });
      await waitFor(() =>
        expect(list).toHaveBeenLastCalledWith({ projectId: 'p1', state: 'open', search: 'fast' }),
      );
      expect(list).not.toHaveBeenCalledWith(expect.objectContaining({ search: 'fa' }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('says when nothing matches', async () => {
    list.mockResolvedValue(ok([]));
    const { user } = renderTab();
    await user.click(screen.getByRole('button', { name: 'Closed' }));
    expect(await screen.findByText('No closed pull requests')).toBeInTheDocument();
  });
});

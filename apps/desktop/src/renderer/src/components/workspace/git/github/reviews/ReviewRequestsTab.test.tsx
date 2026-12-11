import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useReviewRequestsStore } from '@/stores/reviewRequestsStore';
import { renderWithProviders } from '../../../../../../../test/renderer/renderWithProviders';
import { ok, project, reviewItem, reviewPr } from '../testing/fixtures';
import { ReviewRequestsTab } from './ReviewRequestsTab';

/**
 * Review requests: every open pull request a coworker asked the user to review, in this
 * repository or all of them, whatever branch is checked out. Picking one shows it beside the list.
 */

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}));

const list = vi.fn();
const detail = vi.fn();
const openExternal = vi.fn();

const SECOND = reviewItem({
  number: 22,
  title: 'Speed up the search',
  author: 'omar',
  isDraft: true,
  requestedFromYou: false,
  teams: ['Web'],
  url: 'https://github.com/acme/app/pull/22',
});

function renderTab() {
  return renderWithProviders(<ReviewRequestsTab project={project} />, {
    bridge: {
      'github.reviewRequests': list,
      'github.reviewPullRequest': detail,
      'shell.openExternal': openExternal,
      'cli.detectAll': [],
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useReviewRequestsStore.setState({ drafts: {} });
  list.mockResolvedValue(ok([reviewItem(), SECOND]));
  detail.mockImplementation(async ({ number }: { number: number }) =>
    ok(
      number === 22
        ? reviewPr({ number: 22, title: 'Speed up the search', author: 'omar', isDraft: true })
        : reviewPr(),
    ),
  );
});

describe('ReviewRequestsTab', () => {
  it('lists the requests waiting on the user in this repository and opens the first', async () => {
    renderTab();
    expect(await screen.findByRole('option', { name: /Add the login page/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(list).toHaveBeenCalledWith({
      projectId: 'p1',
      scope: 'repo',
      filter: 'waiting',
      search: '',
    });
    const detailPane = await screen.findByRole('region', { name: 'Add the login page' });
    expect(within(detailPane).getByText('feature/login')).toBeInTheDocument();
    expect(within(detailPane).getByText('login', { selector: 'strong' })).toBeInTheDocument();
    expect(detail).toHaveBeenCalledWith({ projectId: 'p1', repo: 'acme/app', number: 21 });
  });

  it('says who the request names, and marks drafts', async () => {
    renderTab();
    const row = await screen.findByRole('option', { name: /Speed up the search/ });
    expect(within(row).getByText('via Web')).toBeInTheDocument();
    expect(within(row).getByText('Draft')).toBeInTheDocument();
    const own = screen.getByRole('option', { name: /Add the login page/ });
    expect(within(own).queryByText(/via/)).not.toBeInTheDocument();
  });

  it('counts the waiting requests on the filter', async () => {
    renderTab();
    expect(await screen.findByRole('button', { name: /Waiting for you\s*2/ })).toBeInTheDocument();
  });

  it('shows another pull request when the user picks it', async () => {
    const { user } = renderTab();
    await user.click(await screen.findByRole('option', { name: /Speed up the search/ }));
    expect(await screen.findByRole('region', { name: 'Speed up the search' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Speed up the search/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('moves through the list with the arrow keys', async () => {
    const { user } = renderTab();
    const first = await screen.findByRole('option', { name: /Add the login page/ });
    first.focus();
    await user.keyboard('{ArrowDown}');
    const second = screen.getByRole('option', { name: /Speed up the search/ });
    expect(second).toHaveAttribute('aria-selected', 'true');
    expect(second).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(first).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps up with arrow keys pressed before the next frame is drawn', async () => {
    list.mockResolvedValue(
      ok([reviewItem(), SECOND, reviewItem({ number: 23, title: 'Fix the cache' })]),
    );
    const { user } = renderTab();
    const first = await screen.findByRole('option', { name: /Add the login page/ });
    first.focus();
    // A busy machine: no frame is drawn between the two presses.
    const frames = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0);
    try {
      await user.keyboard('{ArrowDown}{ArrowDown}');
      const third = screen.getByRole('option', { name: /Fix the cache/ });
      expect(third).toHaveAttribute('aria-selected', 'true');
      expect(third).toHaveFocus();
    } finally {
      frames.mockRestore();
    }
  });

  it('looks in every repository, and names the repository on each row', async () => {
    const { user } = renderTab();
    await screen.findByRole('option', { name: /Add the login page/ });
    list.mockResolvedValue(
      ok([reviewItem({ repo: 'other/lib', number: 5, title: 'Fix the cache' })]),
    );
    await user.click(screen.getByRole('button', { name: 'All repositories' }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith({
        projectId: 'p1',
        scope: 'all',
        filter: 'waiting',
        search: '',
      }),
    );
    const row = await screen.findByRole('option', { name: /Fix the cache/ });
    expect(within(row).getByText('other/lib')).toBeInTheDocument();
    await waitFor(() =>
      expect(detail).toHaveBeenLastCalledWith({ projectId: 'p1', repo: 'other/lib', number: 5 }),
    );
  });

  it('lists the ones the user already reviewed', async () => {
    const { user } = renderTab();
    await screen.findByRole('option', { name: /Add the login page/ });
    await user.click(screen.getByRole('button', { name: /You reviewed/ }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ filter: 'reviewed' })),
    );
  });

  it('searches after the user stops typing', async () => {
    const { user } = renderTab();
    await screen.findByRole('option', { name: /Add the login page/ });
    await user.type(screen.getByRole('searchbox', { name: 'Search review requests' }), 'login');
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'login' })),
    );
  });

  it('has a calm empty state that offers every repository', async () => {
    list.mockResolvedValue(ok([]));
    const { user } = renderTab();
    expect(await screen.findByText('Nobody is waiting on you')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Look in all repositories' }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ scope: 'all' })),
    );
    expect(detail).not.toHaveBeenCalled();
  });

  it('explains a signed-out GitHub CLI', async () => {
    list.mockResolvedValue({
      ok: false,
      cliAvailable: true,
      authenticated: false,
      onGithub: true,
      error: 'Not signed in',
    });
    renderTab();
    expect(await screen.findByText('Sign in to GitHub')).toBeInTheDocument();
  });

  it('shows a review that is running on its row', async () => {
    useReviewRequestsStore.setState({
      drafts: {
        'acme/app#22': {
          phase: 'running',
          requestId: 'r1',
          startedAt: Date.now(),
          commitId: 'abc1234',
          cliName: null,
          summary: '',
          unstructured: false,
          findings: [],
          decisions: {},
          event: 'COMMENT',
        },
      },
    });
    renderTab();
    const row = await screen.findByRole('option', { name: /Speed up the search/ });
    expect(within(row).getByText('AI reviewing')).toBeInTheDocument();
  });

  it('says on the row how far the triage got', async () => {
    const base = {
      requestId: null,
      startedAt: Date.now(),
      commitId: 'abc1234',
      cliName: 'Codex',
      summary: '',
      unstructured: false,
      event: 'COMMENT' as const,
      findings: [
        {
          id: 'f1',
          path: 'a.ts',
          line: 1,
          severity: 'major' as const,
          title: 'A',
          body: '',
          onDiff: true,
        },
        {
          id: 'f2',
          path: 'a.ts',
          line: 2,
          severity: 'nit' as const,
          title: 'B',
          body: '',
          onDiff: true,
        },
      ],
    };
    useReviewRequestsStore.setState({
      drafts: {
        'acme/app#21': { ...base, phase: 'ready', decisions: { f1: 'valid', f2: 'pending' } },
        'acme/app#22': { ...base, phase: 'ready', decisions: { f1: 'valid', f2: 'dismissed' } },
      },
    });
    renderTab();
    const first = await screen.findByRole('option', { name: /Add the login page/ });
    expect(within(first).getByText('1 to triage')).toBeInTheDocument();
    const second = screen.getByRole('option', { name: /Speed up the search/ });
    expect(within(second).getByText('Ready to post')).toBeInTheDocument();
  });
});

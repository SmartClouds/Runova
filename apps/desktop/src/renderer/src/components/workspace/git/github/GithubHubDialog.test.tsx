import type { WorkspaceGitState } from '@shared/apiTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveConfirm, useConfirmStore } from '@/stores/confirmStore';
import { useGithubHubStore } from '@/stores/githubHubStore';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { GithubHubDialog, type GithubHubTab } from './GithubHubDialog';
import {
  change,
  gitState,
  notification,
  ok,
  overview,
  pipelines,
  project,
  prStatus,
  reviewItem,
  stash,
  worktree,
} from './testing/fixtures';

/**
 * The GitHub view as a whole: the header, the rail of sections with their counts, moving between
 * sections, and what it says when there is nothing it can read. Each section's own content is
 * covered by its own test.
 */

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}));

const openExternal = vi.fn();
const onOpenChange = vi.fn();
const onRetry = vi.fn();
const overviewRead = vi.fn();
const sync = vi.fn();
const abortOperation = vi.fn();
const stashList = vi.fn();
const gitFetch = vi.fn();

function renderDialog(
  options: {
    initialTab?: GithubHubTab;
    pipelineState?: ReturnType<typeof pipelines>;
    state?: WorkspaceGitState;
  } = {},
) {
  const pipelineState = options.pipelineState ?? pipelines();
  const state = options.state ?? gitState();
  const result = renderWithProviders(
    <GithubHubDialog
      project={project}
      open
      onOpenChange={onOpenChange}
      initialTab={options.initialTab ?? 'overview'}
      gitState={state}
      status={prStatus()}
      loading={false}
      fetching={false}
      onRetry={onRetry}
      pipelines={pipelineState}
    />,
    {
      bridge: {
        'github.overview': overviewRead,
        'github.pullRequests': ok([]),
        'github.reviewRequests': ok([reviewItem(), reviewItem({ number: 22 })]),
        'github.issues': ok([]),
        'github.releases': ok([]),
        'git.githubNotifications': {
          ok: true,
          cliAvailable: true,
          authenticated: true,
          notifications: [
            notification({ id: '1' }),
            notification({ id: '2', repo: 'acme/app' }),
            notification({ id: '3', repo: 'other/repo' }),
          ],
        },
        'shell.openExternal': openExternal,
        'settings.get': { reviewCommands: [] },
        'git.workspaceState': state,
        'git.stashList': stashList,
        'git.sync': sync,
        'git.fetch': gitFetch,
        'git.abortOperation': abortOperation,
        'worktrees.list': [worktree('wt-1', 'feat-a')],
        'projects.list': [project],
      },
    },
  );
  return { ...result, pipelineState };
}

beforeEach(() => {
  vi.clearAllMocks();
  overviewRead.mockResolvedValue(ok(overview));
  sync.mockResolvedValue({ ok: true, message: '' });
  gitFetch.mockResolvedValue({ ok: true, message: '' });
  abortOperation.mockResolvedValue({ ok: true, message: 'Aborted.' });
  stashList.mockResolvedValue([stash(0), stash(1)]);
  resolveConfirm(false);
  useGithubHubStore.getState().setMaximized(false);
});

describe('GithubHubDialog', () => {
  it('is a dialog named GitHub that shows the repository it is about', async () => {
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'GitHub' });
    expect(within(dialog).getByText('acme/app', { selector: 'header *' })).toBeInTheDocument();
    expect(await within(dialog).findByText('Public')).toBeInTheDocument();
  });

  it('lists every section in a rail, with the counts that need a look', async () => {
    renderDialog();
    const rail = await screen.findByRole('tablist', { name: 'Sections' });
    const tabs = within(rail).getAllByRole('tab');
    expect(tabs.map((tab) => tab.getAttribute('data-value'))).toEqual([
      'changes',
      'branches',
      'worktrees',
      'stashes',
      'commits',
      'overview',
      'pullRequests',
      'reviews',
      'issues',
      'actions',
      'releases',
      'notifications',
    ]);
    expect(rail).toHaveAttribute('aria-orientation', 'vertical');
    await waitFor(() =>
      expect(within(rail).getByRole('tab', { name: /Pull requests/ })).toHaveTextContent('3'),
    );
    expect(within(rail).getByRole('tab', { name: /Issues/ })).toHaveTextContent('12');
    // Review requests waiting on the user in this repository.
    await waitFor(() =>
      expect(within(rail).getByRole('tab', { name: /Reviews/ })).toHaveTextContent('2'),
    );
    // Only this repository's unread notifications count.
    await waitFor(() =>
      expect(within(rail).getByRole('tab', { name: /Notifications/ })).toHaveTextContent('2'),
    );
    expect(within(rail).getByRole('tab', { name: /Actions/ })).toHaveAccessibleName(/failing/i);
  });

  it('groups the local sections above the GitHub ones', async () => {
    renderDialog();
    const rail = await screen.findByRole('tablist', { name: 'Sections' });
    const local = within(rail).getByRole('group', { name: 'Local' });
    const github = within(rail).getByRole('group', { name: 'GitHub' });
    expect(
      within(local)
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual([
      expect.stringContaining('Changes'),
      expect.stringContaining('Branches'),
      expect.stringContaining('Worktrees'),
      expect.stringContaining('Stashes'),
      expect.stringContaining('Commits'),
    ]);
    expect(within(github).getAllByRole('tab')[0]).toHaveTextContent('Overview');
    expect(local.compareDocumentPosition(github) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('counts what is waiting locally: changes, worktrees, stashes and unpushed commits', async () => {
    renderDialog({
      state: gitState({
        ahead: 3,
        staged: [change('a.ts')],
        unstaged: [change('b.ts'), change('c.ts')],
      }),
    });
    const rail = await screen.findByRole('tablist', { name: 'Sections' });
    expect(within(rail).getByRole('tab', { name: /Changes/ })).toHaveTextContent('3');
    expect(within(rail).getByRole('tab', { name: /Changes/ })).not.toHaveAccessibleName(
      /conflict/i,
    );
    expect(within(rail).getByRole('tab', { name: /Commits/ })).toHaveAccessibleName(/3 unpushed/);
    await waitFor(() =>
      expect(within(rail).getByRole('tab', { name: /Stashes/ })).toHaveTextContent('2'),
    );
    await waitFor(() =>
      expect(within(rail).getByRole('tab', { name: /Worktrees/ })).toHaveTextContent('1'),
    );
  });

  it('marks the changes count when files are in conflict', async () => {
    renderDialog({
      state: gitState({ operation: 'merge', conflicts: [change('a.ts', { conflict: 'UU' })] }),
    });
    const tab = await screen.findByRole('tab', { name: /Changes/ });
    expect(tab).toHaveAccessibleName(/1 conflict/);
  });

  it('walks from the last local section to the first GitHub one with the arrow keys', async () => {
    const { user } = renderDialog({ initialTab: 'commits' });
    const commits = await screen.findByRole('tab', { name: /Commits/ });
    commits.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('tab', { name: /Overview/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('opens on a local section when asked', async () => {
    renderDialog({ initialTab: 'changes' });
    expect(await screen.findByRole('tab', { name: /Changes/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('shows the branch with what is waiting to sync, and syncs from the header', async () => {
    const { user } = renderDialog({ state: gitState({ ahead: 2, behind: 1 }) });
    const header = (await screen.findByRole('dialog', { name: 'GitHub' })).querySelector(
      'header',
    ) as HTMLElement;
    expect(within(header).getByRole('button', { name: /feature/ })).toBeInTheDocument();
    await user.click(within(header).getByRole('button', { name: /^Sync/ }));
    await waitFor(() => expect(sync).toHaveBeenCalledWith('p1'));
  });

  it('goes to Branches from the branch in the header', async () => {
    const { user } = renderDialog();
    const header = (await screen.findByRole('dialog', { name: 'GitHub' })).querySelector(
      'header',
    ) as HTMLElement;
    await user.click(within(header).getByRole('button', { name: /feature/ }));
    expect(screen.getByRole('tab', { name: /Branches/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps a merge or rebase in progress in view, with a way to abort it', async () => {
    const { user } = renderDialog({ state: gitState({ operation: 'rebase' }) });
    const notice = await screen.findByRole('group', { name: 'rebase in progress' });
    await user.click(within(notice).getByRole('button', { name: 'Abort' }));
    await waitFor(() => expect(useConfirmStore.getState().open).toBe(true));
    expect(useConfirmStore.getState().title).toBe('Abort the rebase?');
    resolveConfirm(true);
    await waitFor(() => expect(abortOperation).toHaveBeenCalledWith('p1'));
  });

  it('refreshes the local state too, fetching from the remote first', async () => {
    const { user } = renderDialog();
    await waitFor(() => expect(stashList).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(gitFetch).toHaveBeenCalledWith('p1'));
    // Read again at once, and once more after the fetch has landed.
    await waitFor(() => expect(stashList.mock.calls.length).toBeGreaterThanOrEqual(3));
  });

  it('has one refresh button, not a second one for fetching', async () => {
    renderDialog({ state: gitState({ ahead: 2 }) });
    await screen.findByRole('dialog', { name: 'GitHub' });
    expect(screen.queryByRole('button', { name: /Fetch/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Push/ })).toBeInTheDocument();
  });

  it('opens on the section it was asked for', async () => {
    renderDialog({ initialTab: 'releases' });
    expect(await screen.findByRole('tab', { name: /Releases/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it("shows the panel's pipelines under Actions, failures first", async () => {
    renderDialog({ initialTab: 'actions' });
    const nav = await screen.findByRole('navigation', { name: 'Pipelines' });
    const names = within(nav)
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(names[0]).toContain('CD');
    expect(names[1]).toContain('Nightly');
  });

  it('moves between sections with the arrow keys', async () => {
    const { user } = renderDialog();
    const overviewTab = await screen.findByRole('tab', { name: /Overview/ });
    overviewTab.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('tab', { name: /Pull requests/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('opens the repository on GitHub from the header', async () => {
    const { user } = renderDialog();
    await user.click(await screen.findByRole('button', { name: 'Open acme/app on GitHub' }));
    expect(openExternal).toHaveBeenCalledWith('https://github.com/acme/app');
  });

  it('maximizes to fill the window from the header, and restores', async () => {
    const { user } = renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'GitHub' });
    expect(dialog).not.toHaveAttribute('data-maximized');

    await user.click(within(dialog).getByRole('button', { name: 'Maximize' }));
    expect(dialog).toHaveAttribute('data-maximized', 'true');
    expect(useGithubHubStore.getState().maximized).toBe(true);

    await user.click(within(dialog).getByRole('button', { name: 'Restore size' }));
    expect(dialog).not.toHaveAttribute('data-maximized');
    expect(useGithubHubStore.getState().maximized).toBe(false);
  });

  it('opens maximized when it was left maximized', async () => {
    useGithubHubStore.getState().setMaximized(true);
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'GitHub' });
    expect(dialog).toHaveAttribute('data-maximized', 'true');
    expect(within(dialog).getByRole('button', { name: 'Restore size' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('refreshes everything it shows from the header', async () => {
    const { user, pipelineState } = renderDialog();
    await screen.findByText('Agents that ship');
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(onRetry).toHaveBeenCalled();
    expect(pipelineState.refresh).toHaveBeenCalled();
    await waitFor(() => expect(overviewRead).toHaveBeenCalledTimes(2));
  });

  it('asks for the GitHub CLI when it is not installed', async () => {
    overviewRead.mockResolvedValue({
      ok: false,
      cliAvailable: false,
      authenticated: false,
      onGithub: true,
      error: 'GitHub CLI (gh) is not installed.',
    });
    renderDialog();
    expect(await screen.findByRole('button', { name: 'GitHub CLI' })).toBeInTheDocument();
  });

  it('asks to sign in when gh is signed out', async () => {
    overviewRead.mockResolvedValue({
      ok: false,
      cliAvailable: true,
      authenticated: false,
      onGithub: true,
      error: 'Not signed in',
    });
    renderDialog();
    expect(await screen.findByRole('button', { name: 'gh auth login' })).toBeInTheDocument();
  });

  it('says so when the project is not on GitHub', async () => {
    overviewRead.mockResolvedValue({
      ok: false,
      cliAvailable: true,
      authenticated: true,
      onGithub: false,
      error: 'not on GitHub',
    });
    renderDialog();
    expect(await screen.findByText('Not on GitHub or GitLab')).toBeInTheDocument();
  });

  it('offers a retry when GitHub fails', async () => {
    overviewRead.mockResolvedValueOnce({
      ok: false,
      cliAvailable: true,
      authenticated: true,
      onGithub: true,
      error: 'HTTP 502: Bad Gateway',
    });
    const { user } = renderDialog();
    expect(await screen.findByText('HTTP 502: Bad Gateway')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Try again/ }));
    expect(await screen.findByText('Agents that ship')).toBeInTheDocument();
  });
});

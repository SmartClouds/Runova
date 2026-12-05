import type { GitBranchHistory, GitStatus, WorkspaceGitState } from '@shared/apiTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveConfirm, useConfirmStore } from '@/stores/confirmStore';
import { useWorktreeDialogStore } from '@/stores/worktreeDialogStore';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { BranchesTab } from './BranchesTab';
import { branch, commit, gitState, project } from './testing/fixtures';

/**
 * The Branches section of the GitHub view: the branch list on the left, and on the right what
 * the picked branch holds and what can be done with it. Picking a branch only shows it; checking
 * out is a button of its own.
 */

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
  Toaster: () => null,
}));
const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', async (original) => ({
  ...(await original<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

const checkoutBranch = vi.fn();
const deleteBranch = vi.fn();
const branchHistory = vi.fn();
const openExternal = vi.fn();
const onLeave = vi.fn();

const branches = [
  branch('feature'),
  branch('master'),
  branch('spike', { remote: false }),
  branch('old-work', { local: false }),
];

function history(name: string): GitBranchHistory {
  return {
    branch: name,
    commits: [commit(1, { subject: `Latest on ${name}` }), commit(2, { tags: ['v1.0.0'] })],
    activity: [
      { date: '2026-12-03', count: 0 },
      { date: '2026-12-04', count: 2 },
    ],
  };
}

function Harness({ state }: { state: WorkspaceGitState }): React.JSX.Element {
  const [creating, setCreating] = useState(false);
  return (
    <BranchesTab
      project={project}
      state={state}
      creating={creating}
      onCreatingChange={setCreating}
      onLeave={onLeave}
    />
  );
}

function renderTab(state: WorkspaceGitState = gitState()) {
  return renderWithProviders(<Harness state={state} />, {
    bridge: {
      'git.status': { branches, defaultBranch: 'master' } as unknown as GitStatus,
      'git.branchHistory': branchHistory,
      'git.checkoutBranch': checkoutBranch,
      'git.deleteBranch': deleteBranch,
      'git.detectRemote': async () => 'https://github.com/acme/app',
      'shell.openExternal': openExternal,
      'worktrees.list': [],
      'projects.list': [project],
    },
  });
}

/** Waits for the next question and answers it. */
async function answer(yes: boolean, title: RegExp): Promise<void> {
  await waitFor(() => expect(useConfirmStore.getState().open).toBe(true));
  expect(useConfirmStore.getState().title).toMatch(title);
  resolveConfirm(yes);
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveConfirm(false);
  useWorktreeDialogStore.setState({ create: null, remove: null });
  branchHistory.mockImplementation(async (_id: string, name: string) => history(name));
  checkoutBranch.mockResolvedValue({ ok: true, message: '' });
});

function details(): HTMLElement {
  return screen.getByRole('region', { name: /^Branch / });
}

describe('BranchesTab', () => {
  it('starts on the current branch, with its history and activity', async () => {
    renderTab();
    expect(await screen.findByRole('region', { name: 'Branch feature' })).toBeInTheDocument();
    expect(within(details()).getByText('Current')).toBeInTheDocument();
    expect(await within(details()).findByText('Latest on feature')).toBeInTheDocument();
    expect(within(details()).getByText('v1.0.0')).toBeInTheDocument();
    expect(within(details()).getByText('2 commits in 12 weeks')).toBeInTheDocument();
    expect(within(details()).getByText('origin/feature')).toBeInTheDocument();
    expect(within(details()).getByText('Up to date')).toBeInTheDocument();
  });

  it('shows a branch when it is clicked, without checking it out', async () => {
    const { user } = renderTab();
    const list = await screen.findByRole('list', { name: 'Branches' });
    await user.click(within(list).getByRole('button', { name: /spike/ }));

    expect(await screen.findByRole('region', { name: 'Branch spike' })).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: /spike/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(await within(details()).findByText('Latest on spike')).toBeInTheDocument();
    expect(within(details()).getByText('Local only')).toBeInTheDocument();
    // Long enough for the panel's double-click wait to have run out.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(checkoutBranch).not.toHaveBeenCalled();
  });

  it('checks the picked branch out from its details', async () => {
    const { user } = renderTab();
    const list = await screen.findByRole('list', { name: 'Branches' });
    await user.click(within(list).getByRole('button', { name: /master/ }));
    await user.click(await within(details()).findByRole('button', { name: 'Check out master' }));
    await waitFor(() => expect(checkoutBranch).toHaveBeenCalledWith('p1', 'master'));
  });

  it('has nothing to check out on the current branch', async () => {
    renderTab();
    await screen.findByRole('region', { name: 'Branch feature' });
    expect(within(details()).queryByRole('button', { name: /^Check out/ })).toBeNull();
    expect(within(details()).queryByRole('button', { name: /^Delete/ })).toBeNull();
  });

  it('opens a new worktree on the picked branch', async () => {
    const { user } = renderTab();
    const list = await screen.findByRole('list', { name: 'Branches' });
    await user.click(within(list).getByRole('button', { name: /spike/ }));
    await user.click(
      await within(details()).findByRole('button', { name: 'Open spike in a new worktree' }),
    );
    expect(useWorktreeDialogStore.getState().create).toMatchObject({
      projectId: 'p1',
      branch: 'spike',
    });
  });

  it('opens a branch that is on the remote on GitHub', async () => {
    const { user } = renderTab();
    await screen.findByRole('region', { name: 'Branch feature' });
    await user.click(within(details()).getByRole('button', { name: 'Open feature on GitHub' }));
    await waitFor(() =>
      expect(openExternal).toHaveBeenCalledWith('https://github.com/acme/app/tree/feature'),
    );
  });

  it('deletes an unmerged branch only after asking twice', async () => {
    deleteBranch
      .mockResolvedValueOnce({ ok: false, reason: 'unmerged', message: 'not fully merged' })
      .mockResolvedValueOnce({ ok: true, message: 'Deleted.' });
    const { user } = renderTab();
    const list = await screen.findByRole('list', { name: 'Branches' });
    await user.click(within(list).getByRole('button', { name: /spike/ }));
    await user.click(await within(details()).findByRole('button', { name: 'Delete spike' }));
    await answer(true, /^Delete spike\?$/);
    await answer(true, /is not merged/);
    await waitFor(() =>
      expect(deleteBranch).toHaveBeenLastCalledWith({
        projectId: 'p1',
        branchName: 'spike',
        force: true,
      }),
    );
  });

  it('opens the new branch form from the heading', async () => {
    const { user } = renderTab();
    await screen.findByRole('region', { name: 'Branch feature' });
    await user.click(screen.getByRole('button', { name: 'New branch' }));
    expect(screen.getByRole('textbox', { name: 'New branch name' })).toHaveFocus();
  });
});

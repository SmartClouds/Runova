import type { WorktreeInfo } from '@runova/core';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorktreeDialogStore } from '@/stores/worktreeDialogStore';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { project, worktree } from './testing/fixtures';
import { WorktreesTab } from './WorktreesTab';

/**
 * The Worktrees section of the GitHub view: every worktree on the left, and the picked one's
 * state and actions on the right. Anything that opens a workspace closes the dialog first.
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

const onLeave = vi.fn();

const worktrees = [
  worktree('wt-1', 'feat-a', {
    status: { changes: 3, ahead: 2, behind: 1, merged: false, unpushed: null },
  }),
  worktree('wt-2', 'feat-b', { createdByApp: false }),
];

function renderTab(list: WorktreeInfo[] = worktrees) {
  return renderWithProviders(<WorktreesTab project={project} onLeave={onLeave} />, {
    bridge: { 'worktrees.list': list, 'projects.list': [project] },
  });
}

function details(): HTMLElement {
  return screen.getByRole('region', { name: /^Worktree / });
}

beforeEach(() => {
  vi.clearAllMocks();
  useWorktreeDialogStore.setState({ create: null, remove: null });
});

describe('WorktreesTab', () => {
  it('shows the first worktree with where it stands against its base', async () => {
    renderTab();
    expect(await screen.findByRole('region', { name: 'Worktree feat-a' })).toBeInTheDocument();
    const stats = within(details()).getByRole('list', { name: 'Where feat-a stands' });
    expect(within(stats).getByText('Uncommitted').parentElement).toHaveTextContent('3');
    expect(within(stats).getByText('Ahead of master').parentElement).toHaveTextContent('2');
    expect(within(stats).getByText('Behind master').parentElement).toHaveTextContent('1');
    expect(within(details()).getByText(worktrees[0]?.path ?? '')).toBeInTheDocument();
  });

  it('shows a worktree when it is clicked, without leaving', async () => {
    const { user } = renderTab();
    const list = await screen.findByRole('list', { name: 'Worktrees' });
    await user.click(within(list).getByRole('button', { name: 'feat-b' }));
    expect(screen.getByRole('region', { name: 'Worktree feat-b' })).toBeInTheDocument();
    expect(within(details()).getByText('Added outside Runova')).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('closes the dialog and opens the workspace of the picked worktree', async () => {
    const { user } = renderTab();
    await screen.findByRole('region', { name: 'Worktree feat-a' });
    await user.click(within(details()).getByRole('button', { name: 'Open workspace' }));
    expect(onLeave).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(expect.stringContaining('/workspace/'));
  });

  it('asks before removing a worktree', async () => {
    const { user } = renderTab();
    await screen.findByRole('region', { name: 'Worktree feat-a' });
    await user.click(within(details()).getByRole('button', { name: /Remove worktree/ }));
    expect(useWorktreeDialogStore.getState().remove).toEqual({
      projectId: 'p1',
      worktreeId: 'wt-1',
    });
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('starts a new worktree from the heading', async () => {
    const { user } = renderTab();
    await screen.findByRole('region', { name: 'Worktree feat-a' });
    await user.click(screen.getByRole('button', { name: 'New worktree' }));
    expect(useWorktreeDialogStore.getState().create).toEqual({ projectId: 'p1' });
  });

  it('explains worktrees once, across the whole section, when there are none', async () => {
    const { user } = renderTab([]);
    expect(await screen.findAllByText('No worktrees yet')).toHaveLength(1);
    expect(screen.queryByRole('region', { name: /^Worktree / })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'New worktree' }));
    expect(useWorktreeDialogStore.getState().create).toEqual({ projectId: 'p1' });
  });
});

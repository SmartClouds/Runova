import type { GitStashEntry, WorkspaceGitState } from '@shared/apiTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveConfirm, useConfirmStore } from '@/stores/confirmStore';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { useGitActions } from '../useWorkspaceGit';
import { StashesTab } from './StashesTab';
import { change, gitState, project, stash } from './testing/fixtures';

/**
 * The Stashes section of the GitHub view: every stash on the left, and on the right the files
 * the picked one holds, with the diff of the file picked among them.
 */

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
  Toaster: () => null,
}));
vi.mock('@/components/editor/MonacoDiffEditor', () => ({
  MonacoDiffEditor: ({ modified }: { modified: string }) => (
    <div data-testid="monaco-diff">{modified}</div>
  ),
  languageFor: () => 'plaintext',
}));

const UNTRACKED = 'f'.repeat(40);
const stashes = [
  stash(0, { message: 'On feature: half done login', untrackedHash: UNTRACKED }),
  stash(1, { message: 'WIP on feature: abc1234 Older work' }),
];

const commitFiles = vi.fn();
const commitFileDiff = vi.fn();
const stashPop = vi.fn();
const stashApply = vi.fn();
const stashDrop = vi.fn();

function Harness({ state }: { state: WorkspaceGitState }): React.JSX.Element {
  const actions = useGitActions(project.id);
  return <StashesTab project={project} state={state} actions={actions} />;
}

function renderTab(list: GitStashEntry[] = stashes) {
  const state = gitState({ unstaged: [change('src/a.ts')] });
  return renderWithProviders(<Harness state={state} />, {
    bridge: {
      'git.workspaceState': state,
      'git.stashList': list,
      'git.commitFiles': commitFiles,
      'git.commitFileDiff': commitFileDiff,
      'git.stashPop': stashPop,
      'git.stashApply': stashApply,
      'git.stashDrop': stashDrop,
    },
  });
}

function details(): HTMLElement {
  return screen.getByRole('region', { name: /^Stash / });
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveConfirm(false);
  commitFiles.mockImplementation(async (_id: string, hash: string) =>
    hash === UNTRACKED
      ? [change('notes.md', { status: 'A' })]
      : hash === stashes[0]?.hash
        ? [change('src/login.ts'), change('src/form.ts')]
        : [change('src/old.ts')],
  );
  commitFileDiff.mockImplementation(async (_id: string, hash: string, path: string) => ({
    path,
    original: '',
    modified: `${hash.slice(0, 1)} ${path}`,
    binary: false,
    tooLarge: false,
  }));
  for (const fn of [stashPop, stashApply, stashDrop])
    fn.mockResolvedValue({ ok: true, message: 'Done.' });
});

describe('StashesTab', () => {
  it('shows the newest stash with its files and the first file’s diff', async () => {
    renderTab();
    expect(await screen.findByRole('region', { name: 'Stash stash@{0}' })).toBeInTheDocument();
    expect(within(details()).getByRole('heading', { name: 'half done login' })).toBeInTheDocument();
    const files = await within(details()).findByRole('list', { name: 'Files in stash@{0}' });
    expect(within(files).getByRole('button', { name: /login\.ts/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(await screen.findByTestId('monaco-diff')).toHaveTextContent('0 src/login.ts');
  });

  it('lists the untracked files a stash took along on their own', async () => {
    renderTab();
    const untracked = await screen.findByRole('list', { name: 'Untracked files in stash@{0}' });
    expect(within(untracked).getByRole('button', { name: /notes\.md/ })).toBeInTheDocument();
    expect(commitFiles).toHaveBeenCalledWith('p1', UNTRACKED);
  });

  it('shows the diff of the file picked in a stash', async () => {
    const { user } = renderTab();
    await user.click(await screen.findByRole('button', { name: /form\.ts/ }));
    await waitFor(() =>
      expect(screen.getByTestId('monaco-diff')).toHaveTextContent('0 src/form.ts'),
    );
  });

  it('switches to another stash when it is clicked', async () => {
    const { user } = renderTab();
    const list = await screen.findByRole('list', { name: 'Stashes' });
    await user.click(within(list).getByRole('button', { name: /Older work/ }));
    expect(await screen.findByRole('region', { name: 'Stash stash@{1}' })).toBeInTheDocument();
    expect(await within(details()).findByRole('button', { name: /old\.ts/ })).toBeInTheDocument();
  });

  it('pops and applies the picked stash', async () => {
    const { user } = renderTab();
    await screen.findByRole('region', { name: 'Stash stash@{0}' });
    await user.click(within(details()).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(stashApply).toHaveBeenCalledWith('p1', 'stash@{0}'));
    await user.click(within(details()).getByRole('button', { name: 'Pop' }));
    await waitFor(() => expect(stashPop).toHaveBeenCalledWith('p1', 'stash@{0}'));
  });

  it('asks before dropping a stash', async () => {
    const { user } = renderTab();
    await screen.findByRole('region', { name: 'Stash stash@{0}' });
    await user.click(within(details()).getByRole('button', { name: 'Drop' }));
    await waitFor(() => expect(useConfirmStore.getState().open).toBe(true));
    expect(useConfirmStore.getState().title).toBe('Drop stash@{0}?');
    resolveConfirm(true);
    await waitFor(() => expect(stashDrop).toHaveBeenCalledWith('p1', 'stash@{0}'));
  });

  it('explains stashing when there is nothing stashed', async () => {
    renderTab([]);
    expect(await screen.findByText('Nothing stashed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stash changes…' })).toBeInTheDocument();
  });
});

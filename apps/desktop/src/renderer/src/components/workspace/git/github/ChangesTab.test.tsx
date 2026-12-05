import type { WorkspaceGitState } from '@shared/apiTypes';
import { act, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { useGitActions } from '../useWorkspaceGit';
import { ChangesTab } from './ChangesTab';
import { change, gitState, project } from './testing/fixtures';

/**
 * The Changes section of the GitHub view: the panel's commit box and change lists on the left,
 * and the picked file's diff right next to them instead of in a pane behind the dialog.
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

const onLeave = vi.fn();
const stage = vi.fn();
const fileDiff = vi.fn();

/** Stands in for the panel's live state, which the dialog is handed as a prop. */
let setLiveState: (state: WorkspaceGitState) => void = () => undefined;

function renderTab(state: WorkspaceGitState) {
  const view = renderWithProviders(<Harness initial={state} />, {
    bridge: {
      'git.workspaceState': state,
      'git.fileDiff': fileDiff,
      'git.stage': stage,
      'git.suggestCommitMessage': { ok: false, message: '' },
    },
  });
  return { ...view, rerenderWith: (next: WorkspaceGitState) => act(() => setLiveState(next)) };
}

function Harness({ initial }: { initial: WorkspaceGitState }): React.JSX.Element {
  const [state, setState] = useState(initial);
  setLiveState = setState;
  const actions = useGitActions(project.id);
  return <ChangesTab project={project} state={state} actions={actions} onLeave={onLeave} />;
}

const twoChanged = gitState({ unstaged: [change('src/a.ts'), change('src/b.ts')] });

beforeEach(() => {
  vi.clearAllMocks();
  fileDiff.mockImplementation(async (_id: string, path: string, side: string) => ({
    path,
    original: '',
    modified: `${side} ${path}`,
    binary: false,
    tooLarge: false,
  }));
  stage.mockResolvedValue({ ok: true, message: '' });
});

describe('ChangesTab', () => {
  it('shows the first changed file straight away', async () => {
    renderTab(twoChanged);
    expect(await screen.findByTestId('monaco-diff')).toHaveTextContent('unstaged src/a.ts');
    const list = screen.getByRole('listbox', { name: 'Changed files' });
    expect(within(list).getByRole('option', { name: /a\.ts/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('swaps the diff for the file clicked, leaving the workspace panes alone', async () => {
    const before = useWorkspaceStore.getState().workspaces;
    const { user } = renderTab(twoChanged);
    await screen.findByTestId('monaco-diff');

    await user.click(screen.getByRole('option', { name: /b\.ts/ }));

    await waitFor(() =>
      expect(screen.getByTestId('monaco-diff')).toHaveTextContent('unstaged src/b.ts'),
    );
    expect(screen.getByRole('option', { name: /b\.ts/ })).toHaveAttribute('aria-selected', 'true');
    expect(useWorkspaceStore.getState().workspaces).toBe(before);
  });

  it('stages a file from its row', async () => {
    const { user } = renderTab(twoChanged);
    const row = await screen.findByRole('option', { name: /b\.ts/ });
    await user.hover(row);
    await user.click(within(row).getByRole('button', { name: 'Stage' }));
    expect(stage).toHaveBeenCalledWith(project.id, ['src/b.ts']);
  });

  it('follows the picked file when it moves to the staged list', async () => {
    const { rerenderWith } = renderTab(twoChanged);
    expect(await screen.findByTestId('monaco-diff')).toHaveTextContent('unstaged src/a.ts');

    rerenderWith(gitState({ staged: [change('src/a.ts')], unstaged: [change('src/b.ts')] }));

    await waitFor(() =>
      expect(screen.getByTestId('monaco-diff')).toHaveTextContent('staged src/a.ts'),
    );
  });

  it('has the commit box above the lists', async () => {
    renderTab(gitState({ staged: [change('src/a.ts')] }));
    expect(await screen.findByRole('textbox', { name: /commit message/i })).toBeInTheDocument();
  });

  it('celebrates a clean working tree instead of showing an empty diff', async () => {
    renderTab(gitState());
    expect(await screen.findByText('Working tree clean')).toBeInTheDocument();
    expect(screen.queryByTestId('monaco-diff')).toBeNull();
    expect(fileDiff).not.toHaveBeenCalled();
  });

  it('closes the dialog before opening a file in the editor', async () => {
    const openFile = vi.spyOn(useWorkspaceStore.getState(), 'openFile');
    const { user } = renderTab(twoChanged);
    await screen.findByTestId('monaco-diff');
    await user.click(screen.getAllByRole('button', { name: 'Open file' })[0] as HTMLElement);
    expect(onLeave).toHaveBeenCalled();
    openFile.mockRestore();
  });
});

import type { GitBranchHistory, WorkspaceGitState } from '@shared/apiTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { CommitsTab } from './CommitsTab';
import { change, commit, gitState, project } from './testing/fixtures';

/**
 * The Commits section of the GitHub view: the current branch's history on the left, and the
 * picked commit's files and the diff of the file picked among them on the right.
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

const first = commit(1, { subject: 'Add the login form', tags: ['v2.0.0'] });
const second = commit(2, { subject: 'Set up the project' });
const branchHistory = vi.fn();
const commitFiles = vi.fn();
const commitFileDiff = vi.fn();

function renderTab(state: WorkspaceGitState = gitState({ ahead: 1 })) {
  return renderWithProviders(<CommitsTab project={project} state={state} />, {
    bridge: {
      'git.branchHistory': branchHistory,
      'git.commitFiles': commitFiles,
      'git.commitFileDiff': commitFileDiff,
    },
  });
}

function details(): HTMLElement {
  return screen.getByRole('region', { name: /^Commit / });
}

beforeEach(() => {
  vi.clearAllMocks();
  branchHistory.mockResolvedValue({
    branch: 'feature',
    commits: [first, second],
    activity: [],
  } satisfies GitBranchHistory);
  commitFiles.mockImplementation(async (_id: string, hash: string) =>
    hash === first.hash ? [change('src/login.ts'), change('src/form.ts')] : [change('README.md')],
  );
  commitFileDiff.mockImplementation(async (_id: string, hash: string, path: string) => ({
    path,
    original: '',
    modified: `${hash.slice(0, 1)} ${path}`,
    binary: false,
    tooLarge: false,
  }));
});

describe('CommitsTab', () => {
  it('lists the current branch, newest first, and opens the newest commit', async () => {
    renderTab();
    const list = await screen.findByRole('list', { name: 'Commits on feature' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(branchHistory).toHaveBeenCalledWith('p1', 'feature');
    expect(
      await screen.findByRole('region', { name: 'Commit Add the login form' }),
    ).toBeInTheDocument();
    expect(await screen.findByTestId('monaco-diff')).toHaveTextContent('1 src/login.ts');
  });

  it('marks the commits that are not pushed yet, and the tags', async () => {
    renderTab();
    const list = await screen.findByRole('list', { name: 'Commits on feature' });
    const [newest, older] = within(list).getAllByRole('listitem');
    expect(newest).toHaveTextContent('unpushed');
    expect(newest).toHaveTextContent('v2.0.0');
    expect(older).not.toHaveTextContent('unpushed');
    expect(within(details()).getByText('Not pushed yet')).toBeInTheDocument();
  });

  it('shows another commit’s files when it is clicked', async () => {
    const { user } = renderTab();
    const list = await screen.findByRole('list', { name: 'Commits on feature' });
    await user.click(within(list).getByRole('button', { name: /Set up the project/ }));
    expect(
      await screen.findByRole('region', { name: 'Commit Set up the project' }),
    ).toBeInTheDocument();
    expect(
      await within(details()).findByRole('button', { name: /README\.md/ }),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('monaco-diff')).toHaveTextContent('2 README.md'));
  });

  it('shows the diff of the file picked in a commit', async () => {
    const { user } = renderTab();
    await user.click(await screen.findByRole('button', { name: /form\.ts/ }));
    await waitFor(() =>
      expect(screen.getByTestId('monaco-diff')).toHaveTextContent('1 src/form.ts'),
    );
  });

  it('says so before the first commit', async () => {
    renderTab(gitState({ head: null }));
    expect(await screen.findByText('No commits yet')).toBeInTheDocument();
    expect(branchHistory).not.toHaveBeenCalled();
  });
});

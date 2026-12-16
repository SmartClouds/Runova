import type { Project } from '@runova/core';
import type { PullRequestStatus, WorkspaceGitState } from '@shared/apiTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useGithubHubStore } from '@/stores/githubHubStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { renderWithProviders } from '../../../../../test/renderer/renderWithProviders';
import { GitPanel } from './GitPanel';
import { ok, overview } from './github/testing/fixtures';

/** The GitHub view as it is reached from the panel: one button in the branch bar. */

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
  Toaster: () => null,
}));

const project = { id: 'p1', name: 'App', folderPath: 'E:\\work\\app', cliId: 'claude' } as Project;

const prStatus: PullRequestStatus = {
  cliAvailable: true,
  authenticated: true,
  github: { owner: 'acme', repo: 'app' },
  branch: 'feature',
  defaultBranch: 'master',
  onDefaultBranch: false,
  ahead: 0,
  hasUpstream: true,
  dirty: false,
  pr: null,
};

function gitState(overrides: Partial<WorkspaceGitState> = {}): WorkspaceGitState {
  return {
    isRepo: true,
    branch: 'feature',
    detached: false,
    head: 'abc1234',
    upstream: 'origin/feature',
    ahead: 0,
    behind: 0,
    hasRemote: true,
    operation: null,
    conflicts: [],
    staged: [],
    unstaged: [],
    untracked: [],
    untrackedTruncated: false,
    tagsSignature: '',
    projectPrefix: '',
    ...overrides,
  } as WorkspaceGitState;
}

const pipelineStatus = vi.fn();

function renderPanel(state: WorkspaceGitState = gitState(), shown: Project = project) {
  return renderWithProviders(<GitPanel project={shown} visible />, {
    bridge: {
      'git.workspaceState': state,
      'git.fetch': { ok: true, message: '' },
      'git.status': { branches: [], defaultBranch: 'master' },
      'pullRequests.status': prStatus,
      'settings.get': { reviewCommands: [] },
      'pipelines.status': pipelineStatus,
      'github.overview': ok(overview),
      'github.releases': ok([]),
      'shell.openExternal': vi.fn(),
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useGithubHubStore.setState({ lastTabs: {} });
  useWorkspaceStore.getState().setSourceSectionOpen('pipelines', false);
  pipelineStatus.mockResolvedValue({
    projectId: 'p1',
    cliAvailable: true,
    authenticated: true,
    github: { owner: 'acme', repo: 'app' },
    workflows: [],
    runsByWorkflowId: {},
  });
});

describe('GitPanel GitHub view', () => {
  it('opens from the branch bar on the overview', async () => {
    const { user } = renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Open the GitHub view' }));
    const dialog = await screen.findByRole('dialog', { name: 'GitHub' });
    expect(within(dialog).getByRole('tab', { name: /Overview/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await within(dialog).findByText('Agents that ship')).toBeInTheDocument();
  });

  it('reads the pipelines while it is open, even with the Pipelines section folded', async () => {
    const { user } = renderPanel();
    await screen.findByRole('button', { name: 'Open the GitHub view' });
    expect(pipelineStatus).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Open the GitHub view' }));
    await screen.findByRole('dialog', { name: 'GitHub' });
    await waitFor(() => expect(pipelineStatus).toHaveBeenCalled());
  });

  it('speaks GitLab as soon as the remote says so, before the merge request is read', async () => {
    renderWithProviders(<GitPanel project={project} visible />, {
      bridge: {
        'git.workspaceState': gitState(),
        'git.fetch': { ok: true, message: '' },
        'git.status': { branches: [], defaultBranch: 'master' },
        // Never answers, the way a slow server leaves it.
        'pullRequests.status': () => new Promise(() => undefined),
        'gitlab.projectHost': {
          forge: {
            kind: 'gitlab',
            key: 'gitlab:git.acme.dev/team/app',
            label: 'team/app',
            url: 'https://git.acme.dev/team/app',
            host: 'git.acme.dev',
            baseUrl: 'https://git.acme.dev',
          },
        },
        'settings.get': { reviewCommands: [] },
        'pipelines.status': pipelineStatus,
      },
    });
    const open = await screen.findByRole('button', { name: 'Open the GitLab view' });
    expect(open.querySelector('[data-mark="gitlab"]')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Open the GitHub view' })).toBeNull();
    expect(screen.getByRole('button', { name: /Merge request/i })).toBeInTheDocument();
  });

  it('has no button when there is no remote to go to', async () => {
    renderPanel(gitState({ hasRemote: false, upstream: null }));
    await screen.findByRole('button', { name: 'feature' });
    expect(screen.queryByRole('button', { name: 'Open the GitHub view' })).toBeNull();
  });

  it('leaves the line totals toggle out of the branch bar', async () => {
    renderPanel();
    await screen.findByRole('button', { name: 'Open the GitHub view' });
    expect(screen.queryByRole('button', { name: /line totals/ })).toBeNull();
  });
});

describe('GitPanel GitHub view, opened again', () => {
  type User = ReturnType<typeof renderPanel>['user'];

  async function openView(user: User): Promise<HTMLElement> {
    await user.click(await screen.findByRole('button', { name: 'Open the GitHub view' }));
    return screen.findByRole('dialog', { name: 'GitHub' });
  }

  async function leaveOnReleases(user: User): Promise<void> {
    const dialog = await openView(user);
    await user.click(within(dialog).getByRole('tab', { name: /Releases/ }));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'GitHub' })).toBeNull());
  }

  function expectSelected(dialog: HTMLElement, name: RegExp): void {
    expect(within(dialog).getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
  }

  it('comes back to the section it was left on', async () => {
    const { user } = renderPanel();
    await leaveOnReleases(user);
    expectSelected(await openView(user), /Releases/);
  });

  it('keeps a section for each project', async () => {
    const first = renderPanel();
    await leaveOnReleases(first.user);
    first.unmount();

    const other = renderPanel(gitState(), { ...project, id: 'p2' });
    expectSelected(await openView(other.user), /Overview/);
    other.unmount();

    const again = renderPanel();
    expectSelected(await openView(again.user), /Releases/);
  });

  it("shares the project's section with its worktrees", async () => {
    const main = renderPanel();
    await leaveOnReleases(main.user);
    main.unmount();

    const worktree = renderPanel(gitState(), { ...project, id: 'p1~wt-1' });
    expectSelected(await openView(worktree.user), /Releases/);
  });

  it('still opens the section asked for from its header', async () => {
    useWorkspaceStore.getState().setSourceSectionOpen('changes', true);
    const { user } = renderPanel();
    await leaveOnReleases(user);
    await user.click(screen.getByRole('button', { name: 'Open Changes in a larger view' }));
    expectSelected(await screen.findByRole('dialog', { name: 'GitHub' }), /Changes/);
  });
});

describe('GitPanel local sections in the GitHub view', () => {
  const sections = [
    ['Changes', 'changes'],
    ['Stashes', 'stashes'],
    ['Branches', 'branches'],
    ['Worktrees', 'worktrees'],
    ['Commits', 'commits'],
  ] as const;

  beforeEach(() => {
    for (const [, id] of sections) useWorkspaceStore.getState().setSourceSectionOpen(id, true);
  });

  it.each(sections)('opens %s in the larger view from its header', async (title) => {
    const { user } = renderPanel(gitState({ unstaged: [{ path: 'a.ts', status: 'M' }] }));
    await user.click(await screen.findByRole('button', { name: `Open ${title} in a larger view` }));
    const dialog = await screen.findByRole('dialog', { name: 'GitHub' });
    expect(within(dialog).getByRole('tab', { name: new RegExp(title) })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('has no larger view without a remote', async () => {
    renderPanel(gitState({ hasRemote: false, upstream: null }));
    await screen.findByRole('button', { name: 'feature' });
    expect(screen.queryByRole('button', { name: 'Open Changes in a larger view' })).toBeNull();
  });
});

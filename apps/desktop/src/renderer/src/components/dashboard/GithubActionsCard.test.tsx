import type { GithubActionsHistoryItem } from '@shared/apiTypes';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { GithubActionsCard } from './GithubActionsCard';

/** The dashboard's pipelines card names the host the runs come from, or neither for a mix. */

function run(repo: string, id: number): GithubActionsHistoryItem {
  return {
    id,
    projectId: `p${id}`,
    projectName: `Project ${id}`,
    repo,
    workflowName: repo.startsWith('gitlab:') ? 'Pipeline' : 'CI',
    displayTitle: `Change ${id}`,
    runNumber: id,
    headBranch: 'main',
    status: 'completed',
    conclusion: 'success',
    htmlUrl: `https://example.test/${id}`,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:04:00.000Z',
  };
}

function activity(runs: GithubActionsHistoryItem[]) {
  return {
    ok: true,
    cliAvailable: true,
    authenticated: true,
    days: [],
    runs,
    weekPassed: runs.length,
    weekFailed: 0,
    runningCount: 0,
    repoCount: 1,
  };
}

function show(bridge: Record<string, unknown>) {
  return renderWithProviders(<GithubActionsCard chartHeight={80} />, { bridge });
}

const GITLAB_RUN = run('gitlab:git.acme.dev/team/app', 1);
const GITHUB_RUN = run('acme/app', 2);

describe('GithubActionsCard', () => {
  it('speaks GitLab for GitLab pipelines, header, history and refresh', async () => {
    const { user, container } = show({
      'pipelines.dashboardActivity': activity([GITLAB_RUN]),
      'gitlab.list': [{ id: 'g1', baseUrl: 'https://git.acme.dev', sshHost: null }],
    });
    expect(await screen.findByText('GitLab pipelines')).toBeInTheDocument();
    expect(container.querySelector('[data-mark="gitlab"]')).not.toBeNull();
    expect(container.querySelector('[data-mark="github"]')).toBeNull();
    expect(screen.queryByText(/GitHub/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Refresh pipelines' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Pipeline history' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pipeline history' });
    expect(within(dialog).queryByText(/GitHub/)).toBeNull();
  });

  it('keeps GitHub Actions for GitHub runs, and a plain name for a mix of both', async () => {
    const { unmount } = show({ 'pipelines.dashboardActivity': activity([GITHUB_RUN]) });
    expect(await screen.findByText('GitHub Actions')).toBeInTheDocument();
    unmount();
    const mixed = show({ 'pipelines.dashboardActivity': activity([GITHUB_RUN, GITLAB_RUN]) });
    expect(await screen.findByText('Pipelines')).toBeInTheDocument();
    expect(mixed.container.querySelector('[data-mark]')).toBeNull();
  });

  it('offers GitLab too when there is nothing to chart without gh', async () => {
    show({
      'pipelines.dashboardActivity': {
        ...activity([]),
        ok: false,
        cliAvailable: false,
        authenticated: false,
        repoCount: 0,
      },
    });
    expect(await screen.findByRole('button', { name: 'connect a GitLab server' })).toBeTruthy();
  });
});

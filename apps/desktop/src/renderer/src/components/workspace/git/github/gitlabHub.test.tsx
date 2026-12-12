import type { ForgeRef, PullRequestInfo } from '@runova/core';
import type { GithubRunJob, PullRequestStatus } from '@shared/apiTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useGitlabDialogs } from '@/components/forge/gitlabDialogsStore';
import { resolveConfirm } from '@/stores/confirmStore';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { PullRequestSection } from '../pr/PullRequestSection';
import type { PipelinesView } from '../usePipelineStatus';
import { GithubHubDialog, type GithubHubTab } from './GithubHubDialog';
import {
  gitState,
  issueItem,
  notification,
  ok,
  openPr,
  overview,
  pipelineRow,
  pipelines,
  prItem,
  project,
  prStatus,
  releaseDetails,
  releaseItem,
  reviewItem,
  reviewPr,
} from './testing/fixtures';

/**
 * The same screens for a project on GitLab (E137): every section says what GitLab says, links go
 * to the project's own server, and nothing anywhere is still about GitHub.
 */

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}));

const FORGE: ForgeRef = {
  kind: 'gitlab',
  key: 'gitlab:git.corp.example/team/app',
  label: 'team/app',
  url: 'https://git.corp.example/team/app',
  host: 'git.corp.example',
  baseUrl: 'https://git.corp.example',
};
const LEFTOVER = /github|pull request|\bPRs?\b|\bgh\b/i;

const mr: PullRequestInfo = {
  ...openPr,
  title: 'Faster start',
  url: `${FORGE.url}/-/merge_requests/8`,
  mergeMethods: ['merge', 'squash'],
};
const status = (overrides: Partial<PullRequestStatus> = {}): PullRequestStatus => ({
  ...prStatus(mr),
  github: null,
  forge: FORGE,
  ...overrides,
});

const JOBS: GithubRunJob[] = [
  { id: 1, name: 'compile', stage: 'build', status: 'completed', conclusion: 'success' },
  { id: 2, name: 'unit', stage: 'test', status: 'completed', conclusion: 'failure' },
  {
    id: 3,
    name: 'deploy',
    stage: 'deploy',
    status: 'completed',
    conclusion: 'action_required',
    playable: true,
  },
].map((job) => ({
  startedAt: null,
  completedAt: null,
  htmlUrl: `${FORGE.url}/-/jobs/${job.id}`,
  runnerName: null,
  steps: [],
  ...job,
})) as GithubRunJob[];

const openExternal = vi.fn();
const playJob = vi.fn(async () => ({ ok: true }));

const view: PipelinesView = {
  kind: 'ready',
  repo: FORGE.key,
  rows: [pipelineRow(5, 'Pipeline', { status: 'completed', conclusion: 'failure' })],
};

function renderHub(tab: GithubHubTab, current = status()) {
  return renderWithProviders(
    <GithubHubDialog
      project={project}
      open
      onOpenChange={vi.fn()}
      initialTab={tab}
      gitState={gitState()}
      status={current}
      loading={false}
      fetching={false}
      onRetry={vi.fn()}
      pipelines={pipelines(view)}
    />,
    {
      bridge: {
        'github.overview': ok({
          ...overview,
          fullName: 'team/app',
          url: FORGE.url,
          watchers: null,
        }),
        'github.pullRequests': ok([
          prItem({ title: 'Faster start', additions: null, deletions: null }),
        ]),
        'github.reviewRequests': ok([
          reviewItem({ repo: FORGE.key, additions: null, deletions: null }),
        ]),
        'github.reviewPullRequest': ok(reviewPr({ repo: FORGE.key })),
        'github.issues': ok([issueItem()]),
        'github.releases': ok([releaseItem()]),
        'github.release': ok(
          releaseDetails({
            assets: [
              { name: 'setup.exe', size: null, downloadCount: null, url: `${FORGE.url}/x.exe` },
            ],
          }),
        ),
        'github.notifications': {
          ok: true,
          cliAvailable: true,
          authenticated: true,
          notifications: [notification({ id: '1', title: 'Faster start', repo: 'team/app' })],
        },
        'pipelines.runDetails': { ok: true, jobs: JOBS },
        'pipelines.runAnnotations': { ok: true, annotations: [], counts: {} },
        'pipelines.playJob': playJob,
        'shell.openExternal': openExternal,
        'settings.get': { reviewCommands: [] },
        'git.workspaceState': gitState(),
        'projects.list': [project],
      },
    },
  );
}

/** Everything a person could read or hear: the text, the labels, the placeholders. */
function wording(root: HTMLElement): string {
  const attributes = ['aria-label', 'placeholder', 'title', 'alt'];
  const labels = [...root.querySelectorAll('*')].flatMap((element) =>
    attributes.map((name) => element.getAttribute(name) ?? ''),
  );
  return [root.textContent ?? '', ...labels].filter(Boolean).join('\n');
}

beforeEach(() => {
  vi.clearAllMocks();
  useGitlabDialogs.setState({ connect: null, unlock: false });
});

describe('the hub of a GitLab project', () => {
  it('is named after GitLab, and its rail uses GitLab words', async () => {
    renderHub('overview');
    const dialog = await screen.findByRole('dialog', { name: 'GitLab' });
    const tabs = within(dialog).getAllByRole('tab');
    expect(tabs.slice(5).map((tab) => tab.querySelector('span.truncate')?.textContent)).toEqual([
      'Overview',
      'Merge requests',
      'Reviews',
      'Issues',
      'Pipelines',
      'Releases',
      'To-Do list',
    ]);
    const { user } = { user: (await import('@testing-library/user-event')).default.setup() };
    await user.click(within(dialog).getByRole('button', { name: 'Open team/app on GitLab' }));
    expect(openExternal).toHaveBeenCalledWith(FORGE.url);
  });

  it.each<[GithubHubTab, string | RegExp]>([
    ['overview', 'Open merge requests'],
    ['pullRequests', /!/],
    ['reviews', 'Waiting for you'],
    ['issues', issueItem().title],
    ['actions', 'compile'],
    ['releases', 'setup.exe'],
    ['notifications', 'Faster start'],
    ['branches', 'Branches'],
    ['commits', 'Commits'],
  ])('says nothing about GitHub in %s', async (tab, landmark) => {
    renderHub(tab);
    const dialog = await screen.findByRole('dialog', { name: 'GitLab' });
    await waitFor(() =>
      expect(within(dialog).getAllByText(landmark, { exact: false }).length).toBeGreaterThan(0),
    );
    expect(wording(document.body)).not.toMatch(LEFTOVER);
  });

  it('leaves out what GitLab does not count', async () => {
    renderHub('overview');
    const stats = await screen.findByRole('list', { name: 'Repository stats' });
    expect(within(stats).queryByText('Watchers')).not.toBeInTheDocument();
    expect(within(stats).getByText('Stars')).toBeInTheDocument();
  });
});

describe('the pipeline of a GitLab project', () => {
  it('groups the jobs by stage, in order, and starts a manual one', async () => {
    const { user } = renderHub('actions');
    const jobs = await screen.findByRole('region', { name: 'Jobs' });
    await within(jobs).findByText('compile');
    expect(
      within(jobs)
        .getAllByRole('heading', { level: 4 })
        .map((h) => h.textContent),
    ).toEqual(['build', 'test', 'deploy']);
    expect(within(jobs).getByText('Manual')).toBeInTheDocument();
    await user.click(within(jobs).getByRole('button', { name: 'Start deploy' }));
    // It may well deploy something, so it asks first.
    expect(playJob).not.toHaveBeenCalled();
    resolveConfirm(true);
    await waitFor(() => expect(playJob).toHaveBeenCalledWith({ repo: FORGE.key, jobId: 3 }));
  });
});

describe('the merge request panel', () => {
  function renderPanel(current: PullRequestStatus) {
    return renderWithProviders(
      <PullRequestSection
        project={project}
        status={current}
        loading={false}
        onRetry={vi.fn()}
        onNewBranch={vi.fn()}
      />,
      { bridge: { 'shell.openExternal': openExternal, 'settings.get': { reviewCommands: [] } } },
    );
  }

  it('shows it with its own number sign and only the ways GitLab may merge it', async () => {
    const { user } = renderPanel(status());
    // Nobody chose a way yet, so the one the project prefers is on the button.
    expect(screen.getByRole('button', { name: 'Create a merge commit' })).toBeInTheDocument();
    expect(screen.getByText(`!${mr.number}`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Choose merge method' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('merge commit'),
      expect.stringContaining('Squash'),
    ]);
    expect(wording(document.body)).not.toMatch(LEFTOVER);
  });

  it('writes a new one in the same words', () => {
    renderPanel(status({ pr: null }));
    expect(screen.getByRole('button', { name: 'Create merge request' })).toBeInTheDocument();
    expect(wording(document.body)).not.toMatch(LEFTOVER);
  });

  it('offers to connect the server, or an unknown host that may be one', async () => {
    const { user, unmount } = renderPanel(
      status({ pr: null, authenticated: false, access: 'connect' }),
    );
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(useGitlabDialogs.getState().connect).toEqual({ server: FORGE.baseUrl });
    unmount();
    renderPanel(status({ pr: null, forge: null, unknownServer: 'https://forge.acme.dev' }));
    expect(screen.getByText(/Is forge\.acme\.dev a GitLab server\?/)).toBeInTheDocument();
  });
});

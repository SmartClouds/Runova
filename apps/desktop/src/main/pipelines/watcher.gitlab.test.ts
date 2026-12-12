import type { AppNotification, Project } from '@runova/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GithubWorkflowRunInfo } from '../../shared/apiTypes';

/** A failed GitLab pipeline reaches Notifications the way a failed GitHub run does (E137). */

const state = vi.hoisted(() => ({
  projects: [] as unknown[],
  watch: { lastCompletedRunId: {} as Record<string, number> },
  notifications: [] as AppNotification[],
}));
vi.mock('../store', () => ({
  store: {
    getProjects: async () => state.projects,
    getPipelineWatch: async () => state.watch,
    setPipelineWatch: async (next: typeof state.watch) => {
      state.watch = next;
    },
    updateAppNotifications: async (
      change: (items: AppNotification[]) => AppNotification[] | null,
    ) => {
      state.notifications = change(state.notifications) ?? state.notifications;
      return state.notifications;
    },
    getSettings: async () => ({}),
  },
}));
vi.mock('./githubActions', () => ({ listRepoRunsByWorkflow: vi.fn(), listRepoWorkflows: vi.fn() }));
vi.mock('../forge/resolve', () => ({
  whereIs: async (folder: string) => ({
    kind: 'gitlab',
    connected: folder !== '/work/unconnected',
    repo: { kind: 'gitlab', baseUrl: 'https://git.corp.example', path: 'team/app' },
  }),
}));
const gitlab = vi.hoisted(() => ({
  readGitlabWatch: vi.fn(),
  fetchProjectPipelineStatus: vi.fn(),
}));
vi.mock('./forgePipelines', () => gitlab);
vi.mock('../pet/petWindow', () => ({ petManager: { sendPipelineMessage: vi.fn() } }));

const project = (id: string, folderPath: string, extra: Partial<Project> = {}) =>
  ({ id, name: id, folderPath, ...extra }) as unknown as Project;

const run = (id: number, conclusion: 'success' | 'failure') =>
  ({
    id,
    workflowId: 5,
    name: 'Pipeline',
    runNumber: id,
    headBranch: 'main',
    status: 'completed',
    conclusion,
    htmlUrl: `https://git.corp.example/team/app/-/pipelines/${id}`,
  }) as GithubWorkflowRunInfo;

const answer = (...runs: GithubWorkflowRunInfo[]) => ({
  workflows: [{ id: 5, name: 'Pipeline' }],
  runs: new Map([[5, runs]]),
});

async function tick(): Promise<void> {
  const before = gitlab.readGitlabWatch.mock.calls.length;
  const watcher = await import('./watcher');
  watcher.schedulePipelineCheck();
  await vi.waitFor(() => {
    if (gitlab.readGitlabWatch.mock.calls.length === before) throw new Error('not yet');
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
}

beforeEach(() => {
  vi.clearAllMocks();
  state.watch = { lastCompletedRunId: {} };
  state.notifications = [];
  state.projects = [project('a', '/work/a'), project('b', '/work/b')];
});

describe('watching GitLab', () => {
  it('tells about a pipeline that failed since the last look, once per project', async () => {
    gitlab.readGitlabWatch.mockResolvedValue(answer(run(10, 'success')));
    await tick();
    expect(state.notifications).toEqual([]);
    // Both projects are the same repository, which is read once.
    expect(gitlab.readGitlabWatch).toHaveBeenCalledTimes(1);

    gitlab.readGitlabWatch.mockResolvedValue(answer(run(11, 'failure'), run(10, 'success')));
    await tick();
    expect(state.notifications).toMatchObject([
      { kind: 'pipeline-failure', title: 'Pipeline failed', htmlUrl: run(11, 'failure').htmlUrl },
    ]);
    await tick();
    expect(state.notifications).toHaveLength(1);
  });

  it('stays quiet for a muted pipeline and leaves an unconnected server alone', async () => {
    const muted = [{ workflowId: 5, path: '.gitlab-ci.yml', name: 'Pipeline' }];
    state.projects = [
      project('a', '/work/a', { githubActionsMuted: muted }),
      project('c', '/work/unconnected'),
    ];
    gitlab.readGitlabWatch.mockResolvedValue(answer(run(10, 'success')));
    await tick();
    gitlab.readGitlabWatch.mockResolvedValue(answer(run(11, 'failure')));
    await tick();
    expect(state.notifications).toEqual([]);
    expect(gitlab.readGitlabWatch).toHaveBeenCalledTimes(2);
  });
});

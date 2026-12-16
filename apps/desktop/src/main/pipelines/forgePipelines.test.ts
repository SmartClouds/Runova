import type { Project } from '@runova/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GithubActionsActivity } from '../../shared/apiTypes';
import {
  type FakeGitlab,
  GITLAB_TOKEN,
  PROJECT_ID,
  PROJECT_PATH,
  startFakeGitlab,
} from '../../test/main/fakeGitlab';

/**
 * Pipelines on whichever host a project is (E137): a GitLab key goes to GitLab, anything else
 * goes to the `gh` module as it always did, and the lists that span projects hold both.
 */

const gh = vi.hoisted(() => ({
  fetchRunDetails: vi.fn(async (_input: unknown) => ({ ok: true, jobs: [] })),
  fetchJobLog: vi.fn(async (_input: unknown) => ({ ok: true, steps: [] })),
  cancelWorkflowRun: vi.fn(async (_input: unknown) => ({ ok: true })),
  rerunWorkflowRun: vi.fn(async (_input: unknown) => ({ ok: true })),
  fetchDashboardActionsActivity: vi.fn(),
  fetchProjectsLatestRuns: vi.fn(),
  fetchProjectPipelineStatus: vi.fn(),
}));
vi.mock('./githubActions', () => gh);

const env = vi.hoisted(() => ({
  projects: [] as unknown[],
  homes: {} as Record<string, unknown>,
  servers: [] as { baseUrl: string; sshHost: null }[],
}));
vi.mock('../store', () => ({ store: { getProjects: async () => env.projects } }));
vi.mock('../forge/resolve', () => ({
  whereIs: async (folder: string) => env.homes[folder] ?? { kind: 'none' },
  connectedServers: async () => env.servers,
  forgetForge: () => undefined,
}));

const service = vi.hoisted(() => ({ clientFor: vi.fn() }));
vi.mock('../gitlab/service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../gitlab/service')>()),
  getGitlabService: () => service,
}));

let gitlab: FakeGitlab;
let pipelines: typeof import('./forgePipelines');
const key = () => `gitlab:${gitlab.url.replace('http://', '')}/${PROJECT_PATH}`;

const project = (id: string): Project =>
  ({ id, name: `Project ${id}`, folderPath: `/work/${id}` }) as Project;

const EMPTY: GithubActionsActivity = {
  ok: true,
  cliAvailable: true,
  authenticated: true,
  days: [],
  runs: [],
  weekPassed: 0,
  weekFailed: 0,
  runningCount: 0,
  repoCount: 0,
};

beforeEach(async () => {
  vi.clearAllMocks();
  vi.resetModules();
  gitlab = await startFakeGitlab();
  env.servers = [{ baseUrl: gitlab.url, sshHost: null }];
  env.projects = [project('g1')];
  env.homes = {
    '/work/g1': {
      kind: 'gitlab',
      connected: true,
      repo: { kind: 'gitlab', baseUrl: gitlab.url, path: PROJECT_PATH },
    },
  };
  gh.fetchDashboardActionsActivity.mockResolvedValue({ ...EMPTY });
  gh.fetchProjectsLatestRuns.mockResolvedValue({
    ok: true,
    cliAvailable: true,
    authenticated: true,
    projects: [],
  });
  const { createGitlabClient } = await import('../gitlab/client');
  service.clientFor.mockReset();
  service.clientFor.mockResolvedValue(
    createGitlabClient({
      baseUrl: gitlab.url,
      token: GITLAB_TOKEN,
      transport: (url, init) => fetch(url, init),
      sleep: async () => undefined,
    }),
  );
  pipelines = await import('./forgePipelines');
}, 120_000);

afterEach(() => gitlab.close());

describe('one run', () => {
  it('goes to gh for a GitHub name, untouched', async () => {
    const input = { repo: 'acme/app', runId: 5 };
    await pipelines.fetchRunDetails(input);
    await pipelines.cancelWorkflowRun(input);
    await pipelines.rerunWorkflowRun({ ...input, scope: 'all' });
    expect(gh.fetchRunDetails).toHaveBeenCalledWith(input);
    expect(gh.cancelWorkflowRun).toHaveBeenCalledWith(input);
    expect(gitlab.requests).toEqual([]);
  });

  it('goes to GitLab for a GitLab key', async () => {
    const details = await pipelines.fetchRunDetails({ repo: key(), runId: 901 });
    expect(details).toMatchObject({ ok: true, jobs: [{ name: 'compile' }, {}, {}] });
    const log = await pipelines.fetchJobLog({
      repo: key(),
      jobId: 7012,
      steps: [{ number: 1, conclusion: 'failure', startedAt: null, completedAt: null }],
    });
    expect(log).toMatchObject({ ok: true, steps: [{ errors: 1 }] });
    const failure = await pipelines.fetchRunFailureText({ repo: key(), runId: 901 });
    expect(failure).toMatchObject({ ok: true, text: expect.stringContaining('Job: unit') });
    expect(await pipelines.playPipelineJob({ repo: key(), jobId: 7013 })).toEqual({ ok: true });
    expect(gh.fetchRunDetails).not.toHaveBeenCalled();
  });

  it('keeps a finished run in memory until it is started again', async () => {
    const input = { repo: key(), runId: 900 };
    await pipelines.fetchRunDetails(input);
    await pipelines.fetchRunDetails(input);
    expect(gitlab.seen(/pipelines\/900\/jobs/)).toHaveLength(1);
    await pipelines.rerunWorkflowRun({ ...input, scope: 'failed' });
    await pipelines.fetchRunDetails(input);
    expect(gitlab.seen(/pipelines\/900\/jobs/)).toHaveLength(2);
  });

  it('hands every failure back as a sentence', async () => {
    const gone = { repo: 'gitlab:elsewhere.test/team/app', runId: 900 };
    expect(await pipelines.fetchRunDetails(gone)).toMatchObject({
      ok: false,
      error: expect.stringContaining('connected GitLab server'),
    });
    expect(await pipelines.fetchRunDetails({ repo: key(), runId: -1 })).toMatchObject({
      ok: false,
    });
    expect(await pipelines.cancelWorkflowRun({ repo: key(), runId: 900 })).toMatchObject({
      ok: false,
      error: expect.stringContaining('already finished'),
    });
    expect(await pipelines.playPipelineJob({ repo: 'acme/app', jobId: 1 })).toMatchObject({
      ok: false,
    });
  });
});

describe('the status of one project', () => {
  it('is read from GitLab, with the project it belongs to', async () => {
    const status = await pipelines.fetchProjectPipelineStatus(project('g1'));
    expect(status).toMatchObject({
      projectId: 'g1',
      authenticated: true,
      github: null,
      forge: { kind: 'gitlab', key: key(), label: PROJECT_PATH },
      workflows: [{ id: PROJECT_ID }],
    });
  });

  it('says to connect a server that is not connected', async () => {
    service.clientFor.mockResolvedValue(null);
    expect(await pipelines.fetchProjectPipelineStatus(project('g1'))).toMatchObject({
      authenticated: false,
      access: 'connect',
      forge: { kind: 'gitlab' },
      workflows: [],
    });
  });

  it('names the host of a remote it does not know', async () => {
    env.homes['/work/g1'] = { kind: 'unknown', baseUrl: 'https://forge.acme.dev', path: 'a/b' };
    gh.fetchProjectPipelineStatus.mockResolvedValue({ projectId: 'g1', error: 'not GitHub' });
    expect(await pipelines.fetchProjectPipelineStatus(project('g1'))).toMatchObject({
      unknownServer: 'https://forge.acme.dev',
    });
  });
});

describe('the lists that span projects', () => {
  it('put the runs of both hosts together, newest first', async () => {
    gh.fetchDashboardActionsActivity.mockResolvedValue({
      ...EMPTY,
      repoCount: 1,
      weekPassed: 3,
      runs: [{ id: 1, repo: 'acme/app', updatedAt: new Date().toISOString() }],
    });
    const activity = await pipelines.fetchDashboardActionsActivity();
    expect(activity.runs.map((run) => run.repo)).toEqual(['acme/app', key(), key()]);
    expect(activity).toMatchObject({ ok: true, repoCount: 2, weekPassed: 4, weekFailed: 1 });
    expect(activity.runs[1]).toMatchObject({
      projectName: 'Project g1',
      workflowId: PROJECT_ID,
      displayTitle: 'Bump the runtime',
    });
  });

  it('still show GitLab when gh is missing and no project needs it', async () => {
    gh.fetchDashboardActionsActivity.mockResolvedValue({
      ...EMPTY,
      ok: false,
      cliAvailable: false,
      authenticated: false,
      error: 'Install the GitHub CLI and sign in to see GitHub Actions.',
    });
    const activity = await pipelines.fetchDashboardActionsActivity();
    expect(activity).toMatchObject({ ok: true, cliAvailable: true, authenticated: true });
    expect(activity.runs).toHaveLength(2);
    expect(activity.problems ?? []).toEqual([]);
  });

  it('name a host that could not be read without hiding the other', async () => {
    env.projects = [project('g1'), project('h1')];
    env.homes['/work/h1'] = { kind: 'github', repo: { kind: 'github', owner: 'a', repo: 'b' } };
    gh.fetchDashboardActionsActivity.mockResolvedValue({
      ...EMPTY,
      ok: false,
      authenticated: false,
      error: 'Not signed in to the GitHub CLI.',
    });
    expect((await pipelines.fetchDashboardActionsActivity()).problems).toEqual([
      { host: 'GitHub', message: 'Not signed in to the GitHub CLI.' },
    ]);

    gh.fetchDashboardActionsActivity.mockResolvedValue({ ...EMPTY, repoCount: 1 });
    service.clientFor.mockRejectedValue(new Error('The token has expired.'));
    const activity = await pipelines.fetchDashboardActionsActivity();
    expect(activity.ok).toBe(true);
    expect(activity.problems).toEqual([
      { host: gitlab.url.replace('http://', ''), message: 'The token has expired.' },
    ]);
  });

  it('leave a GitHub-only answer exactly as it was', async () => {
    env.projects = [];
    const answer = { ...EMPTY, ok: false, cliAvailable: false, error: 'no gh' };
    gh.fetchDashboardActionsActivity.mockResolvedValue(answer);
    expect(await pipelines.fetchDashboardActionsActivity()).toBe(answer);
  });

  it('give the phone the latest runs of GitLab projects too', async () => {
    const latest = await pipelines.fetchProjectsLatestRuns();
    expect(latest.projects).toEqual([
      expect.objectContaining({
        projectId: 'g1',
        host: 'gitlab',
        runs: [expect.objectContaining({ id: 901 })],
      }),
    ]);
  });

  it('never blame gh on the phone for a computer that has no GitHub project', async () => {
    const noGh = { ok: false, cliAvailable: false, authenticated: false, projects: [] };
    gh.fetchProjectsLatestRuns.mockResolvedValue(noGh);
    env.homes = {
      '/work/g1': {
        kind: 'gitlab',
        connected: false,
        repo: { kind: 'gitlab', baseUrl: 'https://git.acme.dev', path: 'team/app' },
      },
    };
    expect(await pipelines.fetchProjectsLatestRuns()).toEqual({
      ok: false,
      cliAvailable: true,
      authenticated: true,
      projects: [],
      error: 'Connect git.acme.dev in Runova on your computer to see its pipelines.',
    });
    env.projects = [];
    expect(await pipelines.fetchProjectsLatestRuns()).toEqual({
      ok: true,
      cliAvailable: true,
      authenticated: true,
      projects: [],
    });
  });
});

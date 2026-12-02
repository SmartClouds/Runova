import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GithubHubResult, GithubIssueActionResult } from '../../shared/apiTypes';
import { IPC } from '../../shared/ipcChannels';
import {
  expectChannelsCovered,
  invoke,
  loadIpc,
  useTempUserData,
} from '../../test/main/ipcHarness';

/**
 * The GitHub view's channels. The gh work lives in ../git/githubHub (tested there), so these
 * tests pin down what the handlers add: which repository a project maps to, how a missing gh,
 * a signed-out gh or a repo that is not on GitHub is reported, and that every field the
 * renderer sends is checked before it reaches gh.
 */

const userData = useTempUserData();
expectChannelsCovered(IPC.github);

const hub = vi.hoisted(() => ({
  readRepoOverview: vi.fn(),
  listPullRequests: vi.fn(),
  listIssues: vi.fn(),
  listReleases: vi.fn(),
  readRelease: vi.fn(),
  createIssue: vi.fn(),
  setIssueState: vi.fn(),
}));
vi.mock('../git/githubHub', () => hub);

const env = vi.hoisted(() => ({
  ghAvailable: true,
  github: { owner: 'acme', repo: 'app' } as { owner: string; repo: string } | null,
  folders: [] as string[],
}));

vi.mock('../git/githubCli', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../git/githubCli')>()),
  isGhCliAvailable: async () => env.ghAvailable,
}));

vi.mock('../pipelines/githubActions', () => ({
  githubRepoForFolder: async (folder: string) => {
    env.folders.push(folder);
    return env.github;
  },
}));

const PROJECT_ID = 'p1';
const FOLDER = 'C:/work/app';
const REF = { owner: 'acme', repo: 'app' };

function signedOut(): Error {
  return Object.assign(new Error('x'), {
    stderr: 'To get started with GitHub CLI, please run:  gh auth login',
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  Object.assign(env, { ghAvailable: true, github: { ...REF }, folders: [] });
  userData.writeData('projects.json', [
    {
      id: PROJECT_ID,
      name: 'App',
      folderPath: FOLDER,
      cliId: 'claude',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ]);
  await loadIpc(
    () => import('./github'),
    (module) => module.registerGithubHandlers(),
  );
});

describe('reads', () => {
  it('reads the overview of the repo the project folder pushes to', async () => {
    hub.readRepoOverview.mockResolvedValue({ fullName: 'acme/app' });
    await expect(
      invoke<GithubHubResult<unknown>>(IPC.github.overview, PROJECT_ID),
    ).resolves.toEqual({
      ok: true,
      cliAvailable: true,
      authenticated: true,
      onGithub: true,
      data: { fullName: 'acme/app' },
    });
    expect(env.folders).toEqual([FOLDER]);
    expect(hub.readRepoOverview).toHaveBeenCalledWith(REF);
  });

  it('passes the list state and search through', async () => {
    hub.listPullRequests.mockResolvedValue([]);
    hub.listIssues.mockResolvedValue([]);
    await invoke(IPC.github.pullRequests, {
      projectId: PROJECT_ID,
      state: 'merged',
      search: 'fix',
    });
    await invoke(IPC.github.issues, { projectId: PROJECT_ID, state: 'closed' });
    expect(hub.listPullRequests).toHaveBeenCalledWith(REF, 'merged', 'fix');
    expect(hub.listIssues).toHaveBeenCalledWith(REF, 'closed', undefined);
  });

  it('reads releases and one release by tag', async () => {
    hub.listReleases.mockResolvedValue([{ tagName: 'v1' }]);
    hub.readRelease.mockResolvedValue({ tagName: 'v1' });
    await expect(invoke(IPC.github.releases, PROJECT_ID)).resolves.toMatchObject({
      ok: true,
      data: [{ tagName: 'v1' }],
    });
    await expect(
      invoke(IPC.github.release, { projectId: PROJECT_ID, tagName: 'v1' }),
    ).resolves.toMatchObject({ ok: true, data: { tagName: 'v1' } });
    expect(hub.readRelease).toHaveBeenCalledWith(REF, 'v1');
  });

  it('says when the project is not on GitHub, without calling gh', async () => {
    env.github = null;
    await expect(invoke(IPC.github.overview, PROJECT_ID)).resolves.toMatchObject({
      ok: false,
      onGithub: false,
    });
    expect(hub.readRepoOverview).not.toHaveBeenCalled();
  });

  it('says when gh is missing, without calling it', async () => {
    env.ghAvailable = false;
    await expect(invoke(IPC.github.overview, PROJECT_ID)).resolves.toMatchObject({
      ok: false,
      cliAvailable: false,
      authenticated: false,
    });
    expect(hub.readRepoOverview).not.toHaveBeenCalled();
  });

  it('tells a signed-out gh apart from other failures', async () => {
    hub.readRepoOverview.mockRejectedValueOnce(signedOut());
    await expect(invoke(IPC.github.overview, PROJECT_ID)).resolves.toMatchObject({
      ok: false,
      cliAvailable: true,
      authenticated: false,
    });

    hub.readRepoOverview.mockRejectedValueOnce(
      Object.assign(new Error('x'), { stderr: 'HTTP 502: Bad Gateway' }),
    );
    await expect(invoke(IPC.github.overview, PROJECT_ID)).resolves.toEqual({
      ok: false,
      cliAvailable: true,
      authenticated: true,
      onGithub: true,
      error: 'HTTP 502: Bad Gateway',
    });
  });

  it('refuses an unknown project', async () => {
    await expect(invoke(IPC.github.overview, 'nope')).rejects.toThrow(/not found/);
  });

  it.each([
    ['an unknown state', { state: 'everything' }],
    ['a state that is not a string', { state: 1 }],
    ['a search that is not a string', { state: 'open', search: ['a'] }],
    ['a search that is too long', { state: 'open', search: 'x'.repeat(257) }],
  ])('refuses %s', async (_label, input) => {
    await expect(
      invoke(IPC.github.pullRequests, { projectId: PROJECT_ID, ...input }),
    ).rejects.toThrow();
    await expect(invoke(IPC.github.issues, { projectId: PROJECT_ID, ...input })).rejects.toThrow();
    expect(hub.listPullRequests).not.toHaveBeenCalled();
    expect(hub.listIssues).not.toHaveBeenCalled();
  });

  it('only lets an issue list be open or closed', async () => {
    await expect(
      invoke(IPC.github.issues, { projectId: PROJECT_ID, state: 'merged' }),
    ).rejects.toThrow();
  });

  it.each([
    ['an empty tag', ''],
    ['a tag with a newline', 'v1\nv2'],
    ['a tag that is too long', 'v'.repeat(256)],
    ['a tag that is not a string', 7],
  ])('refuses %s', async (_label, tagName) => {
    await expect(invoke(IPC.github.release, { projectId: PROJECT_ID, tagName })).rejects.toThrow();
    expect(hub.readRelease).not.toHaveBeenCalled();
  });
});

describe('createIssue', () => {
  it('creates the issue with a trimmed title', async () => {
    hub.createIssue.mockResolvedValue({ number: 31, url: 'https://github.com/acme/app/issues/31' });
    await expect(
      invoke<GithubIssueActionResult>(IPC.github.createIssue, {
        projectId: PROJECT_ID,
        title: '  Crash on start  ',
        body: 'Steps',
      }),
    ).resolves.toEqual({ ok: true, number: 31, url: 'https://github.com/acme/app/issues/31' });
    expect(hub.createIssue).toHaveBeenCalledWith(REF, 'Crash on start', 'Steps');
  });

  it('hands a failure back as a value', async () => {
    hub.createIssue.mockRejectedValue(signedOut());
    const result = await invoke<GithubIssueActionResult>(IPC.github.createIssue, {
      projectId: PROJECT_ID,
      title: 'x',
      body: '',
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/gh auth login/);
  });

  it('says so when the project is not on GitHub', async () => {
    env.github = null;
    const result = await invoke<GithubIssueActionResult>(IPC.github.createIssue, {
      projectId: PROJECT_ID,
      title: 'x',
      body: '',
    });
    expect(result).toMatchObject({ ok: false });
    expect(hub.createIssue).not.toHaveBeenCalled();
  });

  it.each([
    ['a blank title', { title: '   ', body: '' }],
    ['a title that is too long', { title: 't'.repeat(257), body: '' }],
    ['a body that is too long', { title: 't', body: 'b'.repeat(65_537) }],
    ['a body that is not a string', { title: 't', body: null }],
  ])('refuses %s', async (_label, input) => {
    await expect(
      invoke(IPC.github.createIssue, { projectId: PROJECT_ID, ...input }),
    ).rejects.toThrow();
    expect(hub.createIssue).not.toHaveBeenCalled();
  });
});

describe('setIssueState', () => {
  it('closes an issue', async () => {
    hub.setIssueState.mockResolvedValue({ number: 30, url: 'u' });
    await expect(
      invoke(IPC.github.setIssueState, { projectId: PROJECT_ID, number: 30, state: 'closed' }),
    ).resolves.toEqual({ ok: true, number: 30, url: 'u' });
    expect(hub.setIssueState).toHaveBeenCalledWith(REF, 30, 'closed');
  });

  it.each([
    ['a fractional number', { number: 1.5, state: 'closed' }],
    ['a negative number', { number: -1, state: 'closed' }],
    ['a number in a string', { number: '30', state: 'closed' }],
    ['an unknown state', { number: 30, state: 'merged' }],
  ])('refuses %s', async (_label, input) => {
    await expect(
      invoke(IPC.github.setIssueState, { projectId: PROJECT_ID, ...input }),
    ).rejects.toThrow();
    expect(hub.setIssueState).not.toHaveBeenCalled();
  });
});

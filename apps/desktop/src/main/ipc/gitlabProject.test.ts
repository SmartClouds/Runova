import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CreatePullRequestResult,
  GithubHubResult,
  MergePullRequestResult,
  PullRequestStatus,
  SubmitReviewResult,
} from '../../shared/apiTypes';
import { IPC } from '../../shared/ipcChannels';
import {
  type FakeGitlab,
  GITLAB_TOKEN,
  PROJECT_PATH,
  startFakeGitlab,
} from '../../test/main/fakeGitlab';
import { hasGit, initGitRepo } from '../../test/main/fixtures';
import { invoke, loadIpc, useTempUserData } from '../../test/main/ipcHarness';

/**
 * A project on a GitLab server through the app's own channels (E137): a real repository, the real
 * handlers, connections and client, and a GitLab on loopback. `gh` must never be started.
 */

vi.mock('../git/githubCli', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../git/githubCli')>()),
  isGhCliAvailable: async () => false,
  runGh: async () => {
    throw new Error('gh must not be started for a GitLab project');
  },
}));
vi.mock('../pipelines/watcher', () => ({ schedulePipelineCheck: vi.fn() }));
const pushed = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('../git/plumbing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../git/plumbing')>()),
  pushCurrentBranch: async (_cwd: string, branch: string) => {
    pushed.calls.push(branch);
    return 'pushed';
  },
}));

const userData = useTempUserData();
const PROJECT_ID = 'p1';
let gitlab: FakeGitlab;
let repo: ReturnType<typeof initGitRepo>;

const key = () => `gitlab:${gitlab.url.replace('http://', '')}/${PROJECT_PATH}`;
const status = () => invoke<PullRequestStatus>(IPC.pullRequests.status, PROJECT_ID);

// This brings the Studio service with it, a cold transform of hundreds of files that ran past the
// 20 s limit of a hook or test on the Mac runner. Loaded once here, at collection, the imports in
// the tests reuse the transformed files (see heavyImports.test.ts).
await import('./git');

describe.skipIf(!hasGit())('a project on GitLab', () => {
  beforeEach(async () => {
    pushed.calls = [];
    gitlab = await startFakeGitlab();
    repo = initGitRepo();
    repo.git('remote', 'add', 'origin', `${gitlab.url}/${PROJECT_PATH}.git`);
    repo.git('checkout', '-b', 'perf/start');
    const stamp = '2026-01-01T00:00:00.000Z';
    userData.writeData('projects.json', [
      {
        id: PROJECT_ID,
        name: 'App',
        folderPath: repo.dir,
        cliId: 'claude',
        createdAt: stamp,
        updatedAt: stamp,
      },
    ]);
    const { net } = await import('electron');
    Object.assign(net, { fetch: (url: string, init: RequestInit) => fetch(url, init) });
    await loadIpc(
      () => import('./gitlab'),
      (module) => module.registerGitlabHandlers(),
    );
    await loadIpc(
      () => import('./pullRequests'),
      (module) => module.registerPullRequestHandlers(),
    );
    await loadIpc(
      () => import('./github'),
      (module) => module.registerGithubHandlers(),
    );
    await invoke(IPC.gitlab.connect, { server: gitlab.url, token: GITLAB_TOKEN });
  }, 120_000);

  afterEach(() => gitlab.close());

  it('has its merge request in the panel, without gh on the computer', async () => {
    expect(await status()).toMatchObject({
      cliAvailable: true,
      authenticated: true,
      github: null,
      forge: {
        kind: 'gitlab',
        key: key(),
        label: PROJECT_PATH,
        url: `${gitlab.url}/${PROJECT_PATH}`,
      },
      branch: 'perf/start',
      pr: { number: 8, mergeMethods: ['merge', 'squash'] },
    });
  });

  it('still knows the server is a GitLab once its connection is gone, and asks to connect it', async () => {
    const [connection] = await invoke<{ id: string }[]>(IPC.gitlab.list);
    await invoke(IPC.gitlab.remove, connection.id);
    // A loopback address has no "gitlab" in it, but the server answers like one, so it is still
    // known as a GitLab after its connection is gone, and asks to be connected again.
    const host = gitlab.url.replace('http://', '');
    expect(await status()).toMatchObject({
      authenticated: false,
      access: 'connect',
      forge: { kind: 'gitlab', host },
      pr: null,
    });
    expect(await invoke(IPC.github.overview, PROJECT_ID)).toMatchObject({
      ok: false,
      access: 'connect',
      error: `Connect ${host} with an access token to use it here.`,
    });
  });

  it('says to replace a token that stopped working', async () => {
    gitlab.state.override = (_request, response) => {
      response.writeHead(401, { 'content-type': 'application/json' });
      response.end('{"error":"invalid_token","error_description":"Token is expired."}');
      return true;
    };
    expect(await status()).toMatchObject({ authenticated: false, access: 'token', pr: null });
    expect(await invoke(IPC.github.issues, { projectId: PROJECT_ID, state: 'open' })).toMatchObject(
      { ok: false, authenticated: false, access: 'token', onGithub: true },
    );
  });

  it('answers the hub: overview, lists, notifications', async () => {
    const overview = await invoke<GithubHubResult<{ fullName: string }>>(
      IPC.github.overview,
      PROJECT_ID,
    );
    expect(overview).toMatchObject({ ok: true, onGithub: true, data: { fullName: PROJECT_PATH } });
    expect(await invoke(IPC.github.notifications, PROJECT_ID)).toMatchObject({
      ok: true,
      notifications: [{ id: '102' }],
    });
  });

  it('posts a review and folds the comments GitLab would not place into its text', async () => {
    const finding = { id: 'f', severity: 'major', title: 'Look', body: 'here' };
    const input = {
      projectId: PROJECT_ID,
      repo: key(),
      number: 8,
      commitId: 'a'.repeat(40),
      event: 'COMMENT',
      summary: 'Nearly there.',
      findings: [{ ...finding, path: 'src/start.ts', line: 2 }],
    };
    expect(await invoke<SubmitReviewResult>(IPC.github.submitReview, input)).toMatchObject({
      ok: true,
      inlineComments: 1,
      folded: false,
    });
    const moved = { ...input, commitId: '9'.repeat(40) };
    expect(await invoke<SubmitReviewResult>(IPC.github.submitReview, moved)).toMatchObject({
      ok: true,
      inlineComments: 0,
      folded: true,
    });
    expect(gitlab.state.notes.at(-1)?.body).toContain('`src/start.ts:2`');
    await expect(
      invoke(IPC.github.submitReview, { ...input, repo: 'gitlab:evil.test/a/b' }),
    ).rejects.toThrow(/repository/);
  });

  it('merges, and says so with the number GitLab uses', async () => {
    const result = await invoke<MergePullRequestResult>(IPC.pullRequests.merge, {
      projectId: PROJECT_ID,
      number: 8,
      base: 'main',
      head: 'perf/start',
      method: 'squash',
      cleanup: false,
    });
    expect(result).toMatchObject({
      ok: true,
      merged: true,
      steps: [{ message: 'Merged !8 into main.' }],
    });
    expect(gitlab.state.mergeRequests[0].state).toBe('merged');
  });

  it('creates a merge request, or opens the form when the server is not connected', async () => {
    const git = await import('./git');
    gitlab.state.mergeRequests[0].state = 'merged';
    const input = { projectId: PROJECT_ID, title: 'Faster', body: 'Yes', base: 'main' };
    const made = await git.createPullRequest(input);
    expect(made).toMatchObject({ ok: true, url: expect.stringContaining('/-/merge_requests/') });
    expect(made.usedFallback).toBeUndefined();
    expect(pushed.calls).toEqual(['perf/start']);
    expect(gitlab.state.mergeRequests[0]).toMatchObject({ source_branch: 'perf/start' });

    repo.git('remote', 'set-url', 'origin', 'git@gitlab.com:team/app.git');
    (await import('../forge')).forgetForge(repo.dir);
    const opened = (await git.createPullRequest(input)) as CreatePullRequestResult;
    expect(opened).toMatchObject({ ok: true, usedFallback: true });
    expect(opened.url).toContain('https://gitlab.com/team/app/-/merge_requests/new?');
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  GithubHubResult,
  GithubIssueActionResult,
  SubmitReviewResult,
} from '../../shared/apiTypes';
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
  listReviewRequests: vi.fn(),
  readReviewPullRequest: vi.fn(),
}));
vi.mock('../git/githubHub', () => hub);

const prs = vi.hoisted(() => ({
  readPullRequestDiff: vi.fn(),
  submitPullRequestReview: vi.fn(),
}));
vi.mock('../git/pullRequests', () => prs);

const account = vi.hoisted(() => ({
  readGithubNotifications: vi.fn(),
  markGithubNotificationRead: vi.fn(),
  markGithubNotificationsRead: vi.fn(),
}));
vi.mock('../git/githubAccount', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../git/githubAccount')>()),
  ...account,
}));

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

// Loaded once at collection, which has no time limit, so the cold first load (slow on the Mac
// runner's hard disk while every worker starts at once) stays out of the first hook's 20 s. The
// hook imports it again after vi.resetModules and reuses the transformed files.
await import('./github');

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

describe('review requests', () => {
  it('lists the requests in the project repository', async () => {
    hub.listReviewRequests.mockResolvedValue([{ number: 3 }]);
    await expect(
      invoke(IPC.github.reviewRequests, {
        projectId: PROJECT_ID,
        scope: 'repo',
        filter: 'waiting',
        search: 'login',
      }),
    ).resolves.toMatchObject({ ok: true, data: [{ number: 3 }] });
    expect(hub.listReviewRequests).toHaveBeenCalledWith(REF, 'waiting', 'login');
  });

  it('lists every repository without needing the project on GitHub', async () => {
    env.github = null;
    hub.listReviewRequests.mockResolvedValue([]);
    await expect(
      invoke(IPC.github.reviewRequests, {
        projectId: PROJECT_ID,
        scope: 'all',
        filter: 'reviewed',
      }),
    ).resolves.toMatchObject({ ok: true, onGithub: true, data: [] });
    expect(hub.listReviewRequests).toHaveBeenCalledWith(null, 'reviewed', undefined);
  });

  it('still needs the project on GitHub for its own repository', async () => {
    env.github = null;
    await expect(
      invoke(IPC.github.reviewRequests, {
        projectId: PROJECT_ID,
        scope: 'repo',
        filter: 'waiting',
      }),
    ).resolves.toMatchObject({ ok: false, onGithub: false });
    expect(hub.listReviewRequests).not.toHaveBeenCalled();
  });

  it('refuses an unknown scope or filter', async () => {
    await expect(
      invoke(IPC.github.reviewRequests, {
        projectId: PROJECT_ID,
        scope: 'world',
        filter: 'waiting',
      }),
    ).rejects.toThrow('Invalid GitHub request');
    await expect(
      invoke(IPC.github.reviewRequests, { projectId: PROJECT_ID, scope: 'repo', filter: 'mine' }),
    ).rejects.toThrow('Invalid GitHub request');
  });

  it('reads one pull request of any repository', async () => {
    env.github = null;
    hub.readReviewPullRequest.mockResolvedValue({ number: 9 });
    await expect(
      invoke(IPC.github.reviewPullRequest, { projectId: PROJECT_ID, repo: 'other/lib', number: 9 }),
    ).resolves.toMatchObject({ ok: true, data: { number: 9 } });
    expect(hub.readReviewPullRequest).toHaveBeenCalledWith({ owner: 'other', repo: 'lib' }, 9);
  });

  it('refuses a hostile repository name or number', async () => {
    for (const repo of ['--repo/x', 'a/b; rm -rf /', '../x', 'a', 7]) {
      await expect(
        invoke(IPC.github.reviewPullRequest, { projectId: PROJECT_ID, repo, number: 9 }),
      ).rejects.toThrow();
    }
    for (const number of [0, -3, 1.5, '9', Number.NaN]) {
      await expect(
        invoke(IPC.github.reviewPullRequest, { projectId: PROJECT_ID, repo: 'other/lib', number }),
      ).rejects.toThrow('Invalid GitHub request');
    }
    expect(hub.readReviewPullRequest).not.toHaveBeenCalled();
  });
});

describe('submitReview', () => {
  const DIFF = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1,2 +1,3 @@',
    ' one',
    '+two',
    ' three',
  ].join('\n');
  const FINDING = {
    id: 'f1',
    path: 'src/a.ts',
    line: 2,
    severity: 'major',
    title: 'Off by one',
    body: 'Use <=.',
  };
  const input = {
    projectId: PROJECT_ID,
    repo: 'other/lib',
    number: 9,
    commitId: 'abc1234',
    event: 'REQUEST_CHANGES',
    summary: 'Please fix.',
    findings: [FINDING, { ...FINDING, id: 'f2', line: 40, title: 'Elsewhere' }],
  };

  it('posts one review: diff lines inline, the rest in the text', async () => {
    prs.readPullRequestDiff.mockResolvedValue(DIFF);
    prs.submitPullRequestReview.mockResolvedValue({ url: 'https://github.com/r/1' });

    await expect(invoke<SubmitReviewResult>(IPC.github.submitReview, input)).resolves.toEqual({
      ok: true,
      url: 'https://github.com/r/1',
      inlineComments: 1,
      folded: false,
    });

    expect(prs.readPullRequestDiff).toHaveBeenCalledWith(FOLDER, 9, 'other/lib');
    const [repo, number, payload] = prs.submitPullRequestReview.mock.calls[0];
    expect([repo, number]).toEqual(['other/lib', 9]);
    expect(payload.commitId).toBe('abc1234');
    expect(payload.event).toBe('REQUEST_CHANGES');
    expect(payload.comments).toEqual([
      expect.objectContaining({ path: 'src/a.ts', line: 2, side: 'RIGHT' }),
    ]);
    expect(payload.body).toContain('Please fix.');
    expect(payload.body).toContain('`src/a.ts:40`');
  });

  it('folds every finding into the text when GitHub refuses a line', async () => {
    prs.readPullRequestDiff.mockResolvedValue(DIFF);
    prs.submitPullRequestReview
      .mockRejectedValueOnce(
        Object.assign(new Error('x'), {
          stderr: 'gh: Unprocessable Entity (HTTP 422)\nLine could not be resolved',
        }),
      )
      .mockResolvedValueOnce({ url: 'https://github.com/r/2' });

    await expect(invoke<SubmitReviewResult>(IPC.github.submitReview, input)).resolves.toEqual({
      ok: true,
      url: 'https://github.com/r/2',
      inlineComments: 0,
      folded: true,
    });
    const retry = prs.submitPullRequestReview.mock.calls[1][2];
    expect(retry.comments).toEqual([]);
    expect(retry.body).toContain('`src/a.ts:2`');
  });

  it('hands any other failure back as a value', async () => {
    prs.readPullRequestDiff.mockResolvedValue(DIFF);
    prs.submitPullRequestReview.mockRejectedValue(
      Object.assign(new Error('x'), { stderr: 'Can not request changes on your own pull request' }),
    );
    await expect(invoke<SubmitReviewResult>(IPC.github.submitReview, input)).resolves.toEqual({
      ok: false,
      error: 'Can not request changes on your own pull request',
    });
    expect(prs.submitPullRequestReview).toHaveBeenCalledTimes(1);
  });

  it('lets an approval go with nothing to say, but not a comment', async () => {
    prs.readPullRequestDiff.mockResolvedValue(DIFF);
    prs.submitPullRequestReview.mockResolvedValue({ url: 'https://github.com/r/3' });
    await expect(
      invoke(IPC.github.submitReview, { ...input, event: 'APPROVE', summary: ' ', findings: [] }),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      invoke(IPC.github.submitReview, { ...input, event: 'COMMENT', summary: ' ', findings: [] }),
    ).resolves.toEqual({ ok: false, error: 'Write a summary or keep at least one finding.' });
  });

  it('checks every field before anything reaches gh', async () => {
    const bad = [
      { ...input, repo: '--x/y' },
      { ...input, number: -1 },
      { ...input, event: 'MERGE' },
      { ...input, commitId: '--flag' },
      { ...input, commitId: 'abc; rm' },
      { ...input, summary: 'x'.repeat(65_537) },
      { ...input, findings: 'nope' },
      { ...input, findings: Array.from({ length: 51 }, () => FINDING) },
      { ...input, findings: [{ ...FINDING, path: '' }] },
      { ...input, findings: [{ ...FINDING, line: -2 }] },
      { ...input, findings: [{ ...FINDING, severity: 'apocalyptic' }] },
      { ...input, findings: [{ ...FINDING, title: '' }] },
      { ...input, findings: [{ ...FINDING, body: 5 }] },
    ];
    for (const raw of bad) {
      await expect(invoke(IPC.github.submitReview, raw)).rejects.toThrow('Invalid GitHub request');
    }
    expect(prs.readPullRequestDiff).not.toHaveBeenCalled();
    expect(prs.submitPullRequestReview).not.toHaveBeenCalled();
  });
});

describe('notifications', () => {
  it('come from GitHub for a project there, and are ticked off there', async () => {
    account.readGithubNotifications.mockResolvedValue({ ok: true, notifications: [{ id: '1' }] });
    account.markGithubNotificationRead.mockResolvedValue({ ok: true, message: 'x' });
    account.markGithubNotificationsRead.mockResolvedValue({ ok: true, message: 'y' });
    expect(await invoke(IPC.github.notifications, PROJECT_ID)).toMatchObject({ ok: true });
    await invoke(IPC.github.markNotificationRead, PROJECT_ID, '1');
    await invoke(IPC.github.markNotificationsRead, PROJECT_ID);
    expect(account.markGithubNotificationRead).toHaveBeenCalledWith('1');
    expect(account.markGithubNotificationsRead).toHaveBeenCalledWith();
    await expect(invoke(IPC.github.markNotificationRead, PROJECT_ID, '')).rejects.toThrow();
  });
});

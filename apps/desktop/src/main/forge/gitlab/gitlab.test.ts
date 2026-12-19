import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FAKE_DIFF,
  type FakeGitlab,
  GITLAB_TOKEN,
  PROJECT_PATH,
  startFakeGitlab,
} from '../../../test/main/fakeGitlab';
import { createGitlabClient } from '../../gitlab/client';
import { forgetGitlabProjectIds } from '../../gitlab/projectId';
import { GitlabLockedError } from '../../gitlab/service';
import { type Forge, LineRefusedError } from '../types';
import { createGitlabForge } from './forge';

/**
 * Source control on a GitLab project (E137), against a GitLab on loopback that keeps state: what
 * a person does in the app is checked by looking at what the server has afterwards.
 */

let gitlab: FakeGitlab;
let forge: Forge;

const sha = (letter: string) => letter.repeat(40);

beforeEach(async () => {
  forgetGitlabProjectIds();
  gitlab = await startFakeGitlab();
  const client = createGitlabClient({
    baseUrl: gitlab.url,
    token: GITLAB_TOKEN,
    transport: (url, init) => fetch(url, init),
    sleep: async () => undefined,
  });
  forge = createGitlabForge({
    repo: { kind: 'gitlab', baseUrl: gitlab.url, path: PROJECT_PATH },
    servers: async () => [{ baseUrl: gitlab.url, sshHost: null }],
    clientFor: async () => client,
    sleep: async () => undefined,
  });
});

afterEach(() => gitlab.close());

const key = () => `gitlab:${gitlab.url.replace('http://', '')}/${PROJECT_PATH}`;

describe('the project at a glance', () => {
  it('reads it as the overview shows it', async () => {
    expect(await forge.overview()).toMatchObject({
      fullName: PROJECT_PATH,
      url: `${gitlab.url}/${PROJECT_PATH}`,
      description: 'Agents that ship',
      isPrivate: true,
      defaultBranch: 'main',
      stars: 12,
      forks: 3,
      watchers: null,
      openIssues: 1,
      openPullRequests: 1,
      license: 'MIT License',
      topics: ['electron'],
      languages: [
        { name: 'TypeScript', color: null, percent: 80.5 },
        { name: 'CSS', color: null, percent: 19.5 },
      ],
      latestRelease: { tagName: 'v4.6.0', name: 'Winter' },
      contributors: [
        { login: 'Lin Chen', contributions: 120 },
        { login: 'Me Myself', contributions: 40 },
      ],
    });
  });

  it('still shows the project when a side list is switched off there', async () => {
    gitlab.state.override = (request, response) => {
      if (!/languages|contributors|releases|merge_requests/.test(request.path)) return false;
      response.writeHead(403, { 'content-type': 'application/json' });
      response.end('{"message":"403 Forbidden"}');
      return true;
    };
    expect(await forge.overview()).toMatchObject({
      fullName: PROJECT_PATH,
      languages: [],
      contributors: [],
      latestRelease: null,
      openPullRequests: 0,
    });
  });
});

describe('lists', () => {
  it('lists merge requests by state and search', async () => {
    const [mr] = await forge.changes('open');
    expect(mr).toEqual({
      number: 8,
      title: 'Faster start',
      url: `${gitlab.url}/${PROJECT_PATH}/-/merge_requests/8`,
      state: 'OPEN',
      isDraft: false,
      author: 'lin',
      headRefName: 'perf/start',
      baseRefName: 'main',
      reviewDecision: null,
      additions: null,
      deletions: null,
      comments: 2,
      labels: [{ name: 'performance', color: '428bca' }],
      updatedAt: expect.any(String),
    });
    expect(await forge.changes('merged')).toEqual([]);
    expect(await forge.changes('open', 'nothing like it')).toEqual([]);
    expect(await forge.changes('open', 'faster')).toHaveLength(1);
  });

  it('lists, files, closes and reopens issues', async () => {
    expect((await forge.issues('open'))[0]).toMatchObject({
      number: 30,
      state: 'OPEN',
      assignees: ['me'],
      labels: [{ name: 'bug', color: 'd73a4a' }],
    });
    const filed = await forge.createIssue('@me --flag', '"body"');
    expect(gitlab.state.issues[0]).toMatchObject({ title: '@me --flag', description: '"body"' });
    expect(filed.url).toContain(`/-/issues/${filed.number}`);
    await forge.setIssueState(30, 'closed');
    expect((await forge.issues('closed')).map((one) => one.number)).toEqual([30]);
    await forge.setIssueState(30, 'open');
    expect((await forge.issues('open')).map((one) => one.number)).toContain(30);
  });

  it('lists releases and opens one by its tag', async () => {
    expect(await forge.releases()).toEqual([
      expect.objectContaining({
        tagName: 'v4.6.0',
        name: 'Winter',
        isLatest: true,
        isDraft: false,
      }),
    ]);
    const release = await forge.release('v4.6.0');
    expect(release).toMatchObject({ author: 'lin', body: expect.stringContaining('Highlights') });
    expect(release?.assets.map((asset) => asset.name)).toEqual([
      'app-setup.exe',
      'Source code (zip)',
    ]);
    expect(release?.assets[0]).toMatchObject({ size: null, downloadCount: null });
    expect(await forge.release('../../users')).toBeNull();
  });

  it('shows the to-do list as notifications and ticks them off', async () => {
    expect(await forge.notifications()).toMatchObject({
      ok: true,
      notifications: [
        { id: '102', unread: true, type: 'PullRequest', repo: PROJECT_PATH, title: 'Faster start' },
      ],
    });
    expect(await forge.markNotificationRead('102')).toMatchObject({ ok: true });
    expect((await forge.notifications()).notifications).toEqual([]);
    expect(await forge.markNotificationRead('102/../../1')).toMatchObject({ ok: false });
    expect(await forge.markNotificationsRead()).toMatchObject({ ok: true });
  });
});

describe('the merge request of a branch', () => {
  it('has its checks, threads and the ways to merge it', async () => {
    const mr = await forge.branchChange('perf/start');
    expect(mr).toMatchObject({
      number: 8,
      state: 'OPEN',
      base: 'main',
      head: 'perf/start',
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'CLEAN',
      additions: 2,
      deletions: 1,
      mergeMethods: ['merge', 'squash'],
      checks: [
        { name: 'test', workflow: 'test', status: 'completed', conclusion: 'success', runId: 900 },
      ],
    });
    expect(mr?.threads).toEqual([
      {
        id: '8:d1',
        isResolved: false,
        isOutdated: false,
        path: 'src/start.ts',
        line: 2,
        comments: [expect.objectContaining({ author: 'lin', body: 'Is this still needed?' })],
      },
    ]);
  });

  it('does not count a manual job or one that may fail against it', async () => {
    Object.assign(gitlab.state.mergeRequests[0], { head_pipeline: { id: 901 } });
    Object.assign(gitlab.state.jobs[901][1], { allow_failure: true });
    const mr = await forge.branchChange('perf/start');
    expect(mr?.checks.map((check) => [check.name, check.conclusion])).toEqual([
      ['compile', 'success'],
      ['unit', 'neutral'],
      ['deploy', 'neutral'],
    ]);
  });

  it('is null for a branch that never had one, and prefers the open one', async () => {
    expect(await forge.branchChange('main')).toBeNull();
    const [open] = gitlab.state.mergeRequests;
    gitlab.state.mergeRequests.unshift({ ...open, iid: 9, id: 109, state: 'closed' });
    expect((await forge.branchChange('perf/start'))?.number).toBe(8);
  });

  it('ignores one that comes from a fork with the same branch name', async () => {
    Object.assign(gitlab.state.mergeRequests[0], { source_project_id: 999, project_id: 5 });
    expect(await forge.branchChange('perf/start')).toBeNull();
  });

  it('is created, as a draft when asked', async () => {
    gitlab.state.mergeRequests[0].state = 'merged';
    const change = { title: 'Login', body: 'Why', head: 'feat/login', base: 'main' };
    await forge.createChange({ ...change, draft: true });
    expect(gitlab.state.mergeRequests[0]).toMatchObject({
      title: 'Draft: Login',
      description: 'Why',
      source_branch: 'feat/login',
      target_branch: 'main',
      draft: true,
    });
    await expect(forge.createChange({ ...change, draft: false })).rejects.toThrow(/already exists/);
  });

  it('is commented on, answered, resolved and marked ready', async () => {
    await forge.comment(8, 'Nice');
    expect(gitlab.state.notes).toMatchObject([{ iid: 8, body: 'Nice' }]);
    await forge.reply('8:d1', 'Yes, it is');
    await forge.resolveThread('8:d1', true);
    const [thread] = (await forge.branchChange('perf/start'))?.threads ?? [];
    expect(thread.isResolved).toBe(true);
    expect(thread.comments.at(-1)?.body).toBe('Yes, it is');

    gitlab.state.mergeRequests[0].title = 'Draft: Faster start';
    await forge.markReady(8);
    expect(gitlab.state.mergeRequests[0]).toMatchObject({ title: 'Faster start', draft: false });
    await expect(forge.comment(8, '  ')).rejects.toThrow(/empty/);
    await expect(forge.reply('8/../9:d1', 'x')).rejects.toThrow();
  });
});

describe('merging', () => {
  const merges = () => gitlab.seen(/^PUT .*\/merge$/);

  it('merges exactly the commit that was looked at', async () => {
    await forge.merge(8, 'merge');
    expect(merges()[0].body).toEqual({ sha: sha('a'), squash: false });
    expect(gitlab.state.mergeRequests[0].state).toBe('merged');
  });

  it('squashes when asked', async () => {
    await forge.merge(8, 'squash');
    expect(merges()[0].body).toMatchObject({ squash: true });
  });

  it('rebases first when the project needs it, and merges the rebased commit', async () => {
    Object.assign(gitlab.state.project, { merge_method: 'ff' });
    gitlab.state.mergeRequests[0].detailed_merge_status = 'need_rebase';
    await forge.merge(8, 'rebase');
    expect(gitlab.seen(/^PUT .*\/rebase$/)).toHaveLength(1);
    expect(merges()[0].body).toMatchObject({ sha: sha('e') });
  });

  it('says what stands in the way instead of "405 Method Not Allowed"', async () => {
    gitlab.state.mergeRequests[0].detailed_merge_status = 'ci_must_pass';
    await expect(forge.merge(8, 'merge')).rejects.toThrow(/pipeline/i);
    gitlab.state.mergeRequests[0].detailed_merge_status = 'discussions_not_resolved';
    await expect(forge.merge(8, 'merge')).rejects.toThrow(/threads/i);
    expect(gitlab.state.mergeRequests[0].state).toBe('opened');
  });
});

describe('reviews', () => {
  const review = {
    commitId: sha('a'),
    event: 'COMMENT' as const,
    body: 'Looks good overall.',
    comments: [
      { path: 'src/start.ts', line: 2, side: 'RIGHT' as const, body: 'Added line' },
      { path: 'src/start.ts', line: 1, side: 'RIGHT' as const, body: 'Unchanged line' },
    ],
  };

  it('lists what waits on the user, here or on the whole server', async () => {
    const [waiting] = await forge.reviewRequests('repo', 'waiting');
    expect(waiting).toMatchObject({ number: 8, repo: key(), requestedFromYou: true, teams: [] });
    expect(await forge.reviewRequests('repo', 'reviewed')).toEqual([]);
    gitlab.state.reviewers[8][0].state = 'approved';
    expect(await forge.reviewRequests('all', 'waiting')).toEqual([]);
    expect(await forge.reviewRequests('all', 'reviewed')).toHaveLength(1);
  });

  it('opens one with its files and the commit comments are pinned to', async () => {
    expect(await forge.reviewChange(key(), 8)).toMatchObject({
      repo: key(),
      number: 8,
      body: 'Starts twice as fast.',
      headRefOid: sha('a'),
      additions: 2,
      deletions: 1,
      changedFiles: 1,
      commits: 1,
      checks: 'passing',
      files: [{ path: 'src/start.ts', additions: 2, deletions: 1, changeType: 'MODIFIED' }],
    });
    expect(await forge.reviewChange(key(), 999)).toBeNull();
  });

  it('refuses a project on a server that is not connected', async () => {
    await expect(forge.checkRepo('gitlab:evil.test/team/app')).rejects.toThrow();
    await expect(forge.checkRepo('me/app')).rejects.toThrow();
    await expect(forge.checkRepo(key())).resolves.toBeUndefined();
  });

  it('posts line comments with the positions GitLab needs, then the summary', async () => {
    const result = await forge.submitReview(key(), 8, review);
    expect(result.url).toContain('/-/merge_requests/8');
    expect(gitlab.state.drafts).toEqual([]);
    expect(gitlab.state.published.map((one) => one.position)).toEqual([
      {
        position_type: 'text',
        base_sha: sha('b'),
        head_sha: sha('a'),
        start_sha: sha('c'),
        old_path: 'src/start.ts',
        new_path: 'src/start.ts',
        new_line: 2,
      },
      expect.objectContaining({ new_line: 1, old_line: 1 }),
    ]);
    expect(gitlab.state.notes).toMatchObject([{ body: 'Looks good overall.' }]);
  });

  it('takes its drafts back when one is refused, and publishes none of them', async () => {
    gitlab.state.diff = FAKE_DIFF.replace('@@ -1,3 +1,4 @@', '@@ -4,3 +4,4 @@');
    const comments = [
      { path: 'src/start.ts', line: 4, side: 'RIGHT' as const, body: 'fine' },
      { path: 'src/start.ts', line: 5, side: 'RIGHT' as const, body: 'refused' },
    ];
    await expect(forge.submitReview(key(), 8, { ...review, comments })).rejects.toBeInstanceOf(
      LineRefusedError,
    );
    expect(gitlab.state.drafts).toEqual([]);
    expect(gitlab.state.published).toEqual([]);
    expect(gitlab.state.notes).toEqual([]);
  });

  it('refuses line comments when the branch moved since', async () => {
    const moved = { ...review, commitId: sha('9') };
    await expect(forge.submitReview(key(), 8, moved)).rejects.toBeInstanceOf(LineRefusedError);
  });

  it('never publishes drafts the user left on GitLab', async () => {
    gitlab.state.drafts.push({ id: 1, note: 'my own draft' });
    await forge.submitReview(key(), 8, review);
    expect(gitlab.state.drafts).toEqual([{ id: 1, note: 'my own draft' }]);
  });

  it('approves the commit that was reviewed', async () => {
    const approval = { ...review, event: 'APPROVE' as const, comments: [], body: '' };
    await forge.submitReview(key(), 8, approval);
    expect(gitlab.seen(/approve$/)[0].body).toEqual({ sha: sha('a') });
    expect(gitlab.state.notes).toEqual([]);
    expect((await forge.branchChange('perf/start'))?.reviewDecision).toBe('APPROVED');
  });

  it('requests changes, and says so when the server would not mark them', async () => {
    const changes = { ...review, event: 'REQUEST_CHANGES' as const };
    expect(await forge.submitReview(key(), 8, changes)).not.toHaveProperty('note');
    expect(gitlab.state.reviewers[8][0].state).toBe('requested_changes');

    gitlab.state.requestChanges = 'refused';
    expect((await forge.submitReview(key(), 8, changes)).note).toMatch(/changes requested/i);

    // A server that does not know the command posts it as a comment, which is taken back.
    gitlab.state.requestChanges = 'text';
    gitlab.state.notes = [];
    expect((await forge.submitReview(key(), 8, changes)).note).toMatch(/changes requested/i);
    expect(gitlab.state.notes.map((one) => one.body)).toEqual(['Looks good overall.']);
  });
});

describe('the diff', () => {
  it('is the raw one, or built from the list on a server without it', async () => {
    expect(await forge.diff(8)).toBe(FAKE_DIFF);
    gitlab.state.rawDiffs = false;
    expect(await forge.diff(8, key())).toContain('+++ b/src/start.ts\n@@ -1,3 +1,4 @@');
  });
});

describe('a server that can not be asked', () => {
  const bare = (clientFor: () => Promise<never | null>) =>
    createGitlabForge({
      repo: { kind: 'gitlab', baseUrl: 'https://git.corp.example', path: 'team/app' },
      servers: async () => [],
      clientFor,
    });

  it('says what to do about it', async () => {
    expect(await bare(async () => null).unavailable()).toMatchObject({
      authenticated: false,
      access: 'connect',
      error: expect.stringContaining('git.corp.example'),
    });
    const locked = bare(async () => {
      throw new GitlabLockedError();
    });
    expect(await locked.unavailable()).toMatchObject({ access: 'locked' });
    expect(await forge.unavailable()).toBeNull();
  });

  it('tells a dead token from any other failure', async () => {
    gitlab.state.override = (_request, response) => {
      response.writeHead(401, { 'content-type': 'application/json' });
      response.end('{"message":"401 Unauthorized"}');
      return true;
    };
    const error = await forge.overview().catch((caught: unknown) => caught);
    expect(forge.explain(error)).toMatchObject({ authenticated: false, access: 'token' });
    expect(forge.explain(new Error('boom'))).toEqual({ authenticated: true, message: 'boom' });
  });

  it('changes the default branch on the server', async () => {
    await forge.setDefaultBranch('develop');
    expect(gitlab.state.project.default_branch).toBe('develop');
  });
});

describe('a server behind a proxy that refuses encoded slashes', () => {
  // A self-hosted GitLab behind Apache with `AllowEncodedSlashes Off` answers any address with
  // `%2F` in its path with Apache's own HTML 404. Naming the project `team%2Fsub%2Fapp` once broke
  // every tab of the GitLab view there with "GitLab could not find that".
  const encodedSlash = () => gitlab.requests.filter((one) => /%2f/i.test(one.path));

  it('opens every tab without an encoded slash in any address', async () => {
    gitlab.state.releases.push({
      ...gitlab.state.releases[0],
      name: 'Hotfix',
      tag_name: 'release/4.5',
    });
    gitlab.state.project.ci_config_path = 'ci/main.yml';
    gitlab.state.files = { 'ci/main.yml': 'test:\n  script: x' };

    expect(await forge.overview()).toMatchObject({ fullName: PROJECT_PATH });
    expect(await forge.changes('open')).toHaveLength(1);
    expect((await forge.reviewRequests('repo', 'waiting'))[0]).toMatchObject({ number: 8 });
    expect((await forge.reviewRequests('all', 'waiting'))[0]).toMatchObject({ repo: key() });
    expect(await forge.reviewChange(key(), 8)).toMatchObject({ number: 8 });
    expect(await forge.issues('open')).toHaveLength(1);
    expect(await forge.releases()).toHaveLength(2);
    expect(await forge.release('release/4.5')).toMatchObject({ name: 'Hotfix' });
    expect(await forge.release('v4.6.0')).toMatchObject({ name: 'Winter' });
    expect((await forge.notifications()).ok).toBe(true);
    expect(await forge.branchChange('perf/start')).toMatchObject({ number: 8 });
    expect(await forge.diff(8)).toBe(FAKE_DIFF);

    expect(encodedSlash()).toEqual([]);
    // The project is named by its id, found once through GraphQL.
    expect(gitlab.seen(/^GET projects\/5$/).length).toBeGreaterThan(0);
    expect(gitlab.seen(/^POST \/api\/graphql$/)).toHaveLength(1);
  });

  it('still finds the project by its path where GraphQL is off and the proxy lets it through', async () => {
    gitlab.state.graphql = false;
    gitlab.state.encodedSlashes = 'accepted';
    expect(await forge.overview()).toMatchObject({ fullName: PROJECT_PATH });
    expect(await forge.issues('open')).toHaveLength(1);
    expect(gitlab.seen(/^GET projects\/team%2Fsub%2Fapp$/)).toHaveLength(1);
  });

  it('names the project it can not find, rather than "that"', async () => {
    const elsewhere = createGitlabForge({
      repo: { kind: 'gitlab', baseUrl: gitlab.url, path: 'team/gone' },
      servers: async () => [{ baseUrl: gitlab.url, sshHost: null }],
      clientFor: async () =>
        createGitlabClient({
          baseUrl: gitlab.url,
          token: GITLAB_TOKEN,
          transport: (url, init) => fetch(url, init),
          sleep: async () => undefined,
        }),
      sleep: async () => undefined,
    });
    await expect(elsewhere.overview()).rejects.toThrow(
      'GitLab could not find the project team/gone. It may have been moved or deleted, or your account can not see it.',
    );
    // The server itself is fine, so the view is not told to reconnect.
    expect(await elsewhere.unavailable()).toBeNull();
  });
});

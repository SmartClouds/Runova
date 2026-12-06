import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The GitHub view reads through GraphQL and writes through the REST API. The gh boundary is
 * stubbed, so these tests are about what is asked for and how GitHub's answer is reshaped. User
 * text (a search, an issue title) only ever travels as a GraphQL variable or a raw `-f` field,
 * never as its own argv token that gh could read as a flag.
 */

const gh = vi.hoisted(() => ({
  ghGraphql: vi.fn(),
  ghApi: vi.fn(),
}));
vi.mock('./githubCli', async (importOriginal) => ({
  ghErrorMessage: (await importOriginal<typeof import('./githubCli')>()).ghErrorMessage,
  ...gh,
}));

const {
  createIssue,
  listIssues,
  listPullRequests,
  listReleases,
  listReviewRequests,
  readRelease,
  readRepoOverview,
  readReviewPullRequest,
  setIssueState,
} = await import('./githubHub');

const REPO = { owner: 'acme', repo: 'app' };

beforeEach(() => {
  vi.resetAllMocks();
});

function repositoryPayload(overrides: Record<string, unknown> = {}) {
  return {
    repository: {
      nameWithOwner: 'acme/app',
      url: 'https://github.com/acme/app',
      description: 'The app',
      homepageUrl: '',
      isPrivate: false,
      isFork: false,
      isArchived: false,
      pushedAt: '2026-12-01T10:00:00Z',
      defaultBranchRef: { name: 'master' },
      stargazerCount: 42,
      forkCount: 3,
      watchers: { totalCount: 5 },
      issues: { totalCount: 7 },
      pullRequests: { totalCount: 2 },
      licenseInfo: { spdxId: 'MIT', name: 'MIT License' },
      repositoryTopics: { nodes: [{ topic: { name: 'electron' } }, { topic: { name: 'ai' } }] },
      languages: {
        totalSize: 1000,
        edges: [
          { size: 700, node: { name: 'TypeScript', color: '#3178c6' } },
          { size: 250, node: { name: 'Rust', color: '#dea584' } },
          { size: 50, node: { name: 'Shell', color: null } },
        ],
      },
      latestRelease: {
        name: 'v4.6.0',
        tagName: 'v4.6.0',
        publishedAt: '2026-11-30T09:00:00Z',
        url: 'https://github.com/acme/app/releases/tag/v4.6.0',
      },
      ...overrides,
    },
  };
}

describe('readRepoOverview', () => {
  it('reshapes the repository and its top contributors', async () => {
    gh.ghGraphql.mockResolvedValue(repositoryPayload());
    gh.ghApi.mockResolvedValue([
      { login: 'ada', contributions: 120, type: 'User' },
      { login: 'dependabot[bot]', contributions: 9, type: 'Bot' },
    ]);

    await expect(readRepoOverview(REPO)).resolves.toEqual({
      fullName: 'acme/app',
      url: 'https://github.com/acme/app',
      description: 'The app',
      homepageUrl: null,
      isPrivate: false,
      isFork: false,
      isArchived: false,
      defaultBranch: 'master',
      stars: 42,
      forks: 3,
      watchers: 5,
      openIssues: 7,
      openPullRequests: 2,
      license: 'MIT',
      topics: ['electron', 'ai'],
      languages: [
        { name: 'TypeScript', color: '#3178c6', percent: 70 },
        { name: 'Rust', color: '#dea584', percent: 25 },
        { name: 'Shell', color: null, percent: 5 },
      ],
      latestRelease: {
        name: 'v4.6.0',
        tagName: 'v4.6.0',
        publishedAt: '2026-11-30T09:00:00Z',
        url: 'https://github.com/acme/app/releases/tag/v4.6.0',
      },
      pushedAt: '2026-12-01T10:00:00Z',
      contributors: [
        { login: 'ada', contributions: 120 },
        { login: 'dependabot[bot]', contributions: 9 },
      ],
    });
    expect(gh.ghGraphql).toHaveBeenCalledWith(expect.stringContaining('repository('), {
      owner: 'acme',
      name: 'app',
    });
    expect(gh.ghApi).toHaveBeenCalledWith('repos/acme/app/contributors?per_page=8');
  });

  it('copes with an empty repository: no languages, release, licence or contributors', async () => {
    gh.ghGraphql.mockResolvedValue(
      repositoryPayload({
        description: null,
        defaultBranchRef: null,
        licenseInfo: null,
        repositoryTopics: { nodes: [] },
        languages: { totalSize: 0, edges: [] },
        latestRelease: null,
      }),
    );
    // GitHub answers an empty repository's contributors with 204 and no body.
    gh.ghApi.mockRejectedValue(new SyntaxError('Unexpected end of JSON input'));

    const overview = await readRepoOverview(REPO);
    expect(overview).toMatchObject({
      description: null,
      defaultBranch: null,
      license: null,
      topics: [],
      languages: [],
      latestRelease: null,
      contributors: [],
    });
  });

  it('falls back to the licence name when GitHub has no SPDX id for it', async () => {
    gh.ghGraphql.mockResolvedValue(
      repositoryPayload({ licenseInfo: { spdxId: 'NOASSERTION', name: 'Custom licence' } }),
    );
    gh.ghApi.mockResolvedValue([]);
    expect((await readRepoOverview(REPO)).license).toBe('Custom licence');
  });

  it('throws when the repository is not there', async () => {
    gh.ghGraphql.mockResolvedValue({ repository: null });
    gh.ghApi.mockResolvedValue([]);
    await expect(readRepoOverview(REPO)).rejects.toThrow(/acme\/app/);
  });
});

const PR_NODE = {
  number: 12,
  title: 'Add the GitHub view',
  url: 'https://github.com/acme/app/pull/12',
  state: 'OPEN',
  isDraft: true,
  updatedAt: '2026-12-01T08:00:00Z',
  author: { login: 'ada' },
  headRefName: 'feature/github',
  baseRefName: 'master',
  reviewDecision: 'REVIEW_REQUIRED',
  additions: 120,
  deletions: 8,
  comments: { totalCount: 3 },
  labels: { nodes: [{ name: 'ui', color: 'a2eeef' }] },
  repository: { nameWithOwner: 'acme/app' },
};

describe('listPullRequests', () => {
  it('lists by state, newest activity first, without a search', async () => {
    gh.ghGraphql.mockResolvedValue({ repository: { pullRequests: { nodes: [PR_NODE] } } });

    await expect(listPullRequests(REPO, 'open')).resolves.toEqual([
      {
        number: 12,
        title: 'Add the GitHub view',
        url: 'https://github.com/acme/app/pull/12',
        state: 'OPEN',
        isDraft: true,
        author: 'ada',
        headRefName: 'feature/github',
        baseRefName: 'master',
        reviewDecision: 'REVIEW_REQUIRED',
        additions: 120,
        deletions: 8,
        comments: 3,
        labels: [{ name: 'ui', color: 'a2eeef' }],
        updatedAt: '2026-12-01T08:00:00Z',
      },
    ]);
    const [query, variables] = gh.ghGraphql.mock.calls[0];
    expect(query).toContain('pullRequests(');
    expect(query).toContain('UPDATED_AT');
    expect(variables).toEqual({ owner: 'acme', name: 'app', states: 'OPEN' });
  });

  it('asks for merged and closed separately', async () => {
    gh.ghGraphql.mockResolvedValue({ repository: { pullRequests: { nodes: [] } } });
    await listPullRequests(REPO, 'merged');
    await listPullRequests(REPO, 'closed');
    expect(gh.ghGraphql.mock.calls.map(([, variables]) => variables.states)).toEqual([
      'MERGED',
      'CLOSED',
    ]);
  });

  it('sends a search as one GraphQL variable, scoped to the repo, even when it looks like a flag', async () => {
    gh.ghGraphql.mockResolvedValue({ search: { nodes: [PR_NODE] } });
    const hostile = '--repo evil/x "; DROP TABLE x; --';

    await listPullRequests(REPO, 'merged', hostile);

    const [query, variables] = gh.ghGraphql.mock.calls[0];
    expect(query).toContain('search(');
    expect(variables).toEqual({
      search: `repo:acme/app is:pr is:merged sort:updated-desc ${hostile}`,
    });
  });

  it('drops search hits from other repositories', async () => {
    gh.ghGraphql.mockResolvedValue({
      search: {
        nodes: [
          PR_NODE,
          { ...PR_NODE, number: 99, repository: { nameWithOwner: 'evil/x' } },
          // Search can return an empty object for a hit it cannot show.
          {},
        ],
      },
    });
    const prs = await listPullRequests(REPO, 'open', 'repo:evil/x');
    expect(prs.map((pr) => pr.number)).toEqual([12]);
  });

  it('treats a blank search as no search', async () => {
    gh.ghGraphql.mockResolvedValue({ repository: { pullRequests: { nodes: [] } } });
    await listPullRequests(REPO, 'open', '   ');
    expect(gh.ghGraphql.mock.calls[0][0]).not.toContain('search(');
  });
});

const REVIEW_NODE = {
  ...PR_NODE,
  isDraft: false,
  createdAt: '2026-11-30T08:00:00Z',
  reviewRequests: {
    nodes: [
      { requestedReviewer: { __typename: 'User', login: 'me' } },
      { requestedReviewer: { __typename: 'Team', name: 'Web' } },
      { requestedReviewer: null },
    ],
  },
};

describe('listReviewRequests', () => {
  it('asks for open pull requests waiting on the user in this repository', async () => {
    gh.ghGraphql.mockResolvedValue({ viewer: { login: 'me' }, search: { nodes: [REVIEW_NODE] } });

    const items = await listReviewRequests(REPO, 'waiting');

    const [query, variables] = gh.ghGraphql.mock.calls[0];
    expect(query).toContain('viewer { login }');
    expect(query).toContain('reviewRequests(');
    expect(variables).toEqual({
      search: 'is:pr is:open archived:false review-requested:@me sort:updated-desc repo:acme/app',
    });
    expect(items).toEqual([
      expect.objectContaining({
        number: 12,
        repo: 'acme/app',
        author: 'ada',
        createdAt: '2026-11-30T08:00:00Z',
        requestedFromYou: true,
        teams: ['Web'],
        comments: 3,
      }),
    ]);
  });

  it('lists the ones the user reviewed, without their own pull requests', async () => {
    gh.ghGraphql.mockResolvedValue({ viewer: { login: 'me' }, search: { nodes: [] } });
    await listReviewRequests(REPO, 'reviewed');
    expect(gh.ghGraphql.mock.calls[0][1].search).toBe(
      'is:pr is:open archived:false reviewed-by:@me -author:@me sort:updated-desc repo:acme/app',
    );
  });

  it('searches every repository when there is no repository to scope to', async () => {
    gh.ghGraphql.mockResolvedValue({
      viewer: { login: 'me' },
      search: {
        nodes: [
          { ...REVIEW_NODE, repository: { nameWithOwner: 'other/lib' } },
          { ...REVIEW_NODE, number: 4, reviewRequests: { nodes: [] } },
        ],
      },
    });

    const items = await listReviewRequests(null, 'waiting');

    expect(gh.ghGraphql.mock.calls[0][1].search).toBe(
      'is:pr is:open archived:false review-requested:@me sort:updated-desc',
    );
    expect(items.map((item) => [item.repo, item.requestedFromYou])).toEqual([
      ['other/lib', true],
      ['acme/app', false],
    ]);
  });

  it('keeps a search as one variable and drops hits from other repositories when scoped', async () => {
    gh.ghGraphql.mockResolvedValue({
      viewer: { login: 'me' },
      search: {
        nodes: [REVIEW_NODE, { ...REVIEW_NODE, repository: { nameWithOwner: 'evil/x' } }, {}],
      },
    });
    const hostile = 'repo:evil/x --flag "; DROP TABLE x; --';

    const items = await listReviewRequests(REPO, 'waiting', hostile);

    expect(gh.ghGraphql.mock.calls[0][1]).toEqual({
      search: `is:pr is:open archived:false review-requested:@me sort:updated-desc repo:acme/app ${hostile}`,
    });
    expect(items.map((item) => item.repo)).toEqual(['acme/app']);
  });

  it('matches the viewer whatever the case of the login', async () => {
    gh.ghGraphql.mockResolvedValue({
      viewer: { login: 'Me' },
      search: { nodes: [REVIEW_NODE] },
    });
    const [item] = await listReviewRequests(REPO, 'waiting');
    expect(item.requestedFromYou).toBe(true);
  });
});

const REVIEW_PR = {
  number: 12,
  title: 'Add the GitHub view',
  url: 'https://github.com/acme/app/pull/12',
  body: 'It adds **things**.',
  state: 'OPEN',
  isDraft: false,
  createdAt: '2026-11-30T08:00:00Z',
  updatedAt: '2026-12-01T08:00:00Z',
  author: { login: 'ada' },
  headRefName: 'feature/github',
  baseRefName: 'master',
  headRefOid: 'abc123',
  additions: 120,
  deletions: 8,
  changedFiles: 2,
  reviewDecision: 'REVIEW_REQUIRED',
  viewerLatestReview: { state: 'COMMENTED', submittedAt: '2026-12-01T09:00:00Z' },
  commits: { totalCount: 3, nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] },
  files: {
    nodes: [
      { path: 'src/a.ts', additions: 100, deletions: 8, changeType: 'MODIFIED' },
      { path: 'src/b.ts', additions: 20, deletions: 0, changeType: 'ADDED' },
    ],
  },
};

describe('readReviewPullRequest', () => {
  it("reads one pull request with its files, checks and the user's last review", async () => {
    gh.ghGraphql.mockResolvedValue({ repository: { pullRequest: REVIEW_PR } });

    const pr = await readReviewPullRequest({ owner: 'other', repo: 'lib' }, 12);

    const [query, variables] = gh.ghGraphql.mock.calls[0];
    expect(query).toContain('pullRequest(number: $number)');
    expect(query).toContain('viewerLatestReview');
    expect(variables).toEqual({ owner: 'other', name: 'lib', number: 12 });
    expect(pr).toEqual({
      repo: 'other/lib',
      number: 12,
      title: 'Add the GitHub view',
      url: 'https://github.com/acme/app/pull/12',
      body: 'It adds **things**.',
      author: 'ada',
      isDraft: false,
      state: 'OPEN',
      headRefName: 'feature/github',
      baseRefName: 'master',
      headRefOid: 'abc123',
      additions: 120,
      deletions: 8,
      changedFiles: 2,
      commits: 3,
      checks: 'failing',
      reviewDecision: 'REVIEW_REQUIRED',
      viewerReview: { state: 'COMMENTED', submittedAt: '2026-12-01T09:00:00Z' },
      files: [
        { path: 'src/a.ts', additions: 100, deletions: 8, changeType: 'MODIFIED' },
        { path: 'src/b.ts', additions: 20, deletions: 0, changeType: 'ADDED' },
      ],
      createdAt: '2026-11-30T08:00:00Z',
      updatedAt: '2026-12-01T08:00:00Z',
    });
  });

  it('maps the check states and copes with no checks, body or review', async () => {
    const states = [
      ['SUCCESS', 'passing'],
      ['ERROR', 'failing'],
      ['PENDING', 'pending'],
      ['EXPECTED', 'pending'],
    ] as const;
    for (const [state, checks] of states) {
      gh.ghGraphql.mockResolvedValueOnce({
        repository: {
          pullRequest: {
            ...REVIEW_PR,
            commits: { totalCount: 1, nodes: [{ commit: { statusCheckRollup: { state } } }] },
          },
        },
      });
      await expect(readReviewPullRequest(REPO, 12)).resolves.toMatchObject({ checks });
    }
    gh.ghGraphql.mockResolvedValueOnce({
      repository: {
        pullRequest: {
          ...REVIEW_PR,
          body: null,
          author: null,
          viewerLatestReview: null,
          commits: { totalCount: 0, nodes: [] },
          files: null,
        },
      },
    });
    await expect(readReviewPullRequest(REPO, 12)).resolves.toMatchObject({
      body: '',
      author: null,
      checks: null,
      viewerReview: null,
      files: [],
    });
  });

  it('returns null when there is no such pull request', async () => {
    gh.ghGraphql.mockResolvedValue({ repository: { pullRequest: null } });
    await expect(readReviewPullRequest(REPO, 999)).resolves.toBeNull();
  });
});

const ISSUE_NODE = {
  number: 30,
  title: 'Crash on start',
  url: 'https://github.com/acme/app/issues/30',
  state: 'OPEN',
  updatedAt: '2026-11-29T08:00:00Z',
  author: null,
  comments: { totalCount: 1 },
  labels: { nodes: [{ name: 'bug', color: 'd73a4a' }] },
  assignees: { nodes: [{ login: 'ada' }, { login: 'lin' }] },
  repository: { nameWithOwner: 'acme/app' },
};

describe('listIssues', () => {
  it('lists by state and keeps a deleted author as null', async () => {
    gh.ghGraphql.mockResolvedValue({ repository: { issues: { nodes: [ISSUE_NODE] } } });

    await expect(listIssues(REPO, 'closed')).resolves.toEqual([
      {
        number: 30,
        title: 'Crash on start',
        url: 'https://github.com/acme/app/issues/30',
        state: 'OPEN',
        author: null,
        comments: 1,
        labels: [{ name: 'bug', color: 'd73a4a' }],
        assignees: ['ada', 'lin'],
        updatedAt: '2026-11-29T08:00:00Z',
      },
    ]);
    expect(gh.ghGraphql.mock.calls[0][1]).toEqual({ owner: 'acme', name: 'app', states: 'CLOSED' });
  });

  it('searches issues only, in this repo', async () => {
    gh.ghGraphql.mockResolvedValue({ search: { nodes: [ISSUE_NODE] } });
    await listIssues(REPO, 'open', "' OR '1'='1");
    expect(gh.ghGraphql.mock.calls[0][1]).toEqual({
      search: "repo:acme/app is:issue is:open sort:updated-desc ' OR '1'='1",
    });
  });
});

describe('listReleases', () => {
  it('lists releases with their flags', async () => {
    gh.ghGraphql.mockResolvedValue({
      repository: {
        releases: {
          nodes: [
            {
              name: '',
              tagName: 'v4.6.0',
              url: 'https://github.com/acme/app/releases/tag/v4.6.0',
              isLatest: true,
              isDraft: false,
              isPrerelease: false,
              publishedAt: '2026-11-30T09:00:00Z',
              createdAt: '2026-11-30T08:00:00Z',
            },
          ],
        },
      },
    });

    await expect(listReleases(REPO)).resolves.toEqual([
      {
        // An unnamed release goes by its tag, as GitHub shows it.
        name: 'v4.6.0',
        tagName: 'v4.6.0',
        url: 'https://github.com/acme/app/releases/tag/v4.6.0',
        isLatest: true,
        isDraft: false,
        isPrerelease: false,
        publishedAt: '2026-11-30T09:00:00Z',
        createdAt: '2026-11-30T08:00:00Z',
      },
    ]);
  });
});

describe('readRelease', () => {
  it('reads the notes and assets of one tag, passed as a variable', async () => {
    gh.ghGraphql.mockResolvedValue({
      repository: {
        release: {
          name: 'Winter',
          tagName: 'v4.6.0',
          url: 'https://github.com/acme/app/releases/tag/v4.6.0',
          author: { login: 'ada' },
          description: '## Changes\n- faster',
          isDraft: false,
          isPrerelease: true,
          publishedAt: '2026-11-30T09:00:00Z',
          releaseAssets: {
            nodes: [
              {
                name: 'app.exe',
                size: 1048576,
                downloadCount: 12,
                downloadUrl: 'https://github.com/acme/app/releases/download/v4.6.0/app.exe',
              },
            ],
          },
        },
      },
    });

    await expect(readRelease(REPO, 'v4.6.0')).resolves.toEqual({
      name: 'Winter',
      tagName: 'v4.6.0',
      url: 'https://github.com/acme/app/releases/tag/v4.6.0',
      author: 'ada',
      body: '## Changes\n- faster',
      isDraft: false,
      isPrerelease: true,
      publishedAt: '2026-11-30T09:00:00Z',
      assets: [
        {
          name: 'app.exe',
          size: 1048576,
          downloadCount: 12,
          url: 'https://github.com/acme/app/releases/download/v4.6.0/app.exe',
        },
      ],
    });
    expect(gh.ghGraphql.mock.calls[0][1]).toEqual({ owner: 'acme', name: 'app', tag: 'v4.6.0' });
  });

  it('returns null for a tag with no release', async () => {
    gh.ghGraphql.mockResolvedValue({ repository: { release: null } });
    await expect(readRelease(REPO, 'nope')).resolves.toBeNull();
  });
});

describe('createIssue', () => {
  it('sends the title and body as raw fields, so text starting with @ or - stays text', async () => {
    gh.ghApi.mockResolvedValue({ number: 31, html_url: 'https://github.com/acme/app/issues/31' });

    await expect(createIssue(REPO, '-x crash', '@/etc/passwd')).resolves.toEqual({
      number: 31,
      url: 'https://github.com/acme/app/issues/31',
    });
    expect(gh.ghApi).toHaveBeenCalledWith('repos/acme/app/issues', [
      '-f',
      'title=-x crash',
      '-f',
      'body=@/etc/passwd',
    ]);
  });
});

describe('setIssueState', () => {
  it('closes and reopens with a PATCH', async () => {
    gh.ghApi.mockResolvedValue({ number: 30, html_url: 'https://github.com/acme/app/issues/30' });

    await setIssueState(REPO, 30, 'closed');
    await setIssueState(REPO, 30, 'open');

    expect(gh.ghApi.mock.calls).toEqual([
      ['repos/acme/app/issues/30', ['-X', 'PATCH', '-f', 'state=closed']],
      ['repos/acme/app/issues/30', ['-X', 'PATCH', '-f', 'state=open']],
    ]);
  });
});

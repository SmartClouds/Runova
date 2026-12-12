import type { GitChangeEntry, Project, PullRequestInfo, WorktreeInfo } from '@runova/core';
import type {
  GitBranchInfo,
  GitCommitInfo,
  GithubHubResult,
  GithubIssueListItem,
  GithubNotificationItem,
  GithubPrListItem,
  GithubReleaseDetails,
  GithubReleaseItem,
  GithubRepoOverview,
  GithubReviewPullRequest,
  GithubReviewRequestItem,
  GithubWorkflowRunInfo,
  GitStashEntry,
  PullRequestStatus,
  RequestedReviewFinding,
  WorkspaceGitState,
} from '@shared/apiTypes';
import { vi } from 'vitest';
import { runTone } from '@/components/pipelines/runStatus';
import type { PipelineRow, PipelinesState, PipelinesView } from '../../usePipelineStatus';

/** Shared data for the GitHub view's tests: one repository, as GitHub would describe it. */

export const project = { id: 'p1', name: 'App', folderPath: 'C:\\work\\app' } as Project;

export function ok<T>(data: T): GithubHubResult<T> {
  return { ok: true, cliAvailable: true, authenticated: true, onGithub: true, data };
}

export const overview: GithubRepoOverview = {
  fullName: 'acme/app',
  url: 'https://github.com/acme/app',
  description: 'Agents that ship',
  homepageUrl: 'https://acme.dev',
  isPrivate: false,
  isFork: false,
  isArchived: false,
  defaultBranch: 'master',
  stars: 1234,
  forks: 56,
  watchers: 7,
  openIssues: 12,
  openPullRequests: 3,
  license: 'MIT',
  topics: ['electron', 'agents'],
  languages: [
    { name: 'TypeScript', color: '#3178c6', percent: 70 },
    { name: 'Rust', color: '#dea584', percent: 25 },
  ],
  latestRelease: {
    name: 'Winter',
    tagName: 'v4.6.0',
    publishedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    url: 'https://github.com/acme/app/releases/tag/v4.6.0',
  },
  pushedAt: new Date(Date.now() - 3_600_000).toISOString(),
  contributors: [
    { login: 'ada', contributions: 120 },
    { login: 'lin', contributions: 30 },
  ],
};

export const openPr: PullRequestInfo = {
  number: 7,
  title: 'Add the GitHub view',
  url: 'https://github.com/acme/app/pull/7',
  state: 'OPEN',
  isDraft: false,
  base: 'master',
  head: 'feature',
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  reviewDecision: null,
  additions: 10,
  deletions: 2,
  checks: [],
  threads: [],
};

export function prStatus(pr: PullRequestInfo | null = openPr): PullRequestStatus {
  return {
    cliAvailable: true,
    authenticated: true,
    github: { owner: 'acme', repo: 'app' },
    branch: 'feature',
    defaultBranch: 'master',
    onDefaultBranch: false,
    ahead: 0,
    hasUpstream: true,
    dirty: false,
    pr,
  };
}

export function prItem(overrides: Partial<GithubPrListItem> = {}): GithubPrListItem {
  return {
    number: 7,
    title: 'Add the GitHub view',
    url: 'https://github.com/acme/app/pull/7',
    state: 'OPEN',
    isDraft: false,
    author: 'ada',
    headRefName: 'feature',
    baseRefName: 'master',
    reviewDecision: 'APPROVED',
    additions: 10,
    deletions: 2,
    comments: 4,
    labels: [{ name: 'ui', color: 'a2eeef' }],
    updatedAt: new Date(Date.now() - 3_600_000).toISOString(),
    ...overrides,
  };
}

export function issueItem(overrides: Partial<GithubIssueListItem> = {}): GithubIssueListItem {
  return {
    number: 30,
    title: 'Crash on start',
    url: 'https://github.com/acme/app/issues/30',
    state: 'OPEN',
    author: 'lin',
    comments: 2,
    labels: [{ name: 'bug', color: 'd73a4a' }],
    assignees: ['ada'],
    updatedAt: new Date(Date.now() - 86_400_000).toISOString(),
    ...overrides,
  };
}

export function releaseItem(overrides: Partial<GithubReleaseItem> = {}): GithubReleaseItem {
  return {
    name: 'Winter',
    tagName: 'v4.6.0',
    url: 'https://github.com/acme/app/releases/tag/v4.6.0',
    isLatest: true,
    isDraft: false,
    isPrerelease: false,
    publishedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    ...overrides,
  };
}

export function releaseDetails(
  overrides: Partial<GithubReleaseDetails> = {},
): GithubReleaseDetails {
  return {
    name: 'Winter',
    tagName: 'v4.6.0',
    url: 'https://github.com/acme/app/releases/tag/v4.6.0',
    author: 'ada',
    body: '## Changes\n\n- Faster start',
    isDraft: false,
    isPrerelease: false,
    publishedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    assets: [
      {
        name: 'Runova-Setup.exe',
        size: 5 * 1024 * 1024,
        downloadCount: 321,
        url: 'https://github.com/acme/app/releases/download/v4.6.0/Runova-Setup.exe',
      },
    ],
    ...overrides,
  };
}

export function notification(
  overrides: Partial<GithubNotificationItem> = {},
): GithubNotificationItem {
  return {
    id: '1',
    unread: true,
    reason: 'review_requested',
    title: 'Add the GitHub view',
    type: 'PullRequest',
    repo: 'acme/app',
    updatedAt: new Date(Date.now() - 3_600_000).toISOString(),
    url: 'https://github.com/acme/app/pull/7',
    ...overrides,
  };
}

/** The local repository as the panel reads it: on `feature`, tracking origin, nothing changed. */
export function gitState(overrides: Partial<WorkspaceGitState> = {}): WorkspaceGitState {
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
  };
}

export function change(path: string, overrides: Partial<GitChangeEntry> = {}): GitChangeEntry {
  return { path, status: 'M', additions: 3, deletions: 1, ...overrides };
}

export function worktree(
  id: string,
  branch: string,
  overrides: Partial<WorktreeInfo> = {},
): WorktreeInfo {
  return {
    id,
    projectId: 'p1',
    path: `C:\\work\\app.worktrees\\${branch}`,
    branch,
    baseBranch: 'master',
    createdAt: '2026-11-25T00:00:00.000Z',
    createdByApp: true,
    missing: false,
    locked: false,
    status: { changes: 0, ahead: 0, behind: 0, merged: true, unpushed: null },
    ...overrides,
  };
}

export function stash(index: number, overrides: Partial<GitStashEntry> = {}): GitStashEntry {
  return {
    ref: `stash@{${index}}`,
    index,
    message: `WIP on feature: abc1234 Stash ${index}`,
    hash: `${String(index).repeat(7)}`.padEnd(40, 'a'),
    ...overrides,
  };
}

export function branch(name: string, overrides: Partial<GitBranchInfo> = {}): GitBranchInfo {
  return { name, local: true, remote: true, ...overrides };
}

export function commit(n: number, overrides: Partial<GitCommitInfo> = {}): GitCommitInfo {
  const hash = String(n).repeat(40).slice(0, 40);
  return {
    hash,
    shortHash: hash.slice(0, 7),
    author: 'Ada',
    date: new Date(Date.now() - n * 3_600_000).toISOString(),
    subject: `Commit number ${n}`,
    parents: [],
    tags: [],
    ...overrides,
  };
}

export function pipelineRow(
  id: number,
  name: string,
  state: Pick<GithubWorkflowRunInfo, 'status' | 'conclusion'>,
): PipelineRow {
  const run: GithubWorkflowRunInfo = {
    id: id * 100,
    workflowId: id,
    name,
    displayTitle: `${name} commit`,
    runNumber: id,
    headBranch: 'master',
    htmlUrl: `https://github.com/acme/app/actions/runs/${id * 100}`,
    createdAt: new Date(Date.now() - 3_600_000).toISOString(),
    updatedAt: new Date(Date.now() - 3_600_000).toISOString(),
    ...state,
  };
  return {
    workflow: {
      id,
      name,
      path: `.github/workflows/${name.toLowerCase()}.yml`,
      state: 'active',
      htmlUrl: `https://github.com/acme/app/actions/workflows/${name.toLowerCase()}.yml`,
      badgeUrl: '',
      dispatchable: false,
      dispatchInputs: [],
    },
    run,
    tone: runTone(run),
  };
}

export const failingRow = pipelineRow(1, 'CD', { status: 'completed', conclusion: 'failure' });
export const passingRow = pipelineRow(2, 'Nightly', { status: 'completed', conclusion: 'success' });

export function pipelines(view?: PipelinesView): PipelinesState {
  return {
    view: view ?? { kind: 'ready', rows: [failingRow, passingRow], repo: 'acme/app' },
    retry: vi.fn(),
    retrying: false,
    refresh: vi.fn(),
    fetching: false,
  };
}

/** A pull request a coworker asked the user to review. */
export function reviewItem(
  overrides: Partial<GithubReviewRequestItem> = {},
): GithubReviewRequestItem {
  return {
    ...prItem({
      number: 21,
      title: 'Add the login page',
      url: 'https://github.com/acme/app/pull/21',
      author: 'sara',
      headRefName: 'feature/login',
      baseRefName: 'master',
      reviewDecision: 'REVIEW_REQUIRED',
      additions: 140,
      deletions: 12,
      labels: [],
      updatedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    }),
    repo: 'acme/app',
    createdAt: new Date(Date.now() - 26 * 3_600_000).toISOString(),
    requestedFromYou: true,
    teams: [],
    ...overrides,
  };
}

export function reviewPr(
  overrides: Partial<GithubReviewPullRequest> = {},
): GithubReviewPullRequest {
  return {
    repo: 'acme/app',
    number: 21,
    title: 'Add the login page',
    url: 'https://github.com/acme/app/pull/21',
    body: 'Adds the **login** page.',
    author: 'sara',
    isDraft: false,
    state: 'OPEN',
    headRefName: 'feature/login',
    baseRefName: 'master',
    headRefOid: 'abc1234def',
    additions: 140,
    deletions: 12,
    changedFiles: 2,
    commits: 3,
    checks: 'passing',
    reviewDecision: 'REVIEW_REQUIRED',
    viewerReview: null,
    files: [
      { path: 'src/login.ts', additions: 120, deletions: 10, changeType: 'MODIFIED' },
      { path: 'src/login.css', additions: 20, deletions: 2, changeType: 'ADDED' },
    ],
    createdAt: new Date(Date.now() - 26 * 3_600_000).toISOString(),
    updatedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    ...overrides,
  };
}

export function finding(overrides: Partial<RequestedReviewFinding> = {}): RequestedReviewFinding {
  return {
    id: 'f1',
    path: 'src/login.ts',
    line: 12,
    severity: 'major',
    title: 'Password is logged',
    body: 'The password goes to the console. Drop the log line.',
    onDiff: true,
    ...overrides,
  };
}

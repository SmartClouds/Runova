import {
  classifyGhError,
  markGithubNotificationRead,
  markGithubNotificationsRead,
  readGithubNotifications,
} from '../git/githubAccount';
import { assertRepoName, ghApi, isGhCliAvailable } from '../git/githubCli';
import {
  createIssue,
  type GithubRepoRef,
  listIssues,
  listPullRequests,
  listReleases,
  listReviewRequests,
  readRelease,
  readRepoOverview,
  readReviewPullRequest,
  setIssueState,
} from '../git/githubHub';
import {
  commentOnPullRequest,
  ghMerge,
  markPullRequestReady,
  readBranchPullRequest,
  readPullRequestDiff,
  replyToReviewThread,
  setReviewThreadResolved,
  submitPullRequestReview,
} from '../git/pullRequests';
import type { Forge } from './types';

/**
 * GitHub behind the shared interface (E137). Everything here hands over to the `gh` modules that
 * were there before, so a GitHub project behaves exactly as it did. `repo` is null for a project
 * that is not on GitHub, which can still list the reviews asked of the user across GitHub.
 */
export function createGithubForge(folder: string, repo: GithubRepoRef | null): Forge {
  const here = (): GithubRepoRef => {
    if (!repo) throw new Error("This project's origin remote is not on GitHub.");
    return repo;
  };
  const named = (key: string): GithubRepoRef => {
    assertRepoName(key);
    const [owner, name] = key.split('/');
    return { owner, repo: name };
  };

  return {
    kind: 'github',
    fields: {},
    async unavailable() {
      if (await isGhCliAvailable()) return null;
      return {
        cliAvailable: false,
        authenticated: false,
        error: 'GitHub CLI (gh) is not installed.',
      };
    },
    explain: classifyGhError,

    overview: async () => readRepoOverview(here()),
    changes: async (state, search) => listPullRequests(here(), state, search),
    issues: async (state, search) => listIssues(here(), state, search),
    createIssue: async (title, body) => createIssue(here(), title, body),
    setIssueState: async (number, state) => setIssueState(here(), number, state),
    releases: async () => listReleases(here()),
    release: async (tagName) => readRelease(here(), tagName),
    notifications: () => readGithubNotifications(),
    markNotificationRead: (id) => markGithubNotificationRead(id),
    markNotificationsRead: () => markGithubNotificationsRead(),

    checkRepo: async (key) => assertRepoName(key),
    reviewRequests: async (scope, filter, search) =>
      listReviewRequests(scope === 'repo' ? here() : null, filter, search),
    reviewChange: async (key, number) => readReviewPullRequest(named(key), number),
    // Left out rather than passed as undefined: without a repo, gh reads the folder's own.
    diff: (number, key) =>
      key === undefined
        ? readPullRequestDiff(folder, number)
        : readPullRequestDiff(folder, number, key),
    submitReview: (key, number, review) => submitPullRequestReview(key, number, review),

    branchChange: (branch) => readBranchPullRequest(folder, branch),
    async createChange() {
      // gh reads the branch and the remote itself, see createPullRequest in ipc/git.ts.
      throw new Error('GitHub pull requests are created through gh.');
    },
    comment: (number, body) => commentOnPullRequest(folder, number, body),
    reply: (threadId, body) => replyToReviewThread(threadId, body),
    resolveThread: (threadId, resolved) => setReviewThreadResolved(threadId, resolved),
    markReady: (number) => markPullRequestReady(folder, number),
    merge: (number, method) => ghMerge(folder, number, method),
    async setDefaultBranch(branch) {
      const { owner, repo: name } = here();
      await ghApi(`repos/${owner}/${name}`, ['-X', 'PATCH', '-f', `default_branch=${branch}`]);
    },
  };
}

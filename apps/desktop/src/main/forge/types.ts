import type { ForgeKind, MergeMethod, PullRequestInfo } from '@runova/core';
import type {
  ForgeAccessProblem,
  ForgeFields,
  GithubIssueListItem,
  GithubIssueListState,
  GithubNotifications,
  GithubPrListItem,
  GithubPrListState,
  GithubReleaseDetails,
  GithubReleaseItem,
  GithubRepoOverview,
  GithubReviewFilter,
  GithubReviewPullRequest,
  GithubReviewRequestItem,
  GithubReviewScope,
  GitOpResult,
} from '../../shared/apiTypes';
import type { PullRequestReviewPayload } from '../git/pullRequests';

/**
 * What source control asks of the host a project is on (E137). There are two: GitHub, which hands
 * over to the `gh` modules the app always had, and GitLab, which talks to its API. Both answer in
 * the shapes the screens were built on, so nothing above this interface branches on the host
 * except for words.
 */

/** A host refused a comment on a line, so the whole review has to go in as text. */
export class LineRefusedError extends Error {}

/** Why a host can't be asked at all. */
export interface ForgeUnavailable {
  cliAvailable: boolean;
  authenticated: boolean;
  access?: ForgeAccessProblem;
  error: string;
}

export interface NewChange {
  title: string;
  body: string;
  head: string;
  base: string;
  draft: boolean;
}

export interface Forge {
  readonly kind: ForgeKind;
  /** What every answer about this project carries. Empty for GitHub. */
  readonly fields: ForgeFields;
  /** Null when it can be asked. */
  unavailable(): Promise<ForgeUnavailable | null>;
  /** A failed call, as whether the sign-in is at fault and what to tell the user. */
  explain(error: unknown): {
    authenticated: boolean;
    access?: ForgeAccessProblem;
    message: string;
  };

  overview(): Promise<GithubRepoOverview>;
  changes(state: GithubPrListState, search?: string): Promise<GithubPrListItem[]>;
  issues(state: GithubIssueListState, search?: string): Promise<GithubIssueListItem[]>;
  createIssue(title: string, body: string): Promise<{ number: number; url: string }>;
  setIssueState(
    number: number,
    state: GithubIssueListState,
  ): Promise<{ number: number; url: string }>;
  releases(): Promise<GithubReleaseItem[]>;
  release(tagName: string): Promise<GithubReleaseDetails | null>;
  notifications(): Promise<GithubNotifications>;
  markNotificationRead(id: string): Promise<GitOpResult>;
  markNotificationsRead(): Promise<GitOpResult>;

  /** Throws when `repo` is not a name this host could have given out. */
  checkRepo(repo: string): Promise<void>;
  reviewRequests(
    scope: GithubReviewScope,
    filter: GithubReviewFilter,
    search?: string,
  ): Promise<GithubReviewRequestItem[]>;
  reviewChange(repo: string, number: number): Promise<GithubReviewPullRequest | null>;
  /** The unified diff, of this project's change or, with `repo`, of another's. */
  diff(number: number, repo?: string): Promise<string>;
  submitReview(
    repo: string,
    number: number,
    review: PullRequestReviewPayload,
  ): Promise<{ url: string; note?: string }>;

  /** The newest change of a branch, open or not, or null when it never had one. */
  branchChange(branch: string): Promise<PullRequestInfo | null>;
  createChange(change: NewChange): Promise<{ url: string }>;
  comment(number: number, body: string): Promise<void>;
  reply(threadId: string, body: string): Promise<void>;
  resolveThread(threadId: string, resolved: boolean): Promise<void>;
  markReady(number: number): Promise<void>;
  merge(number: number, method: MergeMethod): Promise<void>;
  setDefaultBranch(branch: string): Promise<void>;
}

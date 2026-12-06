import type {
  GithubContributor,
  GithubIssueListItem,
  GithubIssueListState,
  GithubLabel,
  GithubPrListItem,
  GithubPrListState,
  GithubReleaseDetails,
  GithubReleaseItem,
  GithubRepoOverview,
  GithubReviewFilter,
  GithubReviewPullRequest,
  GithubReviewRequestItem,
} from '../../shared/apiTypes';
import { ghApi, ghGraphql } from './githubCli';

/**
 * The reads and writes behind the GitHub view of the source control panel. Reads go through
 * GraphQL, so user text such as a search only ever travels as a variable. Writes go through the
 * REST API with raw `-f` fields, so a title starting with "@" or "-" is never read as a file or
 * a flag.
 */

export interface GithubRepoRef {
  owner: string;
  repo: string;
}

const LIST_LIMIT = 50;
const LANGUAGE_LIMIT = 6;
const CONTRIBUTOR_LIMIT = 8;

const OVERVIEW_QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    nameWithOwner url description homepageUrl isPrivate isFork isArchived pushedAt
    defaultBranchRef { name }
    stargazerCount forkCount watchers { totalCount }
    issues(states: OPEN) { totalCount }
    pullRequests(states: OPEN) { totalCount }
    licenseInfo { spdxId name }
    repositoryTopics(first: 12) { nodes { topic { name } } }
    languages(first: ${LANGUAGE_LIMIT}, orderBy: { field: SIZE, direction: DESC }) {
      totalSize edges { size node { name color } }
    }
    latestRelease { name tagName publishedAt url }
  }
}`;

const LABELS = 'labels(first: 6) { nodes { name color } }';

const PR_FIELDS = `number title url state isDraft updatedAt author { login }
  headRefName baseRefName reviewDecision additions deletions comments { totalCount } ${LABELS}
  repository { nameWithOwner }`;

const ISSUE_FIELDS = `number title url state updatedAt author { login } comments { totalCount }
  ${LABELS} assignees(first: 4) { nodes { login } } repository { nameWithOwner }`;

const ORDER = 'orderBy: { field: UPDATED_AT, direction: DESC }';

const PR_LIST_QUERY = `query($owner: String!, $name: String!, $states: [PullRequestState!]) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: ${LIST_LIMIT}, states: $states, ${ORDER}) { nodes { ${PR_FIELDS} } }
  }
}`;

const ISSUE_LIST_QUERY = `query($owner: String!, $name: String!, $states: [IssueState!]) {
  repository(owner: $owner, name: $name) {
    issues(first: ${LIST_LIMIT}, states: $states, ${ORDER}) { nodes { ${ISSUE_FIELDS} } }
  }
}`;

const PR_SEARCH_QUERY = `query($search: String!) {
  search(query: $search, type: ISSUE, first: ${LIST_LIMIT}) {
    nodes { ... on PullRequest { ${PR_FIELDS} } }
  }
}`;

const ISSUE_SEARCH_QUERY = `query($search: String!) {
  search(query: $search, type: ISSUE, first: ${LIST_LIMIT}) {
    nodes { ... on Issue { ${ISSUE_FIELDS} } }
  }
}`;

const RELEASES_QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    releases(first: 30, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes { name tagName url isLatest isDraft isPrerelease publishedAt createdAt }
    }
  }
}`;

const RELEASE_QUERY = `query($owner: String!, $name: String!, $tag: String!) {
  repository(owner: $owner, name: $name) {
    release(tagName: $tag) {
      name tagName url author { login } description isDraft isPrerelease publishedAt
      releaseAssets(first: 30) { nodes { name size downloadCount downloadUrl } }
    }
  }
}`;

const REVIEW_REQUEST_FIELDS = `${PR_FIELDS} createdAt
  reviewRequests(first: 10) {
    nodes { requestedReviewer { __typename ... on User { login } ... on Team { name } } }
  }`;

const REVIEW_REQUESTS_QUERY = `query($search: String!) {
  viewer { login }
  search(query: $search, type: ISSUE, first: ${LIST_LIMIT}) {
    nodes { ... on PullRequest { ${REVIEW_REQUEST_FIELDS} } }
  }
}`;

const REVIEW_PR_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      number title url body state isDraft createdAt updatedAt author { login }
      headRefName baseRefName headRefOid additions deletions changedFiles reviewDecision
      viewerLatestReview { state submittedAt }
      commits(last: 1) { totalCount nodes { commit { statusCheckRollup { state } } } }
      files(first: 100) { nodes { path additions deletions changeType } }
    }
  }
}`;

interface Connection<T> {
  nodes: T[];
}

interface OverviewPayload {
  repository: {
    nameWithOwner: string;
    url: string;
    description: string | null;
    homepageUrl: string | null;
    isPrivate: boolean;
    isFork: boolean;
    isArchived: boolean;
    pushedAt: string | null;
    defaultBranchRef: { name: string } | null;
    stargazerCount: number;
    forkCount: number;
    watchers: { totalCount: number };
    issues: { totalCount: number };
    pullRequests: { totalCount: number };
    licenseInfo: { spdxId: string | null; name: string } | null;
    repositoryTopics: Connection<{ topic: { name: string } }>;
    languages: {
      totalSize: number;
      edges: { size: number; node: { name: string; color: string | null } }[];
    };
    latestRelease: {
      name: string | null;
      tagName: string;
      publishedAt: string | null;
      url: string;
    } | null;
  } | null;
}

interface GqlLabelled {
  labels: Connection<GithubLabel> | null;
  repository?: { nameWithOwner: string };
}

interface GqlPullRequest extends GqlLabelled {
  number: number;
  title: string;
  url: string;
  state: GithubPrListItem['state'];
  isDraft: boolean;
  updatedAt: string;
  author: { login: string } | null;
  headRefName: string;
  baseRefName: string;
  reviewDecision: GithubPrListItem['reviewDecision'];
  additions: number;
  deletions: number;
  comments: { totalCount: number };
}

interface GqlReviewRequest extends GqlPullRequest {
  createdAt: string;
  reviewRequests: Connection<{
    requestedReviewer: { __typename: string; login?: string; name?: string } | null;
  }> | null;
}

interface GqlReviewPullRequest {
  number: number;
  title: string;
  url: string;
  body: string | null;
  state: GithubReviewPullRequest['state'];
  isDraft: boolean;
  createdAt: string;
  updatedAt: string;
  author: { login: string } | null;
  headRefName: string;
  baseRefName: string;
  headRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  reviewDecision: GithubReviewPullRequest['reviewDecision'];
  viewerLatestReview: { state: string; submittedAt: string | null } | null;
  commits: {
    totalCount: number;
    nodes: { commit: { statusCheckRollup: { state: string } | null } }[];
  } | null;
  files: Connection<GithubReviewPullRequest['files'][number]> | null;
}

interface GqlIssue extends GqlLabelled {
  number: number;
  title: string;
  url: string;
  state: GithubIssueListItem['state'];
  updatedAt: string;
  author: { login: string } | null;
  comments: { totalCount: number };
  assignees: Connection<{ login: string }> | null;
}

interface GqlRelease {
  name: string | null;
  tagName: string;
  url: string;
  isLatest: boolean;
  isDraft: boolean;
  isPrerelease: boolean;
  publishedAt: string | null;
  createdAt: string;
}

interface GqlReleaseDetails {
  name: string | null;
  tagName: string;
  url: string;
  author: { login: string } | null;
  description: string | null;
  isDraft: boolean;
  isPrerelease: boolean;
  publishedAt: string | null;
  releaseAssets: Connection<{
    name: string;
    size: number;
    downloadCount: number;
    downloadUrl: string;
  }>;
}

interface RestIssue {
  number: number;
  html_url: string;
}

function repoVariables(ref: GithubRepoRef): { owner: string; name: string } {
  return { owner: ref.owner, name: ref.repo };
}

function fullName(ref: GithubRepoRef): string {
  return `${ref.owner}/${ref.repo}`;
}

/** Rounded to one decimal, so the legend reads "70.4%" rather than a long fraction. */
function percentOf(size: number, total: number): number {
  return total > 0 ? Math.round((size / total) * 1000) / 10 : 0;
}

async function readContributors(ref: GithubRepoRef): Promise<GithubContributor[]> {
  try {
    const list = await ghApi<{ login: string; contributions: number }[]>(
      `repos/${fullName(ref)}/contributors?per_page=${CONTRIBUTOR_LIMIT}`,
    );
    return Array.isArray(list)
      ? list.map((person) => ({ login: person.login, contributions: person.contributions }))
      : [];
  } catch {
    // An empty repository answers 204 with no body, and the overview is still worth showing
    // when this one list fails.
    return [];
  }
}

export async function readRepoOverview(ref: GithubRepoRef): Promise<GithubRepoOverview> {
  const [payload, contributors] = await Promise.all([
    ghGraphql<OverviewPayload>(OVERVIEW_QUERY, repoVariables(ref)),
    readContributors(ref),
  ]);
  const repo = payload.repository;
  if (!repo) throw new Error(`GitHub has no repository called ${fullName(ref)}.`);
  const license = repo.licenseInfo;
  return {
    fullName: repo.nameWithOwner,
    url: repo.url,
    description: repo.description || null,
    homepageUrl: repo.homepageUrl || null,
    isPrivate: repo.isPrivate,
    isFork: repo.isFork,
    isArchived: repo.isArchived,
    defaultBranch: repo.defaultBranchRef?.name ?? null,
    stars: repo.stargazerCount,
    forks: repo.forkCount,
    watchers: repo.watchers.totalCount,
    openIssues: repo.issues.totalCount,
    openPullRequests: repo.pullRequests.totalCount,
    license: license
      ? license.spdxId && license.spdxId !== 'NOASSERTION'
        ? license.spdxId
        : license.name
      : null,
    topics: repo.repositoryTopics.nodes.map((node) => node.topic.name),
    languages: repo.languages.edges.map((edge) => ({
      name: edge.node.name,
      color: edge.node.color,
      percent: percentOf(edge.size, repo.languages.totalSize),
    })),
    latestRelease: repo.latestRelease
      ? {
          name: repo.latestRelease.name || repo.latestRelease.tagName,
          tagName: repo.latestRelease.tagName,
          publishedAt: repo.latestRelease.publishedAt,
          url: repo.latestRelease.url,
        }
      : null,
    pushedAt: repo.pushedAt,
    contributors,
  };
}

function labelsOf(node: GqlLabelled): GithubLabel[] {
  return (node.labels?.nodes ?? []).map((label) => ({ name: label.name, color: label.color }));
}

function toPrItem(node: GqlPullRequest): GithubPrListItem {
  return {
    number: node.number,
    title: node.title,
    url: node.url,
    state: node.state,
    isDraft: node.isDraft,
    author: node.author?.login ?? null,
    headRefName: node.headRefName,
    baseRefName: node.baseRefName,
    reviewDecision: node.reviewDecision ?? null,
    additions: node.additions,
    deletions: node.deletions,
    comments: node.comments.totalCount,
    labels: labelsOf(node),
    updatedAt: node.updatedAt,
  };
}

function toIssueItem(node: GqlIssue): GithubIssueListItem {
  return {
    number: node.number,
    title: node.title,
    url: node.url,
    state: node.state,
    author: node.author?.login ?? null,
    comments: node.comments.totalCount,
    labels: labelsOf(node),
    assignees: (node.assignees?.nodes ?? []).map((person) => person.login),
    updatedAt: node.updatedAt,
  };
}

/**
 * The search a list runs when the user typed something. The repo qualifier comes first, but
 * GitHub would still honour a second `repo:` the user typed, so hits from elsewhere are dropped
 * by `fromRepo` afterwards.
 */
function searchQuery(ref: GithubRepoRef, kind: 'pr' | 'issue', state: string, text: string) {
  return { search: `repo:${fullName(ref)} is:${kind} is:${state} sort:updated-desc ${text}` };
}

function fromRepo(ref: GithubRepoRef) {
  const wanted = fullName(ref).toLowerCase();
  return (node: Partial<GqlLabelled> & { number?: number }): boolean =>
    typeof node.number === 'number' && node.repository?.nameWithOwner.toLowerCase() === wanted;
}

export async function listPullRequests(
  ref: GithubRepoRef,
  state: GithubPrListState,
  search?: string,
): Promise<GithubPrListItem[]> {
  const text = search?.trim();
  if (text) {
    const payload = await ghGraphql<{ search: Connection<GqlPullRequest> }>(
      PR_SEARCH_QUERY,
      searchQuery(ref, 'pr', state, text),
    );
    return payload.search.nodes.filter(fromRepo(ref)).map(toPrItem);
  }
  const payload = await ghGraphql<{
    repository: { pullRequests: Connection<GqlPullRequest> } | null;
  }>(PR_LIST_QUERY, { ...repoVariables(ref), states: state.toUpperCase() });
  return (payload.repository?.pullRequests.nodes ?? []).map(toPrItem);
}

const REVIEW_FILTER: Record<GithubReviewFilter, string> = {
  waiting: 'review-requested:@me',
  reviewed: 'reviewed-by:@me -author:@me',
};

/**
 * Open pull requests someone asked the user (or one of their teams) to review, or the ones they
 * already reviewed. With a repository the search is scoped to it, and hits from elsewhere (a
 * second `repo:` typed in the search) are dropped; without one it covers every repository.
 */
export async function listReviewRequests(
  ref: GithubRepoRef | null,
  filter: GithubReviewFilter,
  search?: string,
): Promise<GithubReviewRequestItem[]> {
  const parts = ['is:pr is:open archived:false', REVIEW_FILTER[filter], 'sort:updated-desc'];
  if (ref) parts.push(`repo:${fullName(ref)}`);
  const text = search?.trim();
  if (text) parts.push(text);
  const payload = await ghGraphql<{
    viewer: { login: string };
    search: Connection<Partial<GqlReviewRequest>>;
  }>(REVIEW_REQUESTS_QUERY, { search: parts.join(' ') });
  const viewer = payload.viewer.login.toLowerCase();
  const nodes = payload.search.nodes.filter((node): node is GqlReviewRequest =>
    ref ? fromRepo(ref)(node) : typeof node.number === 'number' && !!node.repository,
  );
  return nodes.map((node) => {
    const reviewers = (node.reviewRequests?.nodes ?? []).flatMap((request) =>
      request.requestedReviewer ? [request.requestedReviewer] : [],
    );
    return {
      ...toPrItem(node),
      repo: node.repository?.nameWithOwner ?? '',
      createdAt: node.createdAt,
      requestedFromYou: reviewers.some(
        (reviewer) => reviewer.__typename === 'User' && reviewer.login?.toLowerCase() === viewer,
      ),
      teams: reviewers.flatMap((reviewer) =>
        reviewer.__typename === 'Team' && reviewer.name ? [reviewer.name] : [],
      ),
    };
  });
}

function checksOf(state: string | undefined): GithubReviewPullRequest['checks'] {
  if (state === 'SUCCESS') return 'passing';
  if (state === 'FAILURE' || state === 'ERROR') return 'failing';
  if (state === 'PENDING' || state === 'EXPECTED') return 'pending';
  return null;
}

/** One pull request, in any repository, as the review pane shows it. */
export async function readReviewPullRequest(
  ref: GithubRepoRef,
  number: number,
): Promise<GithubReviewPullRequest | null> {
  const payload = await ghGraphql<{
    repository: { pullRequest: GqlReviewPullRequest | null } | null;
  }>(REVIEW_PR_QUERY, { ...repoVariables(ref), number });
  const pr = payload.repository?.pullRequest;
  if (!pr) return null;
  return {
    repo: fullName(ref),
    number: pr.number,
    title: pr.title,
    url: pr.url,
    body: pr.body ?? '',
    author: pr.author?.login ?? null,
    isDraft: pr.isDraft,
    state: pr.state,
    headRefName: pr.headRefName,
    baseRefName: pr.baseRefName,
    headRefOid: pr.headRefOid,
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changedFiles,
    commits: pr.commits?.totalCount ?? 0,
    checks: checksOf(pr.commits?.nodes[0]?.commit.statusCheckRollup?.state),
    reviewDecision: pr.reviewDecision ?? null,
    viewerReview: pr.viewerLatestReview
      ? { state: pr.viewerLatestReview.state, submittedAt: pr.viewerLatestReview.submittedAt }
      : null,
    files: (pr.files?.nodes ?? []).map((file) => ({
      path: file.path,
      additions: file.additions,
      deletions: file.deletions,
      changeType: file.changeType,
    })),
    createdAt: pr.createdAt,
    updatedAt: pr.updatedAt,
  };
}

export async function listIssues(
  ref: GithubRepoRef,
  state: GithubIssueListState,
  search?: string,
): Promise<GithubIssueListItem[]> {
  const text = search?.trim();
  if (text) {
    const payload = await ghGraphql<{ search: Connection<GqlIssue> }>(
      ISSUE_SEARCH_QUERY,
      searchQuery(ref, 'issue', state, text),
    );
    return payload.search.nodes.filter(fromRepo(ref)).map(toIssueItem);
  }
  const payload = await ghGraphql<{ repository: { issues: Connection<GqlIssue> } | null }>(
    ISSUE_LIST_QUERY,
    { ...repoVariables(ref), states: state.toUpperCase() },
  );
  return (payload.repository?.issues.nodes ?? []).map(toIssueItem);
}

export async function listReleases(ref: GithubRepoRef): Promise<GithubReleaseItem[]> {
  const payload = await ghGraphql<{ repository: { releases: Connection<GqlRelease> } | null }>(
    RELEASES_QUERY,
    repoVariables(ref),
  );
  return (payload.repository?.releases.nodes ?? []).map((release) => ({
    name: release.name || release.tagName,
    tagName: release.tagName,
    url: release.url,
    isLatest: release.isLatest,
    isDraft: release.isDraft,
    isPrerelease: release.isPrerelease,
    publishedAt: release.publishedAt,
    createdAt: release.createdAt,
  }));
}

export async function readRelease(
  ref: GithubRepoRef,
  tagName: string,
): Promise<GithubReleaseDetails | null> {
  const payload = await ghGraphql<{ repository: { release: GqlReleaseDetails | null } | null }>(
    RELEASE_QUERY,
    { ...repoVariables(ref), tag: tagName },
  );
  const release = payload.repository?.release;
  if (!release) return null;
  return {
    name: release.name || release.tagName,
    tagName: release.tagName,
    url: release.url,
    author: release.author?.login ?? null,
    body: release.description ?? '',
    isDraft: release.isDraft,
    isPrerelease: release.isPrerelease,
    publishedAt: release.publishedAt,
    assets: release.releaseAssets.nodes.map((asset) => ({
      name: asset.name,
      size: asset.size,
      downloadCount: asset.downloadCount,
      url: asset.downloadUrl,
    })),
  };
}

export async function createIssue(
  ref: GithubRepoRef,
  title: string,
  body: string,
): Promise<{ number: number; url: string }> {
  const issue = await ghApi<RestIssue>(`repos/${fullName(ref)}/issues`, [
    '-f',
    `title=${title}`,
    '-f',
    `body=${body}`,
  ]);
  return { number: issue.number, url: issue.html_url };
}

export async function setIssueState(
  ref: GithubRepoRef,
  number: number,
  state: GithubIssueListState,
): Promise<{ number: number; url: string }> {
  const issue = await ghApi<RestIssue>(`repos/${fullName(ref)}/issues/${number}`, [
    '-X',
    'PATCH',
    '-f',
    `state=${state}`,
  ]);
  return { number: issue.number, url: issue.html_url };
}

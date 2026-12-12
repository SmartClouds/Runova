import type { ForgeRef } from '@runova/core';
import type {
  GithubHubResult,
  GithubIssueListState,
  GithubNotifications,
  GithubPrListState,
  GithubReviewFilter,
  GithubReviewScope,
  SubmitReviewInput,
} from '@shared/apiTypes';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { queryKeys } from '@/lib/queryKeys';

/**
 * The GitHub view's reads. Each one is only made while the section that shows it is on screen,
 * and a GitHub failure comes back as a result to explain rather than a thrown error.
 */

/** The local git sections of the GitHub view, the panel's Source control in a larger view. */
export type GithubHubLocalTab = 'changes' | 'branches' | 'worktrees' | 'stashes' | 'commits';

/** The sections of the GitHub view, in the order the rail lists them. */
export type GithubHubTab =
  | GithubHubLocalTab
  | 'overview'
  | 'pullRequests'
  | 'reviews'
  | 'issues'
  | 'actions'
  | 'releases'
  | 'notifications';

const META = { silentLoading: true } as const;
const STALE_MS = 60_000;

export function useRepoOverview(projectId: string) {
  return useQuery({
    queryKey: queryKeys.githubOverview(projectId),
    queryFn: () => window.runova.github.overview(projectId),
    staleTime: STALE_MS,
    meta: META,
  });
}

export function usePrList(
  projectId: string,
  state: GithubPrListState,
  search: string,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.githubPrList(projectId, state, search),
    queryFn: () => window.runova.github.pullRequests({ projectId, state, search }),
    enabled,
    staleTime: STALE_MS,
    placeholderData: (previous) => previous,
    meta: META,
  });
}

/** Open pull requests waiting on the user's review, or the ones they already reviewed. */
export function useReviewRequests(
  projectId: string,
  scope: GithubReviewScope,
  filter: GithubReviewFilter,
  search: string,
) {
  return useQuery({
    queryKey: queryKeys.githubReviewRequests(projectId, scope, filter, search),
    queryFn: () => window.runova.github.reviewRequests({ projectId, scope, filter, search }),
    staleTime: STALE_MS,
    refetchInterval: 3 * STALE_MS,
    placeholderData: (previous) => previous,
    meta: META,
  });
}

/** One pull request of any repository, for the review pane. */
export function useReviewPullRequest(projectId: string, repo: string, number: number) {
  return useQuery({
    queryKey: queryKeys.githubReviewPr(projectId, repo, number),
    queryFn: () => window.runova.github.reviewPullRequest({ projectId, repo, number }),
    staleTime: STALE_MS,
    meta: META,
  });
}

/** Posts a review. Success refreshes the review lists, so the pull request changes list. */
export function useSubmitReview(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<SubmitReviewInput, 'projectId'>) =>
      window.runova.github.submitReview({ projectId, ...input }),
    meta: META,
    onSuccess: (result, input) => {
      if (!result.ok) return;
      void queryClient.invalidateQueries({
        queryKey: queryKeys.githubReviewRequestsAll(projectId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.githubReviewPr(projectId, input.repo, input.number),
      });
    },
  });
}

export function useIssueList(projectId: string, state: GithubIssueListState, search: string) {
  return useQuery({
    queryKey: queryKeys.githubIssues(projectId, state, search),
    queryFn: () => window.runova.github.issues({ projectId, state, search }),
    staleTime: STALE_MS,
    placeholderData: (previous) => previous,
    meta: META,
  });
}

export function useReleases(projectId: string) {
  return useQuery({
    queryKey: queryKeys.githubReleases(projectId),
    queryFn: () => window.runova.github.releases(projectId),
    staleTime: STALE_MS,
    meta: META,
  });
}

export function useRelease(projectId: string, tagName: string | null) {
  return useQuery({
    queryKey: queryKeys.githubRelease(projectId, tagName ?? ''),
    queryFn: () => window.runova.github.release({ projectId, tagName: tagName ?? '' }),
    enabled: tagName !== null,
    staleTime: 5 * STALE_MS,
    meta: META,
  });
}

/**
 * The account's notifications on the project's host: GitHub's, shared with the dashboard card's
 * cache, or the To-Do list of the project's GitLab server.
 */
export function useNotifications(projectId: string, forge: ForgeRef | null) {
  const gitlab = forge?.kind === 'gitlab' ? forge.baseUrl : null;
  return useQuery<GithubNotifications>({
    queryKey: gitlab ? queryKeys.gitlabTodos(gitlab) : queryKeys.githubNotifications,
    queryFn: () =>
      gitlab
        ? window.runova.github.notifications(projectId)
        : window.runova.git.githubNotifications(),
    refetchInterval: 2 * 60_000,
    meta: META,
  });
}

export function sameRepo(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Filing, closing and reopening issues. Every change refreshes the lists and the counts. */
export function useIssueActions(projectId: string) {
  const queryClient = useQueryClient();
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.githubIssuesAll(projectId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.githubOverview(projectId) }),
    ]);

  const create = useMutation({
    mutationFn: (input: { title: string; body: string }) =>
      window.runova.github.createIssue({ projectId, ...input }),
    meta: META,
    onSuccess: (result) => {
      if (result.ok) void refresh();
    },
  });

  const setState = useMutation({
    mutationFn: (input: { number: number; state: GithubIssueListState }) =>
      window.runova.github.setIssueState({ projectId, ...input }),
    meta: META,
    onSuccess: (result) => {
      if (result.ok) void refresh();
    },
  });

  return { create, setState };
}

/** A value that only changes once it has stayed the same for `delay` ms, for search boxes. */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

export type HubResult<T> = GithubHubResult<T> | undefined;

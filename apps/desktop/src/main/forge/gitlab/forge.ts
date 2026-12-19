import {
  type ForgeServer,
  forgeRefOf,
  type GitlabRepoId,
  gitlabRepoFromKey,
  serverHost,
} from '@runova/core';
import type { GithubNotifications } from '../../../shared/apiTypes';
import { GitlabApiError, type GitlabClient } from '../../gitlab/client';
import { GitlabLockedError } from '../../gitlab/service';
import type { Forge, ForgeUnavailable } from '../types';
import {
  commentOnChange,
  createChange,
  listChanges,
  markChangeReady,
  mergeChange,
  readBranchChange,
  readDiff,
  replyToThread,
  resolveThread,
} from './changes';
import { type GitlabContext, gitlabContext, openGitlabContext } from './context';
import {
  createIssue,
  listIssues,
  listReleases,
  listTodos,
  markTodoDone,
  markTodosDone,
  readOverview,
  readRelease,
  setIssueState,
} from './hub';
import { listReviewRequests, readReviewChange, submitReview } from './reviews';

export interface GitlabForgeDeps {
  repo: GitlabRepoId;
  servers: () => Promise<ForgeServer[]>;
  /** Null when the server is not connected. Throws when its token is locked. */
  clientFor: (baseUrl: string) => Promise<GitlabClient | null>;
  sleep?: (ms: number) => Promise<void>;
}

/** A server the user has not connected. */
export class GitlabNotConnectedError extends Error {
  constructor(baseUrl: string) {
    super(`Connect ${serverHost(baseUrl)} with an access token to use it here.`);
    this.name = 'GitlabNotConnectedError';
  }
}

/** A failed GitLab call, as whether the connection is at fault and what to tell the user. */
export function explainGitlab(error: unknown): ReturnType<Forge['explain']> {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof GitlabNotConnectedError) {
    return { authenticated: false, access: 'connect', message };
  }
  if (error instanceof GitlabLockedError)
    return { authenticated: false, access: 'locked', message };
  if (error instanceof GitlabApiError && ['unauthorized', 'scope'].includes(error.kind)) {
    return { authenticated: false, access: 'token', message };
  }
  return { authenticated: true, message };
}

export function createGitlabForge(deps: GitlabForgeDeps): Forge {
  const { repo, sleep } = deps;

  async function clientOf(baseUrl: string): Promise<GitlabClient> {
    const client = await deps.clientFor(baseUrl);
    if (!client) throw new GitlabNotConnectedError(baseUrl);
    return client;
  }
  async function contextOf(target: GitlabRepoId): Promise<GitlabContext> {
    return openGitlabContext(await clientOf(target.baseUrl), target, sleep);
  }
  const here = () => contextOf(repo);

  /** The project a key names, on a connected server only, so a key can't point the app anywhere. */
  async function named(key: string): Promise<GitlabRepoId> {
    const target = gitlabRepoFromKey(key, await deps.servers());
    if (!target) throw new Error('That is not a project on a connected GitLab server.');
    return target;
  }
  const at = async (key: string) => contextOf(await named(key));

  return {
    kind: 'gitlab',
    fields: { forge: forgeRefOf(repo) },
    explain: explainGitlab,

    async unavailable(): Promise<ForgeUnavailable | null> {
      try {
        // Only whether the server can be asked: a project it can't find is each tab's to say.
        await clientOf(repo.baseUrl);
        return null;
      } catch (error) {
        const { authenticated, access, message } = explainGitlab(error);
        return { cliAvailable: true, authenticated, access, error: message };
      }
    },

    overview: async () => readOverview(await here()),
    changes: async (state, search) => listChanges(await here(), state, search),
    issues: async (state, search) => listIssues(await here(), state, search),
    createIssue: async (title, body) => createIssue(await here(), title, body),
    setIssueState: async (number, state) => setIssueState(await here(), number, state),
    releases: async () => listReleases(await here()),
    release: async (tagName) => readRelease(await here(), tagName),

    async notifications(): Promise<GithubNotifications> {
      const base = { cliAvailable: true, authenticated: true };
      try {
        return { ok: true, ...base, notifications: await listTodos(await here()) };
      } catch (error) {
        const { authenticated, message } = explainGitlab(error);
        return { ok: false, ...base, authenticated, notifications: [], error: message };
      }
    },
    async markNotificationRead(id) {
      try {
        await markTodoDone(await here(), id);
        return { ok: true, message: 'Marked as done.' };
      } catch (error) {
        return { ok: false, message: explainGitlab(error).message };
      }
    },
    async markNotificationsRead() {
      try {
        await markTodosDone(await here());
        return { ok: true, message: 'Everything on your To-Do list is done.' };
      } catch (error) {
        return { ok: false, message: explainGitlab(error).message };
      }
    },

    checkRepo: async (key) => {
      await named(key);
    },
    async reviewRequests(scope, filter, search) {
      const ctx = await here();
      const contextFor = (path: string, projectId: number) =>
        gitlabContext(ctx.client, { ...repo, path }, projectId, sleep);
      return listReviewRequests(ctx, contextFor, scope === 'all', filter, search);
    },
    reviewChange: async (key, number) => readReviewChange(await at(key), number),
    diff: async (number, key) => readDiff(key === undefined ? await here() : await at(key), number),
    submitReview: async (key, number, review) => submitReview(await at(key), number, review),

    branchChange: async (branch) => readBranchChange(await here(), branch),
    createChange: async (change) => createChange(await here(), change),
    comment: async (number, body) => commentOnChange(await here(), number, body),
    reply: async (threadId, body) => replyToThread(await here(), threadId, body),
    resolveThread: async (threadId, resolved) => resolveThread(await here(), threadId, resolved),
    markReady: async (number) => markChangeReady(await here(), number),
    merge: async (number, method) => mergeChange(await here(), number, method),
    async setDefaultBranch(branch) {
      const ctx = await here();
      await ctx.client.send('PUT', ctx.at, { default_branch: branch });
    },
  };
}

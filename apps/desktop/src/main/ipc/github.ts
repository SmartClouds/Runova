import { ipcMain } from 'electron';
import type {
  GithubCreateIssueInput,
  GithubHubResult,
  GithubIssueActionResult,
  GithubIssueListState,
  GithubListInput,
  GithubPrListState,
  GithubReleaseInput,
  GithubSetIssueStateInput,
} from '../../shared/apiTypes';
import { IPC } from '../../shared/ipcChannels';
import { classifyGhError } from '../git/githubAccount';
import { isGhCliAvailable } from '../git/githubCli';
import {
  createIssue,
  type GithubRepoRef,
  listIssues,
  listPullRequests,
  listReleases,
  readRelease,
  readRepoOverview,
  setIssueState,
} from '../git/githubHub';
import { githubRepoForFolder } from '../pipelines/githubActions';
import { findProjectScope } from '../worktrees/resolve';

const PR_STATES: readonly GithubPrListState[] = ['open', 'closed', 'merged'];
const ISSUE_STATES: readonly GithubIssueListState[] = ['open', 'closed'];
const SEARCH_LIMIT = 256;
const TITLE_LIMIT = 256;
const BODY_LIMIT = 65_536;
const TAG_LIMIT = 255;
/** A tag can hold almost anything, but never a control character. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

function invalid(what: string): Error {
  return new Error(`Invalid GitHub request: ${what}.`);
}

function readState<State extends string>(value: unknown, allowed: readonly State[]): State {
  if (typeof value !== 'string' || !allowed.includes(value as State)) throw invalid('state');
  return value as State;
}

function readSearch(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || value.length > SEARCH_LIMIT) throw invalid('search');
  return value;
}

function readObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) throw invalid('input');
  return value as Record<string, unknown>;
}

function readProjectId(value: unknown): string {
  if (typeof value !== 'string' || !value) throw invalid('project');
  return value;
}

interface RepoContext {
  github: GithubRepoRef | null;
  cliAvailable: boolean;
}

async function repoContext(projectId: string): Promise<RepoContext> {
  const project = await findProjectScope(projectId);
  if (!project) throw new Error(`Project ${projectId} not found`);
  const [github, cliAvailable] = await Promise.all([
    githubRepoForFolder(project.folderPath),
    isGhCliAvailable(),
  ]);
  return { github, cliAvailable };
}

/** Runs one read for a project's GitHub repo and says plainly why it could not, when it can't. */
async function hubRead<T>(
  projectId: string,
  read: (ref: GithubRepoRef) => Promise<T>,
): Promise<GithubHubResult<T>> {
  const { github, cliAvailable } = await repoContext(projectId);
  if (!github) {
    return {
      ok: false,
      cliAvailable,
      authenticated: true,
      onGithub: false,
      error: "This project's origin remote is not on GitHub.",
    };
  }
  if (!cliAvailable) {
    return {
      ok: false,
      cliAvailable: false,
      authenticated: false,
      onGithub: true,
      error: 'GitHub CLI (gh) is not installed.',
    };
  }
  try {
    return {
      ok: true,
      cliAvailable,
      authenticated: true,
      onGithub: true,
      data: await read(github),
    };
  } catch (error) {
    const { authenticated, message } = classifyGhError(error);
    return { ok: false, cliAvailable, authenticated, onGithub: true, error: message };
  }
}

/** Runs one change on a project's GitHub issue, with any failure handed back as a value. */
async function issueAction(
  projectId: string,
  action: (ref: GithubRepoRef) => Promise<{ number: number; url: string }>,
): Promise<GithubIssueActionResult> {
  const { github, cliAvailable } = await repoContext(projectId);
  if (!github) return { ok: false, error: "This project's origin remote is not on GitHub." };
  if (!cliAvailable) return { ok: false, error: 'GitHub CLI (gh) is not installed.' };
  try {
    return { ok: true, ...(await action(github)) };
  } catch (error) {
    return { ok: false, error: classifyGhError(error).message };
  }
}

function readListInput<State extends string>(
  raw: unknown,
  states: readonly State[],
): { projectId: string; state: State; search: string | undefined } {
  const input = readObject(raw) as Partial<GithubListInput<State>>;
  return {
    projectId: readProjectId(input.projectId),
    state: readState(input.state, states),
    search: readSearch(input.search),
  };
}

export function registerGithubHandlers(): void {
  ipcMain.handle(IPC.github.overview, (_event, projectId: unknown) =>
    hubRead(readProjectId(projectId), readRepoOverview),
  );

  ipcMain.handle(IPC.github.pullRequests, (_event, raw: unknown) => {
    const { projectId, state, search } = readListInput(raw, PR_STATES);
    return hubRead(projectId, (ref) => listPullRequests(ref, state, search));
  });

  ipcMain.handle(IPC.github.issues, (_event, raw: unknown) => {
    const { projectId, state, search } = readListInput(raw, ISSUE_STATES);
    return hubRead(projectId, (ref) => listIssues(ref, state, search));
  });

  ipcMain.handle(IPC.github.releases, (_event, projectId: unknown) =>
    hubRead(readProjectId(projectId), listReleases),
  );

  ipcMain.handle(IPC.github.release, (_event, raw: unknown) => {
    const input = readObject(raw) as Partial<GithubReleaseInput>;
    const projectId = readProjectId(input.projectId);
    const tag = input.tagName;
    if (typeof tag !== 'string' || !tag || tag.length > TAG_LIMIT || CONTROL_CHARACTER.test(tag)) {
      throw invalid('tag');
    }
    return hubRead(projectId, (ref) => readRelease(ref, tag));
  });

  ipcMain.handle(IPC.github.createIssue, (_event, raw: unknown) => {
    const input = readObject(raw) as Partial<GithubCreateIssueInput>;
    const projectId = readProjectId(input.projectId);
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || title.length > TITLE_LIMIT) throw invalid('title');
    if (typeof input.body !== 'string' || input.body.length > BODY_LIMIT) throw invalid('body');
    const body = input.body;
    return issueAction(projectId, (ref) => createIssue(ref, title, body));
  });

  ipcMain.handle(IPC.github.setIssueState, (_event, raw: unknown) => {
    const input = readObject(raw) as Partial<GithubSetIssueStateInput>;
    const projectId = readProjectId(input.projectId);
    const number = input.number;
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) {
      throw invalid('issue number');
    }
    const state = readState(input.state, ISSUE_STATES);
    return issueAction(projectId, (ref) => setIssueState(ref, number, state));
  });
}

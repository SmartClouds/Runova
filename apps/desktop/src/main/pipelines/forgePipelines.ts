import { forgeRefOf, type GitlabRepoId, isGitlabKey, type Project, serverHost } from '@runova/core';
import type {
  GithubActionsActivity,
  GithubActionsDayCount,
  GithubActionsHistoryItem,
  GithubActionsRunErrorInput,
  GithubActionsRunErrorResult,
  GithubJobLogInput,
  GithubJobLogResult,
  GithubPipelineActionResult,
  GithubRunAnnotationsInput,
  GithubRunAnnotationsResult,
  GithubRunCancelRequest,
  GithubRunDetailsInput,
  GithubRunDetailsResult,
  GithubRunRerunRequest,
  GithubWorkflowDispatchRequest,
  GithubWorkflowInfo,
  GithubWorkflowRefsResult,
  GithubWorkflowRunInfo,
  GitlabPlayJobRequest,
  ProjectLatestRuns,
  ProjectPipelineStatus,
  ProjectsLatestRuns,
} from '../../shared/apiTypes';
import { explainGitlab, gitlabAt, gitlabForKey, whereIs } from '../forge';
import type { GitlabContext } from '../forge/gitlab/context';
import {
  cancelPipeline,
  playJob,
  readAnnotations,
  readFailure,
  readJobLog,
  readPipelineJobs,
  readPipelineStatus,
  readRefs,
  readRun,
  readRuns,
  rerunPipeline,
  startPipeline,
} from '../forge/gitlab/pipelines';
import { store } from '../store';
import * as github from './githubActions';

/**
 * Pipelines on whichever host a project is (E137). A run names its repository as a string, and a
 * GitLab one says so (see `repoKey` in core), so each call here goes to the right place by that
 * alone. GitHub's go to githubActions.ts exactly as they came.
 */

const DASHBOARD_RUNS = 50;
const HISTORY_CAP = 250;
const MAX_PROJECTS = 12;
const CACHE_MS = 10 * 60_000;
const CACHE_CAP = 200;
const LOG_CACHE_CAP = 20;

class Cache<T> {
  private readonly entries = new Map<string, { value: T; at: number }>();
  constructor(private readonly cap: number) {}

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    return entry && Date.now() - entry.at < CACHE_MS ? entry.value : undefined;
  }

  set(key: string, value: T): void {
    if (this.entries.size >= this.cap) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(key, { value, at: Date.now() });
  }

  delete(key: string): void {
    this.entries.delete(key);
  }
}

/** Only finished runs are kept. GitLab retries inside the same pipeline, so a retry clears its. */
const details = new Cache<GithubRunDetailsResult & { ok: true }>(CACHE_CAP);
const failures = new Cache<string>(CACHE_CAP);
const annotations = new Cache<GithubRunAnnotationsResult & { ok: true }>(CACHE_CAP);
const logs = new Cache<GithubJobLogResult & { ok: true }>(LOG_CACHE_CAP);

function forgetRun(repo: string, runId: number): void {
  const key = `${repo}#${runId}`;
  details.delete(key);
  failures.delete(key);
  annotations.delete(key);
}

const isId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

type Failure = { ok: false; error: string };

/** Runs one GitLab call, with anything that goes wrong handed back as a sentence. */
async function onGitlab<T>(
  repo: string,
  id: unknown,
  work: (ctx: GitlabContext) => Promise<T>,
): Promise<T | Failure> {
  if (!isId(id)) return { ok: false, error: 'That pipeline could not be identified.' };
  try {
    return await work(await gitlabForKey(repo));
  } catch (error) {
    return { ok: false, error: explainGitlab(error).message };
  }
}

export function fetchRunDetails(input: GithubRunDetailsInput): Promise<GithubRunDetailsResult> {
  if (!isGitlabKey(String(input?.repo))) return github.fetchRunDetails(input);
  const key = `${input.repo}#${input.runId}`;
  const known = details.get(key);
  if (known) return Promise.resolve(known);
  return onGitlab(input.repo, input.runId, async (ctx): Promise<GithubRunDetailsResult> => {
    const result = { ok: true as const, jobs: await readPipelineJobs(ctx, input.runId) };
    const finished = result.jobs.length > 0 && result.jobs.every((j) => j.status === 'completed');
    // A job waiting to be started counts as finished, but may be started at any moment.
    if (finished && !result.jobs.some((job) => job.playable)) details.set(key, result);
    return result;
  });
}

export function fetchJobLog(input: GithubJobLogInput): Promise<GithubJobLogResult> {
  if (!isGitlabKey(String(input?.repo))) return github.fetchJobLog(input);
  const key = `${input.repo}#${input.jobId}`;
  const known = logs.get(key);
  if (known) return Promise.resolve(known);
  const steps = Array.isArray(input.steps) ? input.steps : [];
  return onGitlab(input.repo, input.jobId, async (ctx): Promise<GithubJobLogResult> => {
    const result = { ok: true as const, steps: await readJobLog(ctx, input.jobId, steps) };
    // GitLab serves the log of a running job too, and that one still grows.
    if (steps.length > 0 && steps.every((step) => step.completedAt)) logs.set(key, result);
    return result;
  });
}

export function fetchRunFailureText(
  input: GithubActionsRunErrorInput,
): Promise<GithubActionsRunErrorResult> {
  if (!isGitlabKey(String(input?.repo))) return github.fetchRunFailureText(input);
  const key = `${input.repo}#${input.runId}`;
  const known = failures.get(key);
  if (known) return Promise.resolve({ ok: true, text: known });
  return onGitlab(input.repo, input.runId, async (ctx): Promise<GithubActionsRunErrorResult> => {
    const text = await readFailure(ctx, input);
    failures.set(key, text);
    return { ok: true, text };
  });
}

export function fetchRunAnnotations(
  input: GithubRunAnnotationsInput,
): Promise<GithubRunAnnotationsResult> {
  if (!isGitlabKey(String(input?.repo))) return github.fetchRunAnnotations(input);
  const key = `${input.repo}#${input.runId}`;
  const known = annotations.get(key);
  if (known) return Promise.resolve(known);
  return onGitlab(input.repo, input.runId, async (ctx): Promise<GithubRunAnnotationsResult> => {
    const result = { ok: true as const, ...(await readAnnotations(ctx, input.runId)) };
    annotations.set(key, result);
    return result;
  });
}

export function fetchWorkflowRefs(repo: string): Promise<GithubWorkflowRefsResult> {
  if (!isGitlabKey(repo)) return github.fetchWorkflowRefs(repo);
  return onGitlab(
    repo,
    1,
    async (ctx): Promise<GithubWorkflowRefsResult> => ({
      ok: true,
      ...(await readRefs(ctx)),
    }),
  );
}

export function dispatchWorkflow(
  input: GithubWorkflowDispatchRequest,
): Promise<GithubPipelineActionResult> {
  if (!isGitlabKey(String(input?.repo))) return github.dispatchWorkflow(input);
  const ref = String(input.ref ?? '').trim();
  if (!ref) {
    return Promise.resolve({ ok: false, error: 'Pick a branch or tag to run the pipeline on.' });
  }
  return onGitlab(input.repo, input.workflowId, async (ctx) => {
    await startPipeline(ctx, ref, input.inputs ?? {});
    return { ok: true as const };
  });
}

export function cancelWorkflowRun(
  input: GithubRunCancelRequest,
): Promise<GithubPipelineActionResult> {
  if (!isGitlabKey(String(input?.repo))) return github.cancelWorkflowRun(input);
  return onGitlab(input.repo, input.runId, async (ctx) => {
    await cancelPipeline(ctx, input.runId);
    forgetRun(input.repo, input.runId);
    return { ok: true as const };
  });
}

export function rerunWorkflowRun(
  input: GithubRunRerunRequest,
): Promise<GithubPipelineActionResult> {
  if (!isGitlabKey(String(input?.repo))) return github.rerunWorkflowRun(input);
  if (input.scope !== 'all' && input.scope !== 'failed') {
    return Promise.resolve({ ok: false, error: 'That pipeline could not be identified.' });
  }
  return onGitlab(input.repo, input.runId, async (ctx) => {
    await rerunPipeline(ctx, input.runId, input.scope);
    forgetRun(input.repo, input.runId);
    return { ok: true as const };
  });
}

/** Starts a job that waits for somebody to. Only GitLab has them. */
export function playPipelineJob(input: GitlabPlayJobRequest): Promise<GithubPipelineActionResult> {
  if (!isGitlabKey(String(input?.repo))) {
    return Promise.resolve({ ok: false, error: 'Only GitLab jobs can be started one by one.' });
  }
  return onGitlab(input.repo, input.jobId, async (ctx) => {
    await playJob(ctx, input.jobId);
    return { ok: true as const };
  });
}

/** One run, read fresh. Auto-fix polls the run it follows with this. */
export async function fetchWorkflowRun(
  repo: string,
  runId: number,
): Promise<GithubWorkflowRunInfo> {
  if (!isGitlabKey(repo)) return github.fetchWorkflowRun(repo, runId);
  if (!isId(runId)) throw new Error('That pipeline could not be identified.');
  return readRun(await gitlabForKey(repo), runId);
}

/** A workflow's latest runs, newest first. A GitLab project has just the one to ask about. */
export async function listWorkflowRuns(
  repo: string,
  workflowId: number,
  perPage = 5,
  status?: 'success',
): Promise<GithubWorkflowRunInfo[]> {
  if (isGitlabKey(repo)) return readRuns(await gitlabForKey(repo), perPage, status);
  const parsed = github.parseOwnerRepo(repo);
  if (!parsed) throw new Error('That repository could not be identified.');
  return github.listWorkflowRuns(parsed.owner, parsed.repo, workflowId, perPage, status);
}

export async function fetchProjectPipelineStatus(project: Project): Promise<ProjectPipelineStatus> {
  const home = await whereIs(project.folderPath);
  if (home.kind !== 'gitlab') {
    const status = await github.fetchProjectPipelineStatus(project);
    return home.kind === 'unknown' ? { ...status, unknownServer: home.baseUrl } : status;
  }
  const base = {
    projectId: project.id,
    cliAvailable: true,
    github: null,
    forge: forgeRefOf(home.repo),
  };
  try {
    const ctx = await gitlabAt(home.repo);
    return { ...base, authenticated: true, ...(await readPipelineStatus(ctx)) };
  } catch (error) {
    const { authenticated, access, message } = explainGitlab(error);
    return {
      ...base,
      authenticated,
      ...(access ? { access } : {}),
      workflows: [],
      runsByWorkflowId: {},
      error: message,
    };
  }
}

/** What the watcher reads on a tick: the project's one workflow and its newest runs. */
export async function readGitlabWatch(
  repo: GitlabRepoId,
): Promise<{ workflows: GithubWorkflowInfo[]; runs: Map<number, GithubWorkflowRunInfo[]> }> {
  const runs = await readRuns(await gitlabAt(repo), DASHBOARD_RUNS);
  const [first] = runs;
  if (!first) return { workflows: [], runs: new Map() };
  const workflow = { id: first.workflowId, name: 'Pipeline' } as GithubWorkflowInfo;
  return { workflows: [workflow], runs: new Map([[first.workflowId, runs]]) };
}

interface GitlabProject {
  project: Project;
  repo: GitlabRepoId;
  key: string;
}

/**
 * The projects on a connected GitLab, whether any project is on GitHub at all, and the hosts of
 * GitLab servers that projects are on but nobody connected.
 */
async function projectsByHost(): Promise<{
  gitlab: GitlabProject[];
  anyGithub: boolean;
  unconnected: string[];
}> {
  const gitlab: GitlabProject[] = [];
  const unconnected = new Set<string>();
  let anyGithub = false;
  for (const project of await store.getProjects()) {
    if (project.archived) continue;
    const home = await whereIs(project.folderPath);
    if (home.kind === 'github') anyGithub = true;
    if (home.kind !== 'gitlab') continue;
    // A server nobody connected is not a problem to report here, the project itself offers it.
    if (!home.connected) {
      unconnected.add(serverHost(home.repo.baseUrl));
      continue;
    }
    gitlab.push({ project, repo: home.repo, key: forgeRefOf(home.repo).key });
  }
  return { gitlab, anyGithub, unconnected: [...unconnected] };
}

/** Reads each repository once, however many projects share it, and at most a dozen of them. */
async function runsPerRepo(
  projects: readonly GitlabProject[],
  limit: number,
): Promise<{
  runs: Map<string, GithubWorkflowRunInfo[]>;
  problems: { key: string; host: string; message: string }[];
}> {
  const repos = [...new Map(projects.map((one) => [one.key, one.repo]))].slice(0, MAX_PROJECTS);
  const runs = new Map<string, GithubWorkflowRunInfo[]>();
  const problems: { key: string; host: string; message: string }[] = [];
  await Promise.all(
    repos.map(async ([key, repo]) => {
      try {
        runs.set(key, await readRuns(await gitlabAt(repo), limit));
      } catch (error) {
        problems.push({
          key,
          host: serverHost(repo.baseUrl),
          message: explainGitlab(error).message,
        });
      }
    }),
  );
  return { runs, problems };
}

function localDay(value: Date): string {
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${value.getFullYear()}-${month}-${day}`;
}

/** The last 14 days, taking the counts over from `base` where it has them. */
function dayBuckets(base: readonly GithubActionsDayCount[]): GithubActionsDayCount[] {
  const known = new Map(base.map((day) => [day.date, day]));
  return Array.from({ length: 14 }, (_, index) => {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - (13 - index));
    const date = localDay(day);
    return { ...(known.get(date) ?? { date, passed: 0, failed: 0 }) };
  });
}

/** Recent runs across the projects of both hosts, for the dashboard chart and Pipelines. */
export async function fetchDashboardActionsActivity(): Promise<GithubActionsActivity> {
  const [fromGithub, { gitlab, anyGithub }] = await Promise.all([
    github.fetchDashboardActionsActivity(),
    projectsByHost(),
  ]);
  if (gitlab.length === 0) return fromGithub;

  const { runs: perRepo, problems } = await runsPerRepo(gitlab, DASHBOARD_RUNS);
  const days = dayBuckets(fromGithub.days);
  const byDate = new Map(days.map((day) => [day.date, day]));
  const weekStart = days[days.length - 7].date;
  let { weekPassed, weekFailed, runningCount } = fromGithub;
  const history: GithubActionsHistoryItem[] = [...fromGithub.runs];

  for (const [key, runs] of perRepo) {
    const owner = gitlab.find((one) => one.key === key)?.project;
    for (const run of runs) {
      history.push({
        id: run.id,
        projectId: owner?.id ?? null,
        projectName: owner?.name ?? '',
        repo: key,
        workflowName: run.name,
        displayTitle: run.displayTitle,
        runNumber: run.runNumber,
        headBranch: run.headBranch,
        status: run.status,
        conclusion: run.conclusion,
        htmlUrl: run.htmlUrl,
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
        workflowId: run.workflowId,
      });
      if (run.status !== 'completed') {
        runningCount += 1;
        continue;
      }
      const passed = run.conclusion === 'success';
      if (!passed && run.conclusion !== 'failure') continue;
      const date = localDay(new Date(run.updatedAt));
      const bucket = byDate.get(date);
      if (bucket) bucket[passed ? 'passed' : 'failed'] += 1;
      if (date >= weekStart) {
        if (passed) weekPassed += 1;
        else weekFailed += 1;
      }
    }
  }
  history.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

  const hosts = new Map(problems.map(({ host, message }) => [host, message]));
  // A missing gh only matters to somebody who has a project on GitHub.
  if (!fromGithub.ok && anyGithub) {
    hosts.set('GitHub', fromGithub.error ?? 'GitHub did not return any runs.');
  }
  return {
    ok: true,
    cliAvailable: true,
    authenticated: true,
    days,
    runs: history.slice(0, HISTORY_CAP),
    weekPassed,
    weekFailed,
    runningCount,
    repoCount: fromGithub.repoCount + perRepo.size,
    ...(hosts.size > 0
      ? { problems: [...hosts].map(([host, message]) => ({ host, message })) }
      : {}),
  };
}

/** The newest run of every workflow, per project, for the phone. */
export async function fetchProjectsLatestRuns(): Promise<ProjectsLatestRuns> {
  const [fromGithub, { gitlab, anyGithub, unconnected }] = await Promise.all([
    github.fetchProjectsLatestRuns(),
    projectsByHost(),
  ]);
  if (gitlab.length === 0 && (anyGithub || fromGithub.ok)) return fromGithub;
  // Without a GitHub project, what gh says about itself is nobody's business on the phone.
  if (gitlab.length === 0) {
    const ready = { ok: true, cliAvailable: true, authenticated: true, projects: [] };
    if (unconnected.length === 0) return ready;
    return {
      ...ready,
      ok: false,
      error: `Connect ${unconnected.join(', ')} in Runova on your computer to see its pipelines.`,
    };
  }
  const { runs, problems } = await runsPerRepo(gitlab, 1);
  const projects = gitlab.flatMap(({ project, key }): ProjectLatestRuns[] => {
    const problem = problems.find((one) => one.key === key);
    if (!problem && !runs.has(key)) return [];
    return [
      {
        projectId: project.id,
        projectName: project.name,
        host: 'gitlab',
        runs: runs.get(key) ?? [],
        ...(problem ? { error: problem.message } : {}),
      },
    ];
  });
  // With GitHub projects that could not be read, its reason still has to reach the phone.
  if (!fromGithub.ok && anyGithub && projects.every((one) => one.error)) return fromGithub;
  return {
    ok: true,
    cliAvailable: true,
    authenticated: true,
    projects: [...fromGithub.projects, ...projects],
  };
}

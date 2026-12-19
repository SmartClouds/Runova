import { parseGitlabCiVariables } from '@runova/core';
import type {
  GithubActionsRunErrorInput,
  GithubRunAnnotation,
  GithubRunAnnotationLevel,
  GithubRunJob,
  GithubStepLog,
  GithubWorkflowInfo,
  GithubWorkflowRefs,
  GithubWorkflowRunInfo,
} from '../../../shared/apiTypes';
import { apiPath, GitlabApiError } from '../../gitlab/client';
import { type GitlabJob, readJobs } from './changes';
import { type GitlabContext, orElse, orNull, readProject } from './context';
import { logTail, parseJobTrace } from './jobLog';
import { type GitlabPipeline, jobState, toRun } from './map';

/**
 * GitLab CI/CD as the pipeline screens know it from GitHub Actions. Where the two differ: a
 * project has one CI configuration rather than a list of workflows, so it shows as one workflow
 * whose runs are the pipelines, and a job has a stage and one log instead of steps.
 */

const CI_FILE = '.gitlab-ci.yml';
const LOG_CHARS = 12_000;
const COMMIT_TITLES = 100;
const TITLE_CACHE_CAP = 2000;

/** Commit titles never change, and a list of pipelines only names the commits. */
const titles = new Map<string, string>();

async function commitTitles(
  ctx: GitlabContext,
  pipelines: readonly GitlabPipeline[],
): Promise<ReadonlyMap<string, string>> {
  if (pipelines.some((one) => !one.name && !titles.has(one.sha))) {
    const commits = await orElse(
      ctx.client.list<{ id: string; title: string }>(
        `${ctx.at}/repository/commits`,
        { all: true },
        COMMIT_TITLES,
      ),
      [],
    );
    if (titles.size > TITLE_CACHE_CAP) titles.clear();
    for (const commit of commits) titles.set(commit.id, commit.title);
    // What the list did not cover stays unknown, so an old pipeline does not ask every time.
    for (const one of pipelines) if (!titles.has(one.sha)) titles.set(one.sha, '');
  }
  return titles;
}

function runOf(pipeline: GitlabPipeline, known: ReadonlyMap<string, string>) {
  const run = toRun(pipeline, known);
  // GitHub's word for a run somebody started by hand, which auto-fix looks for after it did.
  return pipeline.source === 'api' || pipeline.source === 'web'
    ? { ...run, event: 'workflow_dispatch' }
    : run;
}

/** The newest pipelines, newest first. */
export async function readRuns(
  ctx: GitlabContext,
  limit: number,
  status?: 'success',
): Promise<GithubWorkflowRunInfo[]> {
  const pipelines = await ctx.client.list<GitlabPipeline>(
    `${ctx.at}/pipelines`,
    { status, order_by: 'id', sort: 'desc' },
    limit,
  );
  const known = await commitTitles(ctx, pipelines);
  return pipelines.map((pipeline) => runOf(pipeline, known));
}

function pipelineAt(ctx: GitlabContext, runId: number): string {
  return `${ctx.at}/${apiPath`pipelines/${runId}`}`;
}

export async function readRun(ctx: GitlabContext, runId: number): Promise<GithubWorkflowRunInfo> {
  const pipeline = await ctx.client.get<GitlabPipeline>(pipelineAt(ctx, runId));
  return runOf(pipeline, await commitTitles(ctx, [pipeline]));
}

export interface GitlabPipelineStatus {
  workflows: GithubWorkflowInfo[];
  runsByWorkflowId: Record<number, GithubWorkflowRunInfo | null>;
}

/**
 * A file of the project at `ref`. The files API takes the file's path as one encoded segment,
 * which a proxy that refuses encoded slashes turns away, so a file in a folder is found through
 * its folder's listing and read by its blob id instead. Null when there is no such file.
 */
async function readRepositoryFile(
  ctx: GitlabContext,
  path: string,
  ref: string,
): Promise<string | null> {
  const slash = path.lastIndexOf('/');
  if (slash < 0)
    return orNull(ctx.client.text(`${ctx.at}/${apiPath`repository/files/${path}/raw`}`, { ref }));
  const entries = await orNull(
    ctx.client.list<{ id: string; type: string; path: string }>(`${ctx.at}/repository/tree`, {
      path: path.slice(0, slash),
      ref,
    }),
  );
  const blob = entries?.find((entry) => entry.type === 'blob' && entry.path === path);
  return blob
    ? orNull(ctx.client.text(`${ctx.at}/${apiPath`repository/blobs/${blob.id}/raw`}`))
    : null;
}

export async function readPipelineStatus(ctx: GitlabContext): Promise<GitlabPipelineStatus> {
  const project = await readProject(ctx);
  if (project.builds_access_level === 'disabled') return { workflows: [], runsByWorkflowId: {} };
  const path = project.ci_config_path?.trim() || CI_FILE;
  // A configuration in another project or on a website can't be read as a file of this one.
  const elsewhere = /@|^https?:/.test(path);
  const [runs, source] = await Promise.all([
    readRuns(ctx, 1),
    elsewhere || !project.default_branch
      ? null
      : orElse(orNull(readRepositoryFile(ctx, path, project.default_branch)), null),
  ]);
  if (runs.length === 0 && source === null && !elsewhere) {
    return { workflows: [], runsByWorkflowId: {} };
  }
  const workflow: GithubWorkflowInfo = {
    id: project.id,
    name: 'Pipeline',
    path,
    state: 'active',
    htmlUrl: `${ctx.ref.url}/-/pipelines`,
    badgeUrl: `${ctx.ref.url}/badges/${encodeURIComponent(project.default_branch ?? 'main')}/pipeline.svg`,
    dispatchable: true,
    dispatchInputs: parseGitlabCiVariables(source ?? ''),
  };
  return { workflows: [workflow], runsByWorkflowId: { [project.id]: runs[0] ?? null } };
}

/** The log is the whole of a job, so it is shown as the one step it has once it started. */
export function toRunJob(job: GitlabJob): GithubRunJob {
  const state = jobState(job.status);
  const times = { startedAt: job.started_at, completedAt: job.finished_at };
  return {
    id: job.id,
    name: job.name,
    ...state,
    ...times,
    htmlUrl: job.web_url,
    runnerName: job.runner?.description ?? null,
    steps: job.started_at ? [{ number: 1, name: 'Job log', ...state, ...times }] : [],
    stage: job.stage,
    ...(job.status === 'manual' ? { playable: true } : {}),
    ...(job.allow_failure ? { allowFailure: true } : {}),
  };
}

export async function readPipelineJobs(ctx: GitlabContext, runId: number): Promise<GithubRunJob[]> {
  return (await readJobs(ctx, runId)).map(toRunJob);
}

function traceOf(ctx: GitlabContext, jobId: number): Promise<string> {
  return ctx.client.text(`${ctx.at}/${apiPath`jobs/${jobId}/trace`}`);
}

export async function readJobLog(
  ctx: GitlabContext,
  jobId: number,
  steps: readonly { number: number }[],
): Promise<GithubStepLog[]> {
  const trace = await traceOf(ctx, jobId);
  return steps.map(({ number }) => parseJobTrace(trace, number));
}

/** GitLab's reasons, for the ones whose name alone does not say it. */
const REASONS: Record<string, string> = {
  script_failure: 'the script failed',
  runner_system_failure: 'the runner itself failed',
  stuck_or_timeout_failure: 'no runner took it, or it took too long',
  job_execution_timeout: 'it took longer than the job may take',
  runner_unsupported: 'no runner can run it',
  stale_schedule: 'the delayed job never started',
  missing_dependency_failure: 'an artifact it needs is missing',
  ci_quota_exceeded: 'the compute minutes are used up',
  no_matching_runner: 'no runner matches its tags',
};

function reasonOf(job: GitlabJob): string {
  const reason = job.failure_reason ?? '';
  return REASONS[reason] ?? (reason.replace(/_/g, ' ') || 'it failed');
}

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

async function failedJobs(ctx: GitlabContext, runId: number): Promise<GitlabJob[]> {
  return (await readJobs(ctx, runId)).filter((job) => job.status === 'failed');
}

/** The failed jobs with the end of their logs, ready to copy or to hand to an agent. */
export async function readFailure(
  ctx: GitlabContext,
  input: GithubActionsRunErrorInput,
): Promise<string> {
  const failed = await failedJobs(ctx, Number(input.runId));
  // A job that may fail is not why the pipeline did, unless nothing else is.
  const blocking = failed.filter((job) => !job.allow_failure);
  const jobs = blocking.length > 0 ? blocking : failed;
  const share = Math.max(1500, Math.floor(LOG_CHARS / Math.max(1, jobs.length)));
  const parts = await Promise.all(
    jobs.map(async (job) => {
      const log = await orElse(traceOf(ctx, job.id), '');
      return [`Job: ${job.name} (stage ${job.stage}): ${reasonOf(job)}`, logTail(log, share)]
        .filter(Boolean)
        .join('\n');
    }),
  );
  const where = [
    ctx.ref.label,
    input.runNumber != null ? `#${input.runNumber}` : '',
    input.headBranch,
  ];
  const header = `${input.displayTitle || input.workflowName || 'Pipeline'} failed\n${where
    .filter(Boolean)
    .join(' · ')}`;
  return [header, ...parts].join('\n\n').trim();
}

export async function readAnnotations(
  ctx: GitlabContext,
  runId: number,
): Promise<{
  annotations: GithubRunAnnotation[];
  counts: Record<GithubRunAnnotationLevel, number>;
}> {
  const annotations = (await failedJobs(ctx, runId))
    .map(
      (job): GithubRunAnnotation => ({
        level: job.allow_failure ? 'warning' : 'failure',
        jobName: job.name,
        path: '',
        startLine: null,
        endLine: null,
        title: capitalized(reasonOf(job)),
        message: job.allow_failure
          ? `The job ${job.name} failed. The pipeline goes on, since this job may fail.`
          : `The job ${job.name} in the stage ${job.stage} failed.`,
      }),
    )
    .sort((a, b) => a.level.localeCompare(b.level));
  const counts = { failure: 0, warning: 0, notice: 0 };
  for (const one of annotations) counts[one.level] += 1;
  return { annotations, counts };
}

export async function readRefs(ctx: GitlabContext): Promise<GithubWorkflowRefs> {
  const { client, at } = ctx;
  const [project, branches, tags] = await Promise.all([
    readProject(ctx),
    client.list<{ name: string }>(`${at}/repository/branches`, {}, 200),
    orElse(client.list<{ name: string }>(`${at}/repository/tags`, {}, 50), []),
  ]);
  return {
    defaultBranch: project.default_branch ?? branches[0]?.name ?? '',
    branches: branches.map((one) => one.name),
    tags: tags.map((one) => one.name),
  };
}

/** Starts a pipeline. Variables left blank are not sent, so the configuration's own value stays. */
export async function startPipeline(
  ctx: GitlabContext,
  ref: string,
  inputs: Record<string, string>,
): Promise<void> {
  const variables = Object.entries(inputs)
    .filter(([key, value]) => key && value !== '' && value != null)
    .map(([key, value]) => ({ key, value: String(value) }));
  await ctx.client.send('POST', `${ctx.at}/pipeline`, {
    ref,
    ...(variables.length > 0 ? { variables } : {}),
  });
}

export async function cancelPipeline(ctx: GitlabContext, runId: number): Promise<void> {
  const { status } = await ctx.client.get<GitlabPipeline>(pipelineAt(ctx, runId));
  // GitLab answers a pipeline that is done with success, as if it had stopped something.
  if (jobState(status).status === 'completed') {
    throw new Error('That pipeline already finished, so there was nothing to stop.');
  }
  await ctx.client.send('POST', `${pipelineAt(ctx, runId)}/cancel`);
}

/**
 * `failed` retries the jobs that did not pass, in the same pipeline. GitLab can't run a whole
 * pipeline again, so `all` starts a new one on the same branch, tag or merge request.
 */
export async function rerunPipeline(
  ctx: GitlabContext,
  runId: number,
  scope: 'all' | 'failed',
): Promise<void> {
  if (scope === 'failed') {
    await ctx.client.send('POST', `${pipelineAt(ctx, runId)}/retry`);
    return;
  }
  const { ref } = await ctx.client.get<GitlabPipeline>(pipelineAt(ctx, runId));
  const mr = /^refs\/merge-requests\/(\d+)\//.exec(ref);
  if (mr) {
    await ctx.client.send('POST', `${ctx.at}/${apiPath`merge_requests/${mr[1]}/pipelines`}`);
  } else {
    await ctx.client.send('POST', `${ctx.at}/pipeline`, { ref });
  }
}

export async function playJob(ctx: GitlabContext, jobId: number): Promise<void> {
  try {
    await ctx.client.send('POST', `${ctx.at}/${apiPath`jobs/${jobId}/play`}`);
  } catch (error) {
    if (error instanceof GitlabApiError && error.status === 400) {
      throw new Error('That job has already started or can not be started by hand.');
    }
    throw error;
  }
}

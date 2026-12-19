import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type FakeGitlab,
  GITLAB_TOKEN,
  PROJECT_ID,
  PROJECT_PATH,
  startFakeGitlab,
} from '../../../test/main/fakeGitlab';
import { createGitlabClient } from '../../gitlab/client';
import { forgetGitlabProjectIds } from '../../gitlab/projectId';
import { type GitlabContext, openGitlabContext } from './context';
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
} from './pipelines';

/** CI/CD on a GitLab project (E137), in the shape the pipeline screens have for GitHub Actions. */

let gitlab: FakeGitlab;
let ctx: GitlabContext;

beforeEach(async () => {
  forgetGitlabProjectIds();
  gitlab = await startFakeGitlab();
  const client = createGitlabClient({
    baseUrl: gitlab.url,
    token: GITLAB_TOKEN,
    transport: (url, init) => fetch(url, init),
    sleep: async () => undefined,
  });
  ctx = await openGitlabContext(client, {
    kind: 'gitlab',
    baseUrl: gitlab.url,
    path: PROJECT_PATH,
  });
});

afterEach(() => gitlab.close());

describe('the status of a project', () => {
  it('is one pipeline with its newest run and the variables it asks for', async () => {
    const status = await readPipelineStatus(ctx);
    expect(status.workflows).toEqual([
      {
        id: PROJECT_ID,
        name: 'Pipeline',
        path: '.gitlab-ci.yml',
        state: 'active',
        htmlUrl: `${gitlab.url}/${PROJECT_PATH}/-/pipelines`,
        badgeUrl: `${gitlab.url}/${PROJECT_PATH}/badges/main/pipeline.svg`,
        dispatchable: true,
        dispatchInputs: [
          expect.objectContaining({ name: 'TARGET', type: 'choice', default: 'staging' }),
        ],
      },
    ]);
    expect(status.runsByWorkflowId[PROJECT_ID]).toMatchObject({
      id: 901,
      runNumber: 42,
      displayTitle: 'Bump the runtime',
      status: 'completed',
      conclusion: 'failure',
    });
  });

  it('has no pipeline without a CI file or with CI/CD switched off', async () => {
    gitlab.state.pipelines = [];
    gitlab.state.files = {};
    expect((await readPipelineStatus(ctx)).workflows).toEqual([]);
    gitlab.state.files = { '.gitlab-ci.yml': 'test:\n  script: x' };
    expect((await readPipelineStatus(ctx)).workflows).toHaveLength(1);
    gitlab.state.project.builds_access_level = 'disabled';
    expect((await readPipelineStatus(ctx)).workflows).toEqual([]);
  });

  it('reads the CI file where the project keeps it', async () => {
    gitlab.state.project.ci_config_path = 'ci/main.yml';
    gitlab.state.files = { 'ci/main.yml': 'variables:\n  A:\n    description: a' };
    const [workflow] = (await readPipelineStatus(ctx)).workflows;
    expect(workflow.path).toBe('ci/main.yml');
    expect(workflow.dispatchInputs).toHaveLength(1);
  });
});

describe('runs', () => {
  it('lists them, all or only the passing ones, and reads one', async () => {
    expect((await readRuns(ctx, 10)).map((run) => run.id)).toEqual([901, 900]);
    expect((await readRuns(ctx, 10, 'success')).map((run) => run.id)).toEqual([900]);
    expect(await readRun(ctx, 900)).toMatchObject({ id: 900, displayTitle: 'Start twice as fast' });
  });

  it('marks one started by hand the way auto-fix looks for it', async () => {
    gitlab.state.pipelines[0].source = 'api';
    expect((await readRuns(ctx, 1))[0].event).toBe('workflow_dispatch');
  });
});

describe('jobs', () => {
  it('come in stage order, with one step that is the log', async () => {
    const jobs = await readPipelineJobs(ctx, 901);
    expect(jobs.map((job) => [job.name, job.stage, job.conclusion])).toEqual([
      ['compile', 'build', 'success'],
      ['unit', 'test', 'failure'],
      ['deploy', 'deploy', 'action_required'],
    ]);
    expect(jobs[1]).toMatchObject({
      runnerName: 'shared-linux',
      steps: [{ number: 1, name: 'Job log', conclusion: 'failure' }],
    });
    expect(jobs[2]).toMatchObject({ playable: true, allowFailure: true, steps: [] });
  });

  it('show their log', async () => {
    const [log] = await readJobLog(ctx, 7012, [{ number: 1 }]);
    expect(log).toMatchObject({ number: 1, errors: 1 });
    expect(log.lines[0]).toEqual({ text: '$ npm test', kind: 'command' });
  });

  it('start by hand, once', async () => {
    await playJob(ctx, 7013);
    expect(gitlab.state.jobs[901][0].status).toBe('pending');
    await expect(playJob(ctx, 7013)).rejects.toThrow(/started/);
  });
});

describe('a failure', () => {
  it('is the failed jobs with the end of their logs', async () => {
    const text = await readFailure(ctx, {
      repo: ctx.ref.key,
      runId: 901,
      displayTitle: 'Bump the runtime',
      runNumber: 42,
      headBranch: 'main',
    });
    expect(text).toContain('Bump the runtime failed');
    expect(text).toContain(`${PROJECT_PATH} · #42 · main`);
    expect(text).toContain('Job: unit (stage test): the script failed');
    expect(text).toContain('ERROR: Job failed: exit code 1');
    expect(text).not.toContain('npm run build');
  });

  it('is annotated per job, as a warning when the job may fail', async () => {
    expect(await readAnnotations(ctx, 901)).toMatchObject({
      annotations: [{ level: 'failure', jobName: 'unit', title: 'The script failed' }],
      counts: { failure: 1, warning: 0, notice: 0 },
    });
    gitlab.state.jobs[901][1].allow_failure = true;
    expect((await readAnnotations(ctx, 901)).counts).toEqual({ failure: 0, warning: 1, notice: 0 });
  });
});

describe('doing something about it', () => {
  it('offers the branches and tags to start from', async () => {
    expect(await readRefs(ctx)).toEqual({
      defaultBranch: 'main',
      branches: ['main', 'perf/start'],
      tags: ['v4.6.0'],
    });
  });

  it('starts one with the variables that were filled in', async () => {
    await startPipeline(ctx, 'main', { TARGET: 'production', EMPTY: '' });
    expect(gitlab.seen(/^POST .*\/pipeline$/)[0].body).toEqual({
      ref: 'main',
      variables: [{ key: 'TARGET', value: 'production' }],
    });
  });

  it('stops one, but not one that is done', async () => {
    await expect(cancelPipeline(ctx, 900)).rejects.toThrow(/already finished/);
    gitlab.state.pipelines[0].status = 'running';
    await cancelPipeline(ctx, 901);
    expect(gitlab.state.pipelines[0].status).toBe('canceled');
  });

  it('retries the failed jobs, or starts a new one on the same ref for all of them', async () => {
    await rerunPipeline(ctx, 901, 'failed');
    expect(gitlab.state.pipelines[0]).toMatchObject({ id: 901, status: 'running' });
    await rerunPipeline(ctx, 901, 'all');
    expect(gitlab.state.pipelines[0]).toMatchObject({ ref: 'main', status: 'pending' });
    expect(gitlab.state.pipelines).toHaveLength(3);
  });

  it('starts a merge request pipeline again through its merge request', async () => {
    gitlab.state.pipelines[0].ref = 'refs/merge-requests/8/head';
    await rerunPipeline(ctx, 901, 'all');
    expect(gitlab.seen(/^POST .*merge_requests\/8\/pipelines$/)).toHaveLength(1);
  });
});

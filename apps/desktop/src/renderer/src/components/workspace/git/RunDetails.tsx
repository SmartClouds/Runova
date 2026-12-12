import type { Project } from '@runova/core';
import { isGitlabKey } from '@runova/core';
import type {
  DurationEstimate,
  GithubActionsRunErrorInput,
  GithubRunJob,
  GithubWorkflowInfo,
  GithubWorkflowRunInfo,
  RunEstimates,
} from '@shared/apiTypes';
import { type LiveEta, spanMs, workStartedAt } from '@shared/pipelineEstimates';
import { useState } from 'react';
import { ForgeProvider, useForge } from '@/components/forge/ForgeProvider';
import { ChevronRight, Copy, ExternalLink, GitBranch, GitCommit } from '@/components/icons';
import { SECTION_HEADING } from '@/components/pageKit';
import { AutoFixControl } from '@/components/pipelines/autoFix/AutoFixControl';
import { AutoFixPanel } from '@/components/pipelines/autoFix/AutoFixPanel';
import { sessionForRun } from '@/components/pipelines/autoFix/autoFixView';
import { useAutoFixSessions } from '@/components/pipelines/autoFix/useAutoFix';
import { DeltaChip, EtaBar, EtaText, UsualHint } from '@/components/pipelines/EstimateBits';
import { runLiveEta } from '@/components/pipelines/estimateView';
import { InlineProblem } from '@/components/pipelines/InlineProblem';
import { RerunRunButton } from '@/components/pipelines/RerunRunButton';
import { copyText, RunAnnotations, useRunAnnotations } from '@/components/pipelines/RunAnnotations';
import {
  isLiveRun,
  RunStatusIcon,
  runDuration,
  runTone,
  spanDuration,
} from '@/components/pipelines/runStatus';
import { StopRunButton } from '@/components/pipelines/StopRunButton';
import { useNow } from '@/components/pipelines/useNow';
import { useRunDetails } from '@/components/pipelines/useRunDetails';
import { useRunEstimates } from '@/components/pipelines/useRunEstimates';
import { useRunFailure } from '@/components/pipelines/useRunFailure';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { timeAgo } from '@/lib/time';
import { cn } from '@/lib/utils';
import { PanelNotice } from './PanelNotice';
import { FailedRunActions, RunChip } from './PipelinesSection';
import { RunJobs, summarizeJobs } from './RunJobs';

const EVENT_LABEL: Record<string, string> = {
  workflow_dispatch: 'manual run',
  pull_request: 'pull request',
  pull_request_target: 'pull request',
  workflow_run: 'workflow run',
  repository_dispatch: 'API trigger',
  merge_group: 'merge queue',
};

function eventLabel(event: string): string {
  return EVENT_LABEL[event] ?? event.replace(/_/g, ' ');
}

/** The pipeline a run belongs to, as much of it as the details need. */
export type RunWorkflow = Pick<GithubWorkflowInfo, 'id' | 'name' | 'htmlUrl'>;

function JobsSection({
  project,
  repo,
  workflow,
  run,
  now,
  details,
  estimates,
}: {
  project: Project;
  repo: string;
  workflow: RunWorkflow;
  run: GithubWorkflowRunInfo;
  now: number;
  details: ReturnType<typeof useRunDetails>;
  estimates: RunEstimates | undefined;
}): React.JSX.Element {
  const { words } = useForge();
  const jobs = details.data;

  return (
    <section aria-label="Jobs" className="space-y-2">
      <div className="flex items-center gap-2">
        <h3 className={SECTION_HEADING}>Jobs</h3>
        {jobs && jobs.length > 0 ? (
          <span className="text-[11px] text-muted-foreground">{summarizeJobs(jobs)}</span>
        ) : null}
      </div>
      {details.isError ? (
        <InlineProblem
          message={`Could not load the jobs from ${words.name}.`}
          reason={details.error.message}
          onRetry={() => void details.refetch()}
        />
      ) : !jobs ? (
        <div data-testid="run-jobs-loading" className="space-y-1.5">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-11 rounded-xl" style={{ width: `${100 - i * 8}%` }} />
          ))}
        </div>
      ) : jobs.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {isLiveRun(run)
            ? `${words.name} has not started any jobs yet.`
            : `No jobs ran for this ${words.run}.`}
        </p>
      ) : (
        <RunJobs
          jobs={jobs}
          now={now}
          estimates={estimates}
          repo={repo}
          project={project}
          run={{
            workflowName: workflow.name,
            displayTitle: run.displayTitle,
            runNumber: run.runNumber,
            headBranch: run.headBranch,
          }}
        />
      )}
    </section>
  );
}

function AnnotationsSection({
  repo,
  workflow,
  run,
}: {
  repo: string;
  workflow: RunWorkflow;
  run: GithubWorkflowRunInfo;
}): React.JSX.Element | null {
  const item = {
    id: run.id,
    repo,
    status: run.status,
    displayTitle: run.displayTitle,
    workflowName: workflow.name,
    runNumber: run.runNumber,
    headBranch: run.headBranch,
    attempt: run.runAttempt,
  };
  const annotations = useRunAnnotations(item, true);
  const data = annotations.data;
  if (!data?.ok || data.annotations.length === 0) return null;

  return (
    <section aria-label="Annotations" className="space-y-2">
      <h3 className={SECTION_HEADING}>Annotations</h3>
      <RunAnnotations run={item} annotations={data.annotations} counts={data.counts} flush />
    </section>
  );
}

/** The failed jobs' errors and the tail of their logs, read only once someone opens it. */
function FailureOutput({ input }: { input: GithubActionsRunErrorInput }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const failure = useRunFailure(input, open);

  return (
    <section aria-label="Failure output" className="space-y-2">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="group/fold flex cursor-pointer items-center gap-1.5 rounded-full py-1 pr-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <ChevronRight
            className={cn(
              'h-3 w-3 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none',
              open && 'rotate-90',
            )}
          />
          <span className={cn(SECTION_HEADING, 'group-hover/fold:text-foreground/80')}>
            Failure output
          </span>
        </button>
        {open && failure.data ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="ml-auto text-muted-foreground"
            aria-label="Copy failure output"
            onClick={() => void copyText(failure.data, 'Failure output copied.')}
          >
            <Copy />
            Copy
          </Button>
        ) : null}
      </div>
      {!open ? null : failure.isError ? (
        <InlineProblem
          message="Could not read the failure."
          reason={failure.error.message}
          onRetry={() => void failure.refetch()}
        />
      ) : failure.data === undefined ? (
        <div data-testid="run-failure-loading" className="space-y-1.5">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-3.5 rounded" style={{ width: `${96 - i * 14}%` }} />
          ))}
        </div>
      ) : (
        <pre className="max-h-72 select-text overflow-auto whitespace-pre-wrap break-words rounded-xl bg-foreground/[0.04] p-3 font-mono text-[11px] leading-relaxed ring-1 ring-inset ring-foreground/[0.08]">
          {failure.data}
        </pre>
      )}
    </section>
  );
}

/** ` · took 2m 5s`, or nothing when the span cannot be told. */
function withSpan(verb: string, span: string): string {
  return span ? ` · ${verb} ${span}` : '';
}

function RunFacts({
  run,
  jobs,
  now,
  label,
  usual,
  eta,
}: {
  run: GithubWorkflowRunInfo;
  /** The run's jobs, once read: the run's clock starts when the first of them does. */
  jobs: GithubRunJob[] | undefined;
  now: number;
  /** What the progress bar is named after: the pipeline. */
  label: string;
  /** What the pipeline's runs usually take, when earlier runs say. */
  usual: DurationEstimate | null | undefined;
  eta: LiveEta | null;
}): React.JSX.Element {
  const live = isLiveRun(run);
  const workStart = workStartedAt(jobs);
  // Still waiting for a runner: nothing is counted against the usual time yet.
  const waiting = live && !workStart && runTone(run).outcome === 'queued';
  // A re-run keeps the first attempt's creation time, so a running one goes by its first job.
  const from = live && workStart ? workStart : run.createdAt;
  const timing = waiting
    ? `Queued ${timeAgo(run.createdAt)}${withSpan('waiting', spanDuration(run.createdAt, null, now))}`
    : live
      ? `Started ${timeAgo(from)}${withSpan('running for', spanDuration(from, null, now))}`
      : `Started ${timeAgo(run.createdAt)}${withSpan('took', runDuration(run))}`;
  // Only a passing run is held up to the usual time: a failed one stopped early. It is measured
  // the way the usual time is, from the first job's start.
  const tookMs =
    run.conclusion === 'success' ? spanMs(workStart ?? run.createdAt, run.updatedAt) : null;

  return (
    <div className="space-y-1">
      <ul className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] text-muted-foreground">
        {run.headBranch ? (
          <li className="flex items-center gap-1">
            <GitBranch className="h-3 w-3" />
            <span className="font-mono">{run.headBranch}</span>
          </li>
        ) : null}
        <li>{`#${run.runNumber}`}</li>
        {(run.runAttempt ?? 1) > 1 ? <li>{`Attempt ${run.runAttempt}`}</li> : null}
        {run.event ? <li>{eventLabel(run.event)}</li> : null}
        {run.actor ? <li>{`by ${run.actor}`}</li> : null}
        {run.headSha ? (
          <li className="flex items-center gap-1">
            <GitCommit className="h-3 w-3" />
            <SimpleTooltip label={run.headSha}>
              <span className="font-mono">{run.headSha.slice(0, 7)}</span>
            </SimpleTooltip>
          </li>
        ) : null}
      </ul>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <SimpleTooltip label={new Date(from).toLocaleString()} side="bottom" align="start">
          <p className="w-fit text-[11px] text-muted-foreground">{timing}</p>
        </SimpleTooltip>
        {usual && waiting ? (
          <>
            <span aria-hidden className="text-[11px] text-muted-foreground">
              ·
            </span>
            <UsualHint estimate={usual} lead="usually" />
          </>
        ) : null}
        {usual && eta ? (
          <>
            <span aria-hidden className="text-[11px] text-muted-foreground">
              ·
            </span>
            <EtaText eta={eta} estimate={usual} />
          </>
        ) : null}
        {usual && tookMs !== null ? <DeltaChip actualMs={tookMs} estimate={usual} /> : null}
      </div>
      {usual && eta ? (
        <EtaBar eta={eta} estimate={usual} label={label} className="mt-1.5 max-w-md" />
      ) : null}
    </div>
  );
}

/**
 * Everything about one pipeline's latest run: what it ran for and how it ended, each job with its
 * steps, what the jobs flagged, and (for a failure) the output that explains it.
 */
export function RunDetails(props: {
  project: Project;
  repo: string;
  workflow: RunWorkflow;
  run: GithubWorkflowRunInfo | null;
}): React.JSX.Element {
  const around = useForge();
  // The run says which host it is from, so the details speak for it wherever they are shown.
  const kind = isGitlabKey(props.repo) ? 'gitlab' : 'github';
  return (
    <ForgeProvider forge={around.forge?.key === props.repo ? around.forge : null} kind={kind}>
      <RunDetailsBody {...props} />
    </ForgeProvider>
  );
}

function RunDetailsBody({
  project,
  repo,
  workflow,
  run,
}: {
  project: Project;
  repo: string;
  workflow: RunWorkflow;
  run: GithubWorkflowRunInfo | null;
}): React.JSX.Element {
  const { words } = useForge();
  const live = run ? isLiveRun(run) : false;
  const now = useNow(live);
  // Read here rather than in the jobs section, so the header's estimate can follow the jobs too.
  const details = useRunDetails(repo, run, run !== null);
  const estimates = useRunEstimates(repo, workflow.id, run?.id, run !== null).data;
  const { sessions } = useAutoFixSessions();
  const autoFix = run ? sessionForRun(sessions, repo, run.id) : null;

  if (!run) {
    return (
      <section
        aria-label={`${workflow.name} details`}
        className="min-h-0 min-w-0 flex-1 overflow-y-auto"
      >
        <div className="p-5">
          <h2 className="break-words text-base font-semibold">{workflow.name}</h2>
          <PanelNotice
            title="Never run"
            body="This pipeline has not run yet."
            action={{
              label:
                words.name === 'GitLab' ? 'Open pipelines on GitLab' : 'Open workflow on GitHub',
              run: () => void window.runova.shell.openExternal(workflow.htmlUrl),
            }}
          />
        </div>
      </section>
    );
  }

  const tone = runTone(run);
  const failureInput: GithubActionsRunErrorInput = {
    repo,
    runId: run.id,
    workflowName: workflow.name,
    displayTitle: run.displayTitle,
    runNumber: run.runNumber,
    headBranch: run.headBranch,
    attempt: run.runAttempt,
  };

  return (
    <section
      aria-label={`${workflow.name} details`}
      className="min-h-0 min-w-0 flex-1 overflow-y-auto"
    >
      <div className="mx-auto max-w-3xl space-y-6 p-5">
        <header className="space-y-3">
          <div className="flex items-start gap-3">
            <RunStatusIcon tone={tone} className="h-9 w-9 rounded-xl" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="min-w-0 break-words text-base font-semibold">{workflow.name}</h2>
                <RunChip tone={tone} />
              </div>
              <p className="break-words text-sm text-foreground/90">{run.displayTitle}</p>
            </div>
          </div>
          <RunFacts
            run={run}
            jobs={details.data}
            now={now}
            label={workflow.name}
            usual={estimates?.run}
            eta={runLiveEta(run, details.data, estimates, now)}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {tone.outcome === 'failed' ? (
              <FailedRunActions project={project} run={failureInput} className="p-0" />
            ) : null}
            {live && !autoFix && run.headBranch ? (
              <AutoFixControl
                target={{
                  projectId: project.id,
                  repo,
                  workflowId: workflow.id,
                  workflowName: workflow.name,
                  branch: run.headBranch,
                  runId: run.id,
                  runNumber: run.runNumber,
                }}
                live
                className="h-6 px-2 text-[11px]"
              />
            ) : null}
            {live ? (
              <StopRunButton
                item={{
                  id: run.id,
                  repo,
                  workflowName: workflow.name,
                  runNumber: run.runNumber,
                }}
                className="h-6 px-2 text-[11px]"
              />
            ) : (
              <RerunRunButton
                projectId={project.id}
                repo={repo}
                workflowName={workflow.name}
                run={run}
                canRerunFailed={tone.outcome === 'failed' || tone.outcome === 'cancelled'}
              />
            )}
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              onClick={() => void window.runova.shell.openExternal(run.htmlUrl)}
            >
              <ExternalLink />
              Open {words.run} on {words.name}
            </Button>
          </div>
        </header>

        {autoFix ? (
          <AutoFixPanel
            session={autoFix}
            className="rounded-xl bg-primary/[0.04] p-3.5 ring-1 ring-inset ring-primary/15"
          />
        ) : null}
        <JobsSection
          project={project}
          repo={repo}
          workflow={workflow}
          run={run}
          now={now}
          details={details}
          estimates={estimates}
        />
        <AnnotationsSection repo={repo} workflow={workflow} run={run} />
        {tone.outcome === 'failed' ? <FailureOutput input={failureInput} /> : null}
      </div>
    </section>
  );
}

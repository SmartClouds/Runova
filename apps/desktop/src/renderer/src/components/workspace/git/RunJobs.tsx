import type { Project } from '@runova/core';
import type {
  DurationEstimate,
  GithubRunJob,
  GithubRunStep,
  GithubStepLog,
  JobEstimate,
  RunEstimates,
} from '@shared/apiTypes';
import { spanMs, stepKeys } from '@shared/pipelineEstimates';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { useForge } from '@/components/forge/ForgeProvider';
import {
  ChevronRight,
  CircleX,
  ExternalLink,
  Play,
  Spinner,
  TriangleAlert,
} from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { DeltaChip, EtaBar, EtaText, UsualHint } from '@/components/pipelines/EstimateBits';
import { etaText, jobLiveEta, stepLiveEta } from '@/components/pipelines/estimateView';
import { RunStatusIcon, runTone, StepGlyph, spanDuration } from '@/components/pipelines/runStatus';
import { useJobLog } from '@/components/pipelines/useJobLog';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { FixStepDialog, type StepFixTarget } from './FixStepDialog';
import { StepLog, type StepLogState } from './StepLog';

/** What the run around the jobs is, so a step's fix can say where it failed. */
export type RunFacts = Pick<
  StepFixTarget,
  'workflowName' | 'displayTitle' | 'runNumber' | 'headBranch'
>;

const SUMMARY_ORDER = ['failed', 'running', 'queued', 'passed', 'cancelled'];

/** "1 failed · 1 running · 2 passed": what the jobs came to, worst first. */
export function summarizeJobs(jobs: GithubRunJob[]): string {
  const counts = new Map<string, number>();
  for (const job of jobs) {
    const tone = runTone(job);
    const key = tone.outcome === 'other' ? tone.label.toLowerCase() : tone.outcome;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const known = SUMMARY_ORDER.filter((key) => counts.has(key));
  const rest = [...counts.keys()].filter((key) => !SUMMARY_ORDER.includes(key));
  return [...known, ...rest].map((key) => `${counts.get(key)} ${key}`).join(' · ');
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** How long a job or step took. Skipped ones never ran, so they show nothing. */
function elapsed(
  item: Pick<GithubRunStep, 'status' | 'conclusion' | 'startedAt' | 'completedAt'>,
  now: number,
): string {
  if (item.conclusion === 'skipped') return '';
  return spanDuration(
    item.startedAt,
    item.completedAt,
    item.status === 'in_progress' ? now : undefined,
  );
}

/** How long a finished item that passed took, the only kind worth holding up to its usual time. */
function passedMs(
  item: Pick<GithubRunStep, 'conclusion' | 'startedAt' | 'completedAt'>,
): number | null {
  return item.conclusion === 'success' ? spanMs(item.startedAt, item.completedAt) : null;
}

/** Not started yet, and not going to be skipped as far as anyone knows. */
function waitingToStart(item: Pick<GithubRunStep, 'status' | 'startedAt'>): boolean {
  return item.startedAt === null && item.status !== 'completed';
}

/** A step that never started (queued, or skipped) has no log to open. */
function hasLog(step: GithubRunStep): boolean {
  return step.startedAt !== null && step.conclusion !== 'skipped';
}

/** The errors and warnings a step printed, once its log is in. */
function LogCounts({ log }: { log: GithubStepLog | undefined }): React.JSX.Element | null {
  if (!log || (log.errors === 0 && log.warnings === 0)) return null;
  const badge =
    'inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 text-[10px] font-medium tabular-nums';
  return (
    <span className="flex shrink-0 items-center gap-1">
      {log.errors > 0 ? (
        <span
          aria-label={plural(log.errors, 'error')}
          className={cn(badge, 'bg-destructive/10 text-destructive')}
        >
          <CircleX className="h-2.5 w-2.5" />
          {log.errors}
        </span>
      ) : null}
      {log.warnings > 0 ? (
        <span
          aria-label={plural(log.warnings, 'warning')}
          className={cn(badge, 'bg-warning/10 text-warning')}
        >
          <TriangleAlert className="h-2.5 w-2.5" />
          {log.warnings}
        </span>
      ) : null}
    </span>
  );
}

/** What a step that can open onto its log needs: where the log is at, and how to fix it. */
interface StepLogSource {
  state: StepLogState;
  githubUrl: string | null;
  fix: { project: Project; target: StepFixTarget } | null;
}

function StepRow({
  step,
  now,
  estimate,
  log,
  open,
  onToggle,
}: {
  step: GithubRunStep;
  now: number;
  /** What this step usually takes, when earlier runs say. */
  estimate?: DurationEstimate;
  /** Only for a step that can be opened onto its log. */
  log?: StepLogSource;
  open: boolean;
  onToggle: () => void;
}): React.JSX.Element {
  const logId = useId();
  const [fixing, setFixing] = useState(false);
  const tone = runTone(step);
  const failed = tone.outcome === 'failed';
  const muted = tone.outcome === 'cancelled' || tone.label === 'Skipped';
  const duration = elapsed(step, now);
  const eta = stepLiveEta(step, estimate, now);
  const tookMs = passedMs(step);
  const stepLog = log?.state.kind === 'ready' ? log.state.log : undefined;
  const counts = stepLog
    ? [
        stepLog.errors > 0 ? plural(stepLog.errors, 'error') : null,
        stepLog.warnings > 0 ? plural(stepLog.warnings, 'warning') : null,
      ]
    : [];

  const content = (
    <>
      <StepGlyph tone={tone} />
      <span className="w-5 shrink-0 text-right text-[10px] tabular-nums text-muted-foreground/70">
        {step.number}
      </span>
      <span className="min-w-0 flex-1 break-words">{step.name}</span>
      <LogCounts log={stepLog} />
      {estimate && eta ? <EtaText eta={eta} estimate={estimate} /> : null}
      {estimate && tookMs !== null ? (
        <DeltaChip actualMs={tookMs} estimate={estimate} only="slower" />
      ) : null}
      {estimate && waitingToStart(step) ? <UsualHint estimate={estimate} /> : null}
      <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{duration}</span>
      {log ? (
        <ChevronRight
          className={cn(
            'h-2.5 w-2.5 shrink-0 text-muted-foreground/40 transition-transform duration-150 group-hover/step:text-muted-foreground motion-reduce:transition-none',
            open && 'rotate-90 text-muted-foreground',
          )}
        />
      ) : (
        // Keeps the durations of plain rows lined up with the ones that open.
        <span className="w-2.5 shrink-0" />
      )}
    </>
  );
  const row = 'flex w-full items-center gap-2.5 rounded-lg px-2 py-1 text-left text-xs';

  return (
    <li
      data-failed={failed ? 'true' : undefined}
      className={cn(
        'rounded-lg',
        failed && 'bg-destructive/[0.06] ring-1 ring-inset ring-destructive/20',
        muted && 'text-muted-foreground/70',
      )}
    >
      {log ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? logId : undefined}
          // One clear name instead of the glyph, number, name and time as run-together fragments.
          aria-label={[
            `Step ${step.number}: ${step.name}`,
            tone.label,
            ...counts,
            duration,
            eta ? etaText(eta) : '',
          ]
            .filter(Boolean)
            .join(', ')}
          onClick={onToggle}
          className={cn(
            row,
            'group/step cursor-pointer outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/60',
            open && !failed && 'bg-foreground/[0.03]',
          )}
        >
          {content}
        </button>
      ) : (
        <div className={row}>{content}</div>
      )}
      {estimate && eta ? (
        // Lined up under the step's name, past its glyph and number.
        <div className="pb-1.5 pl-[3.25rem] pr-6">
          <EtaBar eta={eta} estimate={estimate} label={step.name} size="sm" />
        </div>
      ) : null}
      {log && open ? (
        <StepLog
          id={logId}
          stepName={step.name}
          state={log.state}
          githubUrl={log.githubUrl}
          failed={failed}
          onFix={log.fix ? () => setFixing(true) : undefined}
        />
      ) : null}
      {log?.fix && stepLog ? (
        <FixStepDialog
          project={log.fix.project}
          target={log.fix.target}
          log={stepLog}
          failed={failed}
          open={fixing}
          onOpenChange={setFixing}
        />
      ) : null}
    </li>
  );
}

function JobCard({
  job,
  open,
  onToggle,
  now,
  usual,
  repo,
  project,
  run,
  isStepOpen,
  onToggleStep,
}: {
  job: GithubRunJob;
  open: boolean;
  onToggle: () => void;
  now: number;
  /** What this job and its steps usually take, when earlier runs say. */
  usual?: JobEstimate;
  repo?: string;
  project?: Project;
  run?: RunFacts;
  isStepOpen: (step: GithubRunStep) => boolean;
  onToggleStep: (step: GithubRunStep, open: boolean) => void;
}): React.JSX.Element {
  const { words, kind } = useForge();
  const stepsId = useId();
  const tone = runTone(job);
  const duration = elapsed(job, now);
  const eta = jobLiveEta(job, usual, now);
  const tookMs = passedMs(job);
  const keys = stepKeys(job.steps);
  // Read as soon as the job is open, so its steps show their error and warning counts.
  const jobLog = useJobLog(repo ?? '', job, open && Boolean(repo));

  function logSource(step: GithubRunStep): StepLogSource | undefined {
    if (!repo || !hasLog(step)) return undefined;
    const state: StepLogState =
      job.status !== 'completed'
        ? { kind: 'waiting' }
        : jobLog.isError
          ? { kind: 'error', reason: jobLog.error.message, retry: () => void jobLog.refetch() }
          : !jobLog.data
            ? { kind: 'loading' }
            : {
                kind: 'ready',
                log: jobLog.data.find((item) => item.number === step.number) ?? {
                  number: step.number,
                  lines: [],
                  errors: 0,
                  warnings: 0,
                },
              };
    return {
      state,
      // GitLab's log is the job's own page, so there is no step to point at.
      githubUrl: job.htmlUrl
        ? kind === 'gitlab'
          ? job.htmlUrl
          : `${job.htmlUrl}#step:${step.number}:1`
        : null,
      fix: project
        ? {
            project,
            target: {
              ...run,
              repo,
              jobId: job.id,
              jobName: job.name,
              stepNumber: step.number,
              stepName: step.name,
            },
          }
        : null,
    };
  }

  return (
    <li
      className={cn(
        // Rings, not borders: the theme's global border colour would hide the tint.
        'rounded-xl ring-1 ring-inset',
        tone.outcome === 'failed'
          ? 'bg-destructive/[0.04] ring-destructive/20'
          : 'bg-foreground/[0.025] ring-foreground/[0.08]',
      )}
    >
      <div className="flex items-center gap-1 pr-1.5">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={stepsId}
          // One clear name instead of the glyph, name and time read as run-together fragments.
          aria-label={[job.name, tone.label, duration, eta ? etaText(eta) : '']
            .filter(Boolean)
            .join(', ')}
          onClick={onToggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <ChevronRight
            className={cn(
              'h-3 w-3 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none',
              open && 'rotate-90',
            )}
          />
          <RunStatusIcon tone={tone} className="h-6 w-6 rounded-md" />
          <span className="sr-only">{tone.label}</span>
          <span className="min-w-0 flex-1 break-words text-[13px] font-medium">{job.name}</span>
          {usual && eta ? <EtaText eta={eta} estimate={usual.estimate} /> : null}
          {usual && tookMs !== null ? (
            <DeltaChip actualMs={tookMs} estimate={usual.estimate} />
          ) : null}
          {usual && waitingToStart(job) ? <UsualHint estimate={usual.estimate} /> : null}
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
            {duration}
          </span>
        </button>
        {job.allowFailure && tone.outcome === 'failed' ? (
          <Chip tone="warning">Allowed to fail</Chip>
        ) : null}
        {job.playable && repo ? <PlayJobButton repo={repo} job={job} /> : null}
        {job.htmlUrl ? (
          <SimpleTooltip label={`Open job on ${words.name}`}>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Open ${job.name} on ${words.name}`}
              onClick={() => void window.runova.shell.openExternal(job.htmlUrl as string)}
            >
              <ExternalLink />
            </Button>
          </SimpleTooltip>
        ) : null}
      </div>
      {usual && eta ? (
        // Under the job's name, past the chevron and status icon.
        <div className="pb-2.5 pl-[3.75rem] pr-4">
          <EtaBar eta={eta} estimate={usual.estimate} label={job.name} />
        </div>
      ) : null}
      {open ? (
        <div id={stepsId} className="px-2 pb-2">
          {job.steps.length === 0 ? (
            <p className="px-2 py-1 text-xs text-muted-foreground">
              {job.playable
                ? 'This job waits until somebody starts it.'
                : kind === 'gitlab'
                  ? 'No log yet.'
                  : 'No steps yet.'}
            </p>
          ) : (
            <ol aria-label={`${job.name} steps`} className="space-y-px">
              {job.steps.map((step, index) => {
                const stepOpen = isStepOpen(step);
                return (
                  <StepRow
                    key={step.number}
                    step={step}
                    now={now}
                    estimate={usual?.steps[keys[index] as string]}
                    log={logSource(step)}
                    open={stepOpen}
                    onToggle={() => onToggleStep(step, !stepOpen)}
                  />
                );
              })}
            </ol>
          )}
        </div>
      ) : null}
    </li>
  );
}

/** Starts a job GitLab holds back until somebody says go, a deployment most of the time. */
function PlayJobButton({ repo, job }: { repo: string; job: GithubRunJob }): React.JSX.Element {
  const queryClient = useQueryClient();
  const [starting, setStarting] = useState(false);

  async function start(): Promise<void> {
    const sure = await confirmDialog({
      title: `Start ${job.name}?`,
      description: `It runs now, in the stage ${job.stage ?? 'it belongs to'}.`,
      confirmLabel: 'Start job',
    });
    if (!sure) return;
    setStarting(true);
    try {
      const result = await window.runova.pipelines.playJob({ repo, jobId: job.id });
      if (!result.ok) {
        toast.error(`Could not start ${job.name}`, { description: result.error });
        return;
      }
      toast.success(`${job.name} started`);
      void queryClient.invalidateQueries({ queryKey: queryKeys.runDetailsAll });
    } finally {
      setStarting(false);
    }
  }

  return (
    <Button
      type="button"
      variant="tint"
      size="xs"
      aria-label={`Start ${job.name}`}
      disabled={starting}
      onClick={() => void start()}
    >
      {starting ? <Spinner className="animate-spin" /> : <Play />}
      Start
    </Button>
  );
}

const JOB_ORDER: Record<string, number> = { failed: 0, running: 1, queued: 2 };

/**
 * The jobs of a run, each one folding open onto its steps. Failures come first, then running and
 * queued jobs, so the one that broke is not buried in a long matrix; the rest keep GitHub's order.
 * A failed or running job, and a run's only job, start open; anything the user folds or opens
 * stays that way when the jobs refresh.
 *
 * Given the repo, each step that ran also opens onto its own log, and a job's first failed step
 * starts open on it. Given the project too, a step that failed or warned can be fixed with AI.
 *
 * Given the pipeline's estimates, a running job and step count down with a progress bar, what has
 * not started shows its usual time, and a passed job (or a much slower step) says how it compared.
 */
export function RunJobs({
  jobs,
  now,
  estimates,
  repo,
  project,
  run,
}: {
  jobs: GithubRunJob[];
  now?: number;
  /** What the pipeline's jobs and steps usually take. Without it, no estimates are shown. */
  estimates?: RunEstimates;
  repo?: string;
  project?: Project;
  run?: RunFacts;
}): React.JSX.Element {
  const [chosen, setChosen] = useState<Record<number, boolean>>({});
  const [chosenSteps, setChosenSteps] = useState<Record<string, boolean>>({});
  const clock = now ?? Date.now();
  // Array.prototype.sort is stable, so equal ranks stay in the order GitHub listed them.
  const ordered = [...jobs].sort(
    (a, b) => (JOB_ORDER[runTone(a).outcome] ?? 3) - (JOB_ORDER[runTone(b).outcome] ?? 3),
  );

  const list = (items: GithubRunJob[]): React.JSX.Element => (
    <ul className="space-y-1.5">
      {items.map((job) => {
        const outcome = runTone(job).outcome;
        const open =
          chosen[job.id] ?? (jobs.length === 1 || outcome === 'failed' || outcome === 'running');
        const firstFailed = job.steps.find(
          (step) => hasLog(step) && runTone(step).outcome === 'failed',
        );
        return (
          <JobCard
            key={job.id}
            job={job}
            open={open}
            now={clock}
            usual={estimates?.jobs[job.name]}
            onToggle={() => setChosen((current) => ({ ...current, [job.id]: !open }))}
            repo={repo}
            project={project}
            run={run}
            isStepOpen={(step) =>
              chosenSteps[`${job.id}:${step.number}`] ?? step.number === firstFailed?.number
            }
            onToggleStep={(step, next) =>
              setChosenSteps((current) => ({ ...current, [`${job.id}:${step.number}`]: next }))
            }
          />
        );
      })}
    </ul>
  );

  // Stages run one after the other, so on GitLab their order says more than failures first does.
  const stages = [...new Set(jobs.flatMap((job) => (job.stage ? [job.stage] : [])))];
  if (stages.length === 0) return list(ordered);
  return (
    <div className="space-y-4">
      {stages.map((stage) => {
        const inStage = ordered.filter((job) => job.stage === stage);
        return (
          <section key={stage} aria-label={`Stage ${stage}`} className="space-y-1.5">
            <div className="flex items-center gap-2 px-0.5">
              <h4 className="font-mono text-[11px] font-medium text-foreground/80">{stage}</h4>
              <span className="text-[10px] text-muted-foreground">{summarizeJobs(inStage)}</span>
              <span aria-hidden className="h-px flex-1 bg-foreground/[0.07]" />
            </div>
            {list(inStage)}
          </section>
        );
      })}
    </div>
  );
}

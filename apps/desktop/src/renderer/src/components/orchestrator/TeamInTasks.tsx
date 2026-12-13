import { isRunOver, type OrchestrationState, type OrchestratorTask } from '@runova/core';
import type { OrchestratorRunView } from '@shared/orchestratorTypes';
import { useNavigate } from 'react-router-dom';
import { Bell, DiagramProject, Pause, Play } from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { CliLogo } from '../cliLogos';
import { ActivityTimeline } from './ActivityTimeline';
import { memberName, phaseText, plural, seatCli, taskStatus } from './runText';
import { StageTrack } from './TaskList';
import { TaskStoryView } from './TaskStoryView';
import { useLiveRuns, useRunActions, useTaskHistory } from './useOrchestrator';

/** What the Tasks section shows of a team (E151): its run, who has a task, and a task's history. */

/** The team at work on a project, or null. */
export function useProjectTeam(projectId: string): OrchestratorRunView | null {
  const runs = useLiveRuns();
  return (
    runs.data?.find((view) => view.state.projectId === projectId && !isRunOver(view.state)) ?? null
  );
}

/** Opens a run on the Orchestrator page. */
export function useGoToRun(): (runId: string) => void {
  const navigate = useNavigate();
  return (runId) => navigate(`/orchestrator?run=${encodeURIComponent(runId)}`);
}

/** Who has a task right now, and what they do with it. Null while nobody has started on it. */
export function teamTask(
  view: OrchestratorRunView | null,
  taskId: string,
): {
  task: OrchestratorTask;
  who: string | null;
  cliId: string | null;
  label: string;
  warn: boolean;
} | null {
  const run = view?.state;
  const task = run?.tasks.find((item) => item.id === taskId);
  if (!run || !task) return null;
  const status = taskStatus(run, task);
  const seat = task.job?.seatId ?? task.session?.seatId ?? null;
  return {
    task,
    who: seat ? memberName(run, seat) : null,
    cliId: seat ? seatCli(run, seat) : null,
    label: status.label,
    warn: status.tone === 'warning',
  };
}

/** The line on a card or station of a task a team has: the agent, what it does, how far it is. */
export function TeamTaskLine({
  run,
  taskId,
  narrow = false,
}: {
  run: OrchestratorRunView;
  taskId: string;
  /** Only who and how far, where what they do is said next to it. */
  narrow?: boolean;
}): React.JSX.Element | null {
  const part = teamTask(run, taskId);
  if (!part) return null;
  const status = taskStatus(run.state, part.task);
  return (
    <span className="flex min-w-0 items-center gap-2 text-[11px]">
      {part.cliId ? <CliLogo cliId={part.cliId} className="h-3 w-3 shrink-0" /> : null}
      <span className="min-w-0 flex-1 truncate">
        {part.who ? <span className="mr-1.5 font-medium">{part.who}</span> : null}
        {narrow ? null : (
          <span className={status.tone === 'warning' ? 'text-warning' : 'text-muted-foreground'}>
            {status.label}
          </span>
        )}
      </span>
      <StageTrack task={part.task} className="w-16" />
    </span>
  );
}

function progress(run: OrchestrationState): string {
  const done = run.tasks.filter((task) => task.stage === 'done').length;
  return run.tasks.length > 0 ? `${done} of ${run.tasks.length} tasks done` : run.team.name;
}

/** The team at work on this project, where the run button is otherwise. */
export function TeamLiveStrip({
  view,
  onOpen,
}: {
  view: OrchestratorRunView;
  /** Called when the user goes to the run, so an overlay can close itself. */
  onOpen?: () => void;
}): React.JSX.Element {
  const { act } = useRunActions();
  const goToRun = useGoToRun();
  const run = view.state;
  const phase = phaseText(run.phase, run.paused !== null);
  const waiting = view.inbox.length;
  const open = (): void => {
    onOpen?.();
    goToRun(run.id);
  };
  return (
    <section
      aria-label="Team at work"
      className={cn(
        'flex items-center gap-2.5 rounded-xl border px-3 py-2.5',
        waiting > 0 ? 'border-warning/40 bg-warning/[0.07]' : 'border-primary/30 bg-primary/[0.06]',
      )}
    >
      <CliLogo cliId={run.team.head.cliId} className="h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-semibold">
          <span className="truncate">{run.team.head.name}&rsquo;s team</span>
          <Chip tone={phase.tone} dot pulse={phase.live}>
            {phase.label}
          </Chip>
        </p>
        <p className="truncate text-[11px] text-muted-foreground tabular-nums">
          {waiting > 0 ? (
            <span className="text-warning">
              <Bell aria-hidden className="mr-1 inline h-2.5 w-2.5" />
              {plural(waiting, 'thing waits', 'things wait')} for you
            </span>
          ) : (
            progress(run)
          )}
        </p>
      </div>
      <div className="flex shrink-0 items-center">
        {run.paused ? (
          <SimpleTooltip label="Resume the team">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Resume the team"
              onClick={() => void act(run.id, { type: 'resume' }, 'resume the team')}
            >
              <Play />
            </Button>
          </SimpleTooltip>
        ) : (
          <SimpleTooltip label="Pause the team">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Pause the team"
              onClick={() => void act(run.id, { type: 'pause' }, 'pause the team')}
            >
              <Pause />
            </Button>
          </SimpleTooltip>
        )}
        <SimpleTooltip label="Open the run">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Open the run"
            onClick={open}
          >
            <DiagramProject />
          </Button>
        </SimpleTooltip>
      </div>
    </section>
  );
}

/** The History tab of a task's details: who did what on it, in every run a team had it. */
export function TaskTeamHistory({
  projectId,
  taskId,
}: {
  projectId: string;
  taskId: string;
}): React.JSX.Element {
  const query = useTaskHistory(projectId, taskId);
  if (query.isPending) {
    return (
      <p aria-busy="true" className="text-[12px] text-muted-foreground">
        Reading the history…
      </p>
    );
  }
  if (query.isError) {
    return (
      <div className="space-y-2 text-[12px]">
        <p role="alert">The history could not be read.</p>
        <Button type="button" size="sm" variant="soft" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  const { story, entries } = query.data;
  if (entries.length === 0) {
    return (
      <p className="text-[12px] text-muted-foreground">
        No team has worked on this task yet. Once one does, you can read here who planned, tested,
        built and reviewed it, and what they asked.
      </p>
    );
  }
  return (
    <div className="space-y-5">
      <TaskStoryView story={story} />
      <section aria-label="Everything that happened">
        <h3 className="mb-1.5 text-[11px] font-semibold text-muted-foreground">
          Everything that happened
        </h3>
        <ActivityTimeline label="Log of this task" entries={entries} />
      </section>
    </div>
  );
}

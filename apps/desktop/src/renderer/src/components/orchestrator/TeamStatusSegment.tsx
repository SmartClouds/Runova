import { isRunOver } from '@runova/core';
import { Users } from '@/components/icons';
import { segmentClass } from '@/components/layout/statusBarKit';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { phaseText, plural } from './runText';
import { useGoToRun } from './TeamInTasks';
import { useLiveRuns } from './useOrchestrator';

/** The status bar's item for teams, there while one is at work. The one that waits comes first. */
export function TeamStatusSegment(): React.JSX.Element | null {
  const runs = useLiveRuns();
  const goToRun = useGoToRun();
  const live = (runs.data ?? [])
    .filter((view) => !isRunOver(view.state))
    .sort(
      (a, b) =>
        Number(b.inbox.length > 0) - Number(a.inbox.length > 0) ||
        b.state.createdAt - a.state.createdAt,
    );
  const [view] = live;
  if (!view) return null;
  const run = view.state;
  const done = run.tasks.filter((task) => task.stage === 'done').length;
  const waiting = view.inbox.length;
  const what =
    waiting > 0
      ? `${plural(waiting, 'thing waits', 'things wait')} for you`
      : phaseText(run.phase, run.paused !== null).label.toLowerCase();
  const label = `Team on ${run.title}, ${what}, ${done} of ${run.tasks.length} done`;
  return (
    <SimpleTooltip
      side="top"
      label={live.length > 1 ? `${label}. ${live.length - 1} more at work.` : label}
    >
      <button
        type="button"
        aria-label={label}
        onClick={() => goToRun(run.id)}
        className={cn(segmentClass, waiting > 0 && 'text-warning')}
      >
        <Users
          aria-hidden
          className={cn('h-3 w-3', waiting === 0 && !run.paused && 'text-primary')}
        />
        <span className="font-medium">
          {waiting > 0 ? 'Needs you' : run.paused ? 'Paused' : 'Team'}
        </span>
        <span className="tabular-nums">
          {done}/{run.tasks.length}
        </span>
        {live.length > 1 ? <span className="opacity-70">+{live.length - 1}</span> : null}
      </button>
    </SimpleTooltip>
  );
}

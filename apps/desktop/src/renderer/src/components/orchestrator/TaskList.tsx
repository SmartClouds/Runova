import {
  type ActivityEntry,
  formatTokenCount,
  isRunOver,
  type OrchestrationState,
  type OrchestratorTask,
  taskStory,
} from '@runova/core';
import { useMemo, useState } from 'react';
import { Ban, Check, ChevronRight, Redo, TerminalSquare } from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import type { Act } from './RunInbox';
import {
  inOrder,
  memberName,
  type RunInfo,
  STAGE_INFO,
  stageProgress,
  taskStatus,
} from './runText';
import { TaskStoryView } from './TaskStoryView';

/** The tasks of a run in the order they can be done, each with its stages and its whole story. */

const STEP_TONE: Record<string, string> = {
  tests: STAGE_INFO.tests.tone,
  build: STAGE_INFO.build.tone,
  review: STAGE_INFO.review.tone,
  merge: 'var(--foreground)',
};

export function StageTrack({
  task,
  className,
}: {
  task: Pick<OrchestratorTask, 'stage' | 'assignment'>;
  className?: string;
}): React.JSX.Element {
  const steps = stageProgress(task);
  const words = steps
    .filter((step) => step.state === 'done' || step.state === 'now')
    .map((step) => `${step.label}${step.state === 'now' ? ' under way' : ' done'}`)
    .join(', ');
  return (
    <span
      role="img"
      aria-label={words || 'Not started'}
      className={cn('flex w-24 shrink-0 gap-[3px]', className)}
    >
      {steps.map((step) => (
        <span
          key={step.key}
          className={cn(
            'h-1.5 flex-1 rounded-full',
            step.state === 'next' && 'bg-foreground/10',
            step.state === 'skipped' && 'border border-dashed border-foreground/20',
            step.state === 'now' && 'relay-station-glow',
          )}
          style={
            step.state === 'done' || step.state === 'now'
              ? { background: `hsl(${STEP_TONE[step.key]}${step.state === 'now' ? ' / 0.6' : ''})` }
              : undefined
          }
        />
      ))}
    </span>
  );
}

function TaskActions({
  run,
  task,
  act,
  onOpenTerminal,
}: {
  run: OrchestrationState;
  task: OrchestratorTask;
  act: Act;
  onOpenTerminal: (tabId: string) => void;
}): React.JSX.Element | null {
  const [retrying, setRetrying] = useState(false);
  const [note, setNote] = useState('');
  const tabId = task.session?.tabId;
  // Reopening work that is merged is for the head, after the user told it what is wrong.
  const canRetry = task.stuck !== null || task.stage === 'blocked' || task.stage === 'done';
  const canSkip = task.stage !== 'done' && task.stage !== 'blocked';
  if (isRunOver(run)) return null;
  if (retrying) {
    return (
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          setRetrying(false);
          void act({ type: 'userRetried', taskId: task.id, note: note.trim() }, 'try that again');
        }}
      >
        <Textarea
          autoFocus
          rows={2}
          aria-label={`What to do differently on ${task.id}`}
          placeholder="What should be different this time? You can leave this empty."
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <div className="flex gap-2">
          <Button type="submit" size="sm">
            <Redo /> {task.stage === 'done' ? 'Reopen task' : 'Try again'}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setRetrying(false)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {tabId ? (
        <Button type="button" size="sm" variant="soft" onClick={() => onOpenTerminal(tabId)}>
          <TerminalSquare /> Open terminal
        </Button>
      ) : null}
      {canRetry ? (
        <Button type="button" size="sm" variant="soft" onClick={() => setRetrying(true)}>
          <Redo /> {task.stage === 'done' ? 'Reopen' : 'Try again'}
        </Button>
      ) : null}
      {canSkip ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void act({ type: 'userSkipped', taskId: task.id }, 'set it aside')}
        >
          <Ban /> Set aside
        </Button>
      ) : null}
    </div>
  );
}

function LiveTask({
  run,
  task,
  entries,
  open,
  onToggle,
  act,
  onOpenTerminal,
}: {
  run: OrchestrationState;
  task: OrchestratorTask;
  entries: readonly ActivityEntry[];
  open: boolean;
  onToggle: () => void;
  act: Act;
  onOpenTerminal: (tabId: string) => void;
}): React.JSX.Element {
  const status = taskStatus(run, task);
  const { assignment, stuck } = task;
  return (
    <TaskShell
      id={task.id}
      title={task.title}
      open={open}
      onToggle={onToggle}
      line={
        assignment
          ? `${memberName(run, assignment.build)} builds, ${memberName(run, assignment.review)} reviews`
          : 'Nobody has it yet'
      }
      side={
        <>
          <StageTrack task={task} />
          <Chip tone={status.tone} dot={status.live} pulse={status.live}>
            {task.stage === 'done' ? <Check aria-hidden /> : null}
            {status.label}
          </Chip>
        </>
      }
    >
      {stuck ? (
        <p className="rounded-lg bg-warning/10 px-2.5 py-2 text-[12px] whitespace-pre-wrap break-words">
          {stuck.detail}
        </p>
      ) : null}
      {assignment?.why ? (
        <p className="text-[12px] text-muted-foreground">{assignment.why}</p>
      ) : null}
      <TaskStoryView
        story={taskStory(entries, task.id)}
        noTests={assignment ? !assignment.testFirst : false}
        onCorrect={
          isRunOver(run)
            ? undefined
            : (questionId, text) =>
                void act({ type: 'userAnswered', questionId, text }, 'change that answer')
        }
        correctHint={
          task.stage === 'done'
            ? `${task.id} is merged already. ${run.team.head.name} decides whether it has to be opened again.`
            : undefined
        }
      />
      {task.tokens > 0 || task.sessions > 0 ? (
        <p className="text-[11px] text-muted-foreground tabular-nums">
          {task.sessions} {task.sessions === 1 ? 'session' : 'sessions'}
          {task.tokens > 0 ? `, ${formatTokenCount(task.tokens)} tokens` : ''}
        </p>
      ) : null}
      <TaskActions run={run} task={task} act={act} onOpenTerminal={onOpenTerminal} />
    </TaskShell>
  );
}

function TaskShell({
  id,
  title,
  line,
  side,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  line: string;
  side: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <li data-task={id} className={cn('rounded-xl', open && 'bg-foreground/[0.035]')}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-left outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            'h-2.5 w-2.5 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-90',
          )}
        />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span className="shrink-0 font-mono text-[10.5px] font-semibold text-muted-foreground">
              {id}
            </span>
            <span className="truncate text-[13px] font-medium">{title}</span>
          </span>
          {line ? (
            <span className="block truncate text-[11px] text-muted-foreground">{line}</span>
          ) : null}
        </span>
        <span className="flex shrink-0 flex-wrap items-center justify-end gap-2.5">{side}</span>
      </button>
      {open ? <div className="space-y-3 px-3 pt-1 pb-3.5 sm:pl-8">{children}</div> : null}
    </li>
  );
}

const OLD_STAGES: Record<string, { label: string; tone: 'success' | 'neutral' }> = {
  done: { label: 'Done', tone: 'success' },
  blocked: { label: 'Set aside', tone: 'neutral' },
};

export function TaskList({
  info,
  entries,
  openTask,
  onOpenTask,
  act,
  onOpenTerminal,
}: {
  info: RunInfo;
  entries: readonly ActivityEntry[];
  openTask: string | null;
  onOpenTask: (taskId: string | null) => void;
  act: Act;
  onOpenTerminal: (tabId: string) => void;
}): React.JSX.Element {
  const run = info.view?.state ?? null;
  const live = useMemo(() => (run ? inOrder(run.tasks) : []), [run]);
  const toggle = (id: string) => () => onOpenTask(openTask === id ? null : id);
  if (info.tasks.length === 0) {
    return (
      <p className="px-2.5 py-6 text-center text-[12.5px] text-muted-foreground">
        {info.over ? 'This run ended before it had tasks.' : 'The head is working out the tasks.'}
      </p>
    );
  }
  return (
    <ul aria-label="Tasks" className="space-y-0.5">
      {run
        ? live.map((task) => (
            <LiveTask
              key={task.id}
              run={run}
              task={task}
              entries={entries}
              open={openTask === task.id}
              onToggle={toggle(task.id)}
              act={act}
              onOpenTerminal={onOpenTerminal}
            />
          ))
        : info.tasks.map((task) => {
            const stage = OLD_STAGES[task.stage] ?? { label: 'Not finished', tone: 'neutral' };
            return (
              <TaskShell
                key={task.id}
                id={task.id}
                title={task.title}
                line=""
                open={openTask === task.id}
                onToggle={toggle(task.id)}
                side={<Chip tone={stage.tone}>{stage.label}</Chip>}
              >
                <TaskStoryView story={taskStory(entries, task.id)} />
              </TaskShell>
            );
          })}
    </ul>
  );
}

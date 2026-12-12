import { ACTIVITY_KIND_LABELS, type ActivityKind, describePick } from '@runova/core';
import type { StoredActivity } from '@shared/orchestratorTypes';
import { useState } from 'react';
import { CliLogo } from '@/components/cliLogos';
import {
  ChevronRight,
  CircleQuestion,
  Flask,
  GitMerge,
  ListTodo,
  MessageSquare,
  Pencil,
  Play,
  Rocket,
  Route,
  Scale,
  TriangleAlert,
  UserRound,
  Wrench,
} from '@/components/icons';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { clock, day } from './runText';

/** The log, read like a conversation: who did what, with the reasons folded under each line. */

const ICONS: Record<ActivityKind, React.ComponentType<{ className?: string }>> = {
  run: Play,
  plan: ListTodo,
  decision: Route,
  assignment: UserRound,
  parallel: Route,
  work: Wrench,
  test: Flask,
  question: CircleQuestion,
  answer: MessageSquare,
  correction: Pencil,
  review: Scale,
  merge: GitMerge,
  landing: Rocket,
  message: MessageSquare,
  problem: TriangleAlert,
};

const GOOD = new Set(['passed', 'accept', 'done']);
const BAD = new Set(['failed', 'broken', 'changes', 'conflict']);

function tone(entry: StoredActivity): string {
  // New tests that fail are where the work starts, so that is not bad news.
  if (entry.kind === 'test' && entry.stage === 'tests') {
    return entry.result === 'failed' ? 'text-success' : 'text-warning';
  }
  if (entry.kind === 'problem') return 'text-warning';
  if (entry.result && GOOD.has(entry.result)) return 'text-success';
  if (entry.result && BAD.has(entry.result)) return 'text-warning';
  return 'text-muted-foreground';
}

function Entry({
  entry,
  onSelectTask,
  onOpenRun,
  project,
}: {
  entry: StoredActivity;
  onSelectTask?: (taskId: string) => void;
  onOpenRun?: (runId: string) => void;
  project?: string;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const Icon = ICONS[entry.kind];
  const { actor } = entry;
  const detail = entry.detail.trim();
  // A message repeats its first line as its summary.
  const folded = detail !== '' && detail !== entry.summary.trim();
  const pick = actor.cliId
    ? describePick({ cliId: actor.cliId, model: actor.model, effort: actor.effort })
    : null;
  const line = (
    <>
      <span className="font-medium text-foreground">{entry.summary}</span>
      {folded ? (
        <ChevronRight
          aria-hidden
          className={cn(
            'ml-1 inline h-2.5 w-2.5 text-muted-foreground transition-transform',
            open && 'rotate-90',
          )}
        />
      ) : null}
    </>
  );
  return (
    <li className="group relative flex gap-2.5 py-1.5 pl-0.5">
      <span
        className={cn(
          'mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06]',
          tone(entry),
        )}
      >
        <Icon aria-hidden className="h-2.5 w-2.5" />
      </span>
      <div className="min-w-0 flex-1 text-[12.5px] leading-snug">
        {folded ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="cursor-pointer rounded text-left outline-none break-words focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            {line}
          </button>
        ) : (
          <p className="break-words">{line}</p>
        )}
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[10.5px] text-muted-foreground">
          <time dateTime={new Date(entry.at).toISOString()} className="tabular-nums">
            {clock(entry.at)}
          </time>
          <span aria-hidden>·</span>
          <SimpleTooltip label={pick}>
            <span className="inline-flex items-center gap-1">
              {actor.cliId ? <CliLogo cliId={actor.cliId} className="h-2.5 w-2.5" /> : null}
              {actor.name}
            </span>
          </SimpleTooltip>
          <span aria-hidden>·</span>
          <span>{ACTIVITY_KIND_LABELS[entry.kind]}</span>
          {entry.taskId ? (
            onSelectTask ? (
              <button
                type="button"
                onClick={() => onSelectTask(entry.taskId as string)}
                className="cursor-pointer rounded font-mono font-semibold outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                {entry.taskId}
              </button>
            ) : (
              <span className="font-mono font-semibold">{entry.taskId}</span>
            )
          ) : null}
          {project ? <span className="truncate">{project}</span> : null}
          {onOpenRun ? (
            <button
              type="button"
              onClick={() => onOpenRun(entry.runId)}
              className="cursor-pointer rounded font-medium text-foreground/80 opacity-0 outline-none group-focus-within:opacity-100 group-hover:opacity-100 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              Show run
            </button>
          ) : null}
        </p>
        {open && folded ? (
          <pre
            className={cn(
              'mt-1.5 max-h-72 overflow-auto rounded-lg bg-foreground/[0.04] px-2.5 py-2 text-[11.5px] break-words whitespace-pre-wrap text-foreground/85',
              entry.kind === 'test' ? 'font-mono text-[10.5px]' : 'font-sans',
            )}
          >
            {detail}
          </pre>
        ) : null}
      </div>
    </li>
  );
}

export function ActivityTimeline({
  entries,
  label = 'Activity',
  onSelectTask,
  onOpenRun,
  projectName,
}: {
  /** In the order they are shown. */
  entries: readonly StoredActivity[];
  label?: string;
  onSelectTask?: (taskId: string) => void;
  onOpenRun?: (runId: string) => void;
  /** Set where entries of several projects are listed together. */
  projectName?: (projectId: string) => string | undefined;
}): React.JSX.Element {
  let heading = '';
  return (
    <ol aria-label={label} className="min-w-0">
      {entries.map((entry) => {
        const date = day(entry.at);
        const first = date !== heading;
        heading = date;
        return [
          first ? (
            <li
              key={`day-${entry.id}`}
              className="pt-2 pb-1 text-[10.5px] font-semibold text-muted-foreground first:pt-0"
            >
              {date}
            </li>
          ) : null,
          <Entry
            key={entry.id}
            entry={entry}
            onSelectTask={onSelectTask}
            onOpenRun={onOpenRun}
            project={projectName?.(entry.projectId)}
          />,
        ];
      })}
    </ol>
  );
}

/** The kinds behind each filter of the log. */
export const ACTIVITY_FILTERS = {
  all: { label: 'All', kinds: [] },
  decisions: {
    label: 'Decisions',
    kinds: ['plan', 'decision', 'assignment', 'parallel'],
  },
  questions: { label: 'Questions', kinds: ['question', 'answer', 'correction', 'message'] },
  work: { label: 'Work', kinds: ['work', 'merge', 'landing'] },
  tests: { label: 'Tests', kinds: ['test'] },
  reviews: { label: 'Reviews', kinds: ['review'] },
  problems: { label: 'Problems', kinds: ['problem'] },
} as const satisfies Record<string, { label: string; kinds: readonly ActivityKind[] }>;

export type ActivityFilter = keyof typeof ACTIVITY_FILTERS;

export function filterKinds(filter: ActivityFilter): ActivityKind[] {
  return [...ACTIVITY_FILTERS[filter].kinds];
}

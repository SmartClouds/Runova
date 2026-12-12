import { Bell, DiagramProject, Play } from '@/components/icons';
import { Chip, EmptyState, GLASS_CARD, LoadFailure, SECTION_HEADING } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { clock, day, duration, plural, type RunInfo, teamSize, tokensText } from './runText';
import { Score, useNow } from './Score';
import { useRunLog } from './useOrchestrator';

/** Every run: the live ones with their score, and the ones before them as a list. */

function LiveRunCard({
  info,
  projectName,
  onOpen,
}: {
  info: RunInfo;
  projectName: string | undefined;
  onOpen: () => void;
}): React.JSX.Element {
  const log = useRunLog(info.id);
  const now = useNow(true, 30_000);
  const waiting = info.view?.inbox.length ?? 0;
  return (
    <article aria-label={info.title} className={cn(GLASS_CARD, 'relative')}>
      <button
        type="button"
        onClick={onOpen}
        className="block w-full cursor-pointer rounded-[inherit] p-4 text-left outline-none transition-colors hover:bg-foreground/[0.03] focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="min-w-0 truncate text-[15px] font-semibold tracking-tight">
            {info.title}
          </span>
          <Chip tone={info.status.tone} dot pulse={info.status.live}>
            {info.status.label}
          </Chip>
          {waiting > 0 ? (
            <Chip tone="warning">
              <Bell aria-hidden /> {plural(waiting, 'thing waits', 'things wait')} for you
            </Chip>
          ) : null}
        </span>
        <span className="mt-0.5 block text-[12px] text-muted-foreground tabular-nums">
          {[
            projectName,
            teamSize(info.team),
            info.tasks.length > 0 ? `${info.done} of ${info.tasks.length} tasks done` : null,
            duration(now - info.createdAt),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <span className="mt-3 block">
          <Score
            compact
            entries={log.data ?? []}
            team={info.team}
            start={info.createdAt}
            end={null}
          />
        </span>
      </button>
    </article>
  );
}

function PastRun({
  info,
  projectName,
  onOpen,
}: {
  info: RunInfo;
  projectName: string | undefined;
  onOpen: () => void;
}): React.JSX.Element {
  const kept = info.view?.kept.length ?? 0;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full cursor-pointer items-center gap-4 rounded-lg px-3 py-2.5 text-left outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{info.title}</span>
          <span className="block truncate text-[11.5px] text-muted-foreground">
            {[projectName, info.team.name].filter(Boolean).join(' · ')}
          </span>
        </span>
        <span className="hidden shrink-0 text-right text-[11.5px] text-muted-foreground tabular-nums sm:block">
          <span className="block">
            {day(info.createdAt)}, {clock(info.createdAt)}
          </span>
          <span className="block">
            {[
              info.endedAt ? duration(info.endedAt - info.createdAt) : null,
              tokensText(info.tokens),
            ]
              .filter(Boolean)
              .join(', ')}
          </span>
        </span>
        <span className="flex w-36 shrink-0 flex-col items-end gap-1">
          <Chip tone={info.status.tone}>{info.status.label}</Chip>
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {kept > 0
              ? 'Holds unfinished work'
              : info.tasks.length > 0
                ? `${info.done} of ${info.tasks.length} tasks`
                : 'No tasks'}
          </span>
        </span>
      </button>
    </li>
  );
}

export function RunsView({
  runs,
  pending,
  failed,
  retry,
  projectName,
  onOpen,
  onStart,
  onTeams,
}: {
  runs: readonly RunInfo[];
  pending: boolean;
  failed: boolean;
  retry: () => void;
  projectName: (projectId: string) => string | undefined;
  onOpen: (runId: string) => void;
  onStart: () => void;
  onTeams: () => void;
}): React.JSX.Element {
  if (failed) return <LoadFailure message="The runs could not be read." retry={retry} />;
  if (pending) {
    return (
      <div aria-busy="true" aria-label="Loading runs" className="space-y-3">
        <Skeleton className="h-28" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </div>
    );
  }
  if (runs.length === 0) {
    return (
      <EmptyState
        card
        size="lg"
        icon={DiagramProject}
        title="Put a team on it"
        description="Pick one agent to lead, and give it others to write tests, build and review. You see every decision, question and answer, and the work lands on your branch only when you say so."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" onClick={onStart}>
              <Play /> Start a team
            </Button>
            <Button type="button" variant="soft" onClick={onTeams}>
              See the teams
            </Button>
          </div>
        }
      />
    );
  }
  const live = runs.filter((run) => !run.over);
  const past = runs.filter((run) => run.over);
  return (
    <div className="space-y-5">
      {live.length > 0 ? (
        <section aria-label="Running now" className="space-y-3">
          {live.map((info) => (
            <LiveRunCard
              key={info.id}
              info={info}
              projectName={projectName(info.projectId)}
              onOpen={() => onOpen(info.id)}
            />
          ))}
        </section>
      ) : null}
      {past.length > 0 ? (
        <section aria-labelledby="past-runs" className="space-y-2">
          <h2 id="past-runs" className={SECTION_HEADING}>
            Earlier runs
          </h2>
          <ul className={cn(GLASS_CARD, 'p-1.5')}>
            {past.map((info) => (
              <PastRun
                key={info.id}
                info={info}
                projectName={projectName(info.projectId)}
                onOpen={() => onOpen(info.id)}
              />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

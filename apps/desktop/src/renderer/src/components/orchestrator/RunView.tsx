import { ACTIVITY_FILTERS, type ActivityFilter } from '@runova/core';
import type { StoredActivity } from '@shared/orchestratorTypes';
import { useCallback, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Download,
  EllipsisVertical,
  Pause,
  Play,
  Sliders,
  StopCircle,
  Trash2,
} from '@/components/icons';
import { Chip, GLASS_CARD, LoadFailure, Notice, PillTabs, SearchPill } from '@/components/pageKit';
import { useGoToTab } from '@/components/relay/RelayLiveStrip';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { ActivityTimeline } from './ActivityTimeline';
import { HeadPanel } from './HeadPanel';
import { type Act, RunInbox } from './RunInbox';
import { RunOptionsFields } from './RunOptionsFields';
import { clock, day, duration, plural, type RunInfo, seatStatus, tokensText } from './runText';
import { Score, useNow } from './Score';
import { TaskList } from './TaskList';
import { useRunActions, useRunFeed, useRunLog } from './useOrchestrator';

/** One run, live or long over: what waits on the user, the score, the tasks and the whole log. */

const NO_ENTRIES: StoredActivity[] = [];
/** How much of a long log is drawn at first. */
const SHOWN = 150;

function Log({
  entries,
  onSelectTask,
}: {
  entries: readonly StoredActivity[];
  onSelectTask: (taskId: string) => void;
}): React.JSX.Element {
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [text, setText] = useState('');
  const [limit, setLimit] = useState(SHOWN);
  const found = useMemo(() => {
    const kinds: readonly string[] = ACTIVITY_FILTERS[filter].kinds;
    const wanted = text.trim().toLowerCase();
    return entries
      .filter((entry) => kinds.length === 0 || kinds.includes(entry.kind))
      .filter(
        (entry) =>
          !wanted ||
          [entry.summary, entry.detail, entry.actor.name, entry.taskId ?? '']
            .join('\n')
            .toLowerCase()
            .includes(wanted),
      )
      .reverse();
  }, [entries, filter, text]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      <SearchPill
        label="Search this run"
        placeholder="Search this run"
        value={text}
        onValueChange={setText}
      />
      <PillTabs
        id="run-log"
        label="What to show"
        kind="toggle"
        size="xs"
        items={Object.entries(ACTIVITY_FILTERS).map(([value, { label }]) => ({
          value: value as ActivityFilter,
          label,
        }))}
        value={filter}
        onChange={setFilter}
      />
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {found.length === 0 ? (
          <p className="py-8 text-center text-[12.5px] text-muted-foreground">
            {entries.length === 0 ? 'Nothing has happened yet.' : 'Nothing matches that.'}
          </p>
        ) : (
          <ActivityTimeline
            label="Log of this run"
            entries={found.slice(0, limit)}
            onSelectTask={onSelectTask}
          />
        )}
        {found.length > limit ? (
          <Button
            type="button"
            size="sm"
            variant="soft"
            className="mt-2"
            onClick={() => setLimit(limit + SHOWN)}
          >
            Show older
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function RunView({
  info,
  projectName,
  onBack,
}: {
  info: RunInfo;
  projectName: string | undefined;
  onBack: () => void;
}): React.JSX.Element {
  const run = info.view?.state ?? null;
  const live = Boolean(run) && !info.over;
  const log = useRunLog(info.id);
  const feed = useRunFeed(info.id, live);
  const actions = useRunActions();
  const goToTab = useGoToTab();
  const now = useNow(live, 30_000);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [side, setSide] = useState<'head' | 'log'>(live ? 'head' : 'log');
  const entries = log.data ?? NO_ENTRIES;

  const { act: send } = actions;
  const act: Act = useCallback((action, what) => send(info.id, action, what), [send, info.id]);
  const onOpenTerminal = (tabId: string): void => goToTab(info.projectId, tabId);
  const paused = run?.paused ?? null;
  // What waits for the user has its own button, with more to choose from.
  const asksToResume = info.view?.inbox.some((item) => item.kind === 'paused') ?? false;
  const facts = [
    projectName,
    info.team.name,
    `${day(info.createdAt)}, ${clock(info.createdAt)}`,
    duration((info.endedAt ?? now) - info.createdAt),
    tokensText(info.tokens),
  ].filter(Boolean);

  return (
    <div className="space-y-3">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Back to all runs"
          onClick={onBack}
        >
          <ArrowLeft />
        </Button>
        <div className="min-w-[min(100%,14rem)] flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-lg font-semibold tracking-tight">{info.title}</h2>
            <Chip tone={info.status.tone} dot pulse={info.status.live}>
              {info.status.label}
            </Chip>
          </div>
          <p className="truncate text-[12px] text-muted-foreground tabular-nums">
            {facts.join(' · ')}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {run && live ? (
            <>
              {asksToResume ? null : paused ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void act({ type: 'resume' }, 'resume the team')}
                >
                  <Play /> Resume
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="soft"
                  onClick={() => void act({ type: 'pause' }, 'pause the team')}
                >
                  <Pause /> Pause
                </Button>
              )}
              <Popover>
                <PopoverTrigger asChild>
                  <Button type="button" size="sm" variant="soft">
                    <Sliders /> Options
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-[23rem]">
                  <RunOptionsFields
                    options={run.options}
                    live
                    onChange={(patch) =>
                      void act({ type: 'optionsChanged', patch }, 'change the options')
                    }
                  />
                </PopoverContent>
              </Popover>
              <Button
                type="button"
                size="sm"
                variant="danger"
                onClick={() => void actions.stop(info.id)}
              >
                <StopCircle /> Stop
              </Button>
            </>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon" aria-label="More for this run">
                <EllipsisVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void actions.exportRun(info.id, 'markdown')}>
                <Download /> Export history as Markdown
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void actions.exportRun(info.id, 'json')}>
                <Download /> Export history as JSON
              </DropdownMenuItem>
              {info.over ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onSelect={() => void actions.remove(info.id).then((gone) => gone && onBack())}
                  >
                    <Trash2 /> Delete run
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {info.goal ? (
        <p className="line-clamp-3 text-[13px] whitespace-pre-wrap text-foreground/85">
          {info.goal}
        </p>
      ) : null}

      {info.view ? <RunInbox view={info.view} act={act} onOpenTerminal={onOpenTerminal} /> : null}

      {info.view && info.over && info.view.kept.length > 0 ? (
        <Notice
          tone="warning"
          action={
            <Button
              type="button"
              size="sm"
              variant="danger"
              onClick={() => void actions.discard(info.id, info.view?.kept ?? [])}
            >
              Throw away
            </Button>
          }
        >
          Unfinished work is still in {plural(info.view.kept.length, 'folder')} of the team
          {info.view.kept.some((name) => name !== 'run')
            ? ` (${info.view.kept.filter((name) => name !== 'run').join(', ')})`
            : ''}
          . It is on your disk and nowhere else.
        </Notice>
      ) : null}

      {log.isError ? (
        <LoadFailure
          message="The log of this run could not be read."
          retry={() => void log.refetch()}
        />
      ) : (
        <div className={cn(GLASS_CARD, 'p-4')}>
          {log.isPending ? (
            <div aria-busy="true" className="space-y-3">
              {info.team.members.map((member) => (
                <Skeleton key={member.id} className="h-8" />
              ))}
              <Skeleton className="h-8" />
            </div>
          ) : (
            <Score
              entries={entries}
              team={info.team}
              start={info.createdAt}
              end={live ? null : (info.endedAt ?? entries.at(-1)?.at ?? info.createdAt)}
              statusOf={run && live ? (seatId) => seatStatus(run, seatId) : undefined}
              onOpenTerminal={live ? onOpenTerminal : undefined}
              selectedTask={openTask}
              onSelectTask={(id) => setOpenTask(openTask === id ? null : id)}
            />
          )}
        </div>
      )}

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(19rem,1fr)]">
        <section className={cn(GLASS_CARD, 'self-start p-3')}>
          <div className="flex items-baseline justify-between px-2.5 pb-2">
            <h3 className="text-[13px] font-semibold">Tasks</h3>
            <p className="text-[11.5px] text-muted-foreground tabular-nums">
              {info.done} of {info.tasks.length} done
            </p>
          </div>
          <TaskList
            info={info}
            entries={entries}
            openTask={openTask}
            onOpenTask={setOpenTask}
            act={act}
            onOpenTerminal={onOpenTerminal}
          />
        </section>
        <section
          className={cn(GLASS_CARD, 'flex max-h-[40rem] min-h-[22rem] flex-col gap-3 p-3.5')}
        >
          {run ? (
            <PillTabs
              id="run-side"
              label="Beside the tasks"
              items={[
                { value: 'head', label: info.team.head.name },
                { value: 'log', label: 'Log' },
              ]}
              value={side}
              onChange={setSide}
              className="self-start"
            />
          ) : (
            <h3 className="text-[13px] font-semibold">Log</h3>
          )}
          {run && side === 'head' ? (
            <HeadPanel run={run} feed={feed.data ?? []} act={act} />
          ) : (
            <Log entries={entries} onSelectTask={setOpenTask} />
          )}
        </section>
      </div>
    </div>
  );
}

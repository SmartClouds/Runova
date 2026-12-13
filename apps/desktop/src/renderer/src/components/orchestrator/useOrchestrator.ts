import type { ActivityEntry } from '@runova/core';
import type {
  ActivityPage,
  OrchestratorAction,
  OrchestratorExportFormat,
  OrchestratorFeedEvent,
  OrchestratorRunView,
  OrchestratorStartInput,
  StoredActivity,
} from '@shared/orchestratorTypes';
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import { queryKeys } from '@/lib/queryKeys';
import { confirmDialog } from '@/stores/confirmStore';
import { mergeRuns } from './runText';

/** How much of a run's log the page reads. A longer one is cut at its start. */
const LOG_PAGES = 20;
const LOG_PAGE = 500;
const FEED_LINES = 200;

const bridge = () => window.runova.orchestrator;

function putRun(queryClient: QueryClient, view: OrchestratorRunView): void {
  queryClient.setQueryData<OrchestratorRunView[]>(queryKeys.orchestratorRuns, (runs) => {
    if (!runs) return runs;
    const at = runs.findIndex((run) => run.state.id === view.state.id);
    return at === -1 ? [view, ...runs] : runs.map((run, index) => (index === at ? view : run));
  });
}

/** Every run that is loaded, across projects, kept current. Main sends the whole run each time. */
export function useLiveRuns() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const offRun = bridge().onRun((view) => putRun(queryClient, view));
    const offRemoved = bridge().onRunRemoved(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.orchestrator });
    });
    return () => {
      offRun();
      offRemoved();
    };
  }, [queryClient]);
  return useQuery({
    queryKey: queryKeys.orchestratorRuns,
    queryFn: () => bridge().runs(),
    meta: { silentLoading: true },
  });
}

/** The live runs and everything the history holds. */
export function useAllRuns() {
  const live = useLiveRuns();
  const history = useQuery({
    queryKey: queryKeys.orchestratorHistory,
    queryFn: () => bridge().history(),
  });
  const runs = useMemo(
    () => mergeRuns(live.data ?? [], history.data ?? []),
    [live.data, history.data],
  );
  return {
    runs,
    pending: live.isPending || history.isPending,
    failed: live.isError || history.isError,
    retry: () => {
      void live.refetch();
      void history.refetch();
    },
  };
}

async function readLog(runId: string): Promise<StoredActivity[]> {
  const entries: StoredActivity[] = [];
  let before: number | null = null;
  for (let page = 0; page < LOG_PAGES; page += 1) {
    const answer: ActivityPage = await bridge().activity({ runId, before, limit: LOG_PAGE });
    entries.push(...answer.entries);
    if (answer.next === null) break;
    before = answer.next;
  }
  return entries.reverse();
}

/** Everything a run did, oldest first, with what happens meanwhile added at the end. */
export function useRunLog(runId: string) {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      bridge().onActivity((entry: ActivityEntry) => {
        if (entry.runId !== runId) return;
        queryClient.setQueryData<StoredActivity[]>(queryKeys.orchestratorLog(runId), (log) => {
          if (!log || log.some((item) => item.id === entry.id)) return log;
          return [...log, { ...entry, seq: (log.at(-1)?.seq ?? 0) + 1 }];
        });
      }),
    [runId, queryClient],
  );
  return useQuery({
    queryKey: queryKeys.orchestratorLog(runId),
    queryFn: () => readLog(runId),
  });
}

/** What teams did on one task, over every run it was part of, kept current while one is at it. */
export function useTaskHistory(projectId: string, taskId: string) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.orchestratorTask(projectId, taskId);
  useEffect(
    () =>
      bridge().onActivity((entry: ActivityEntry) => {
        if (entry.projectId !== projectId || entry.taskId !== taskId) return;
        void queryClient.invalidateQueries({
          queryKey: queryKeys.orchestratorTask(projectId, taskId),
        });
      }),
    [projectId, taskId, queryClient],
  );
  return useQuery({ queryKey, queryFn: () => bridge().taskHistory(projectId, taskId) });
}

/** The last lines of what the head, the reviewers and the test runs say while they are at it. */
export function useRunFeed(runId: string, live: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!live) return;
    return bridge().onFeed((event) => {
      if (event.runId !== runId) return;
      queryClient.setQueryData<OrchestratorFeedEvent[]>(queryKeys.orchestratorFeed(runId), (feed) =>
        [...(feed ?? []), event].slice(-FEED_LINES),
      );
    });
  }, [runId, live, queryClient]);
  return useQuery({
    queryKey: queryKeys.orchestratorFeed(runId),
    queryFn: () => bridge().feed(runId),
    enabled: live,
  });
}

export function useTeams() {
  return useQuery({ queryKey: queryKeys.orchestratorTeams, queryFn: () => bridge().teams() });
}

export function useProjects() {
  return useQuery({
    queryKey: queryKeys.projects,
    queryFn: () => window.runova.projects.list(),
  });
}

export function failed(action: string) {
  return (error: unknown): void => {
    toast.error(`Could not ${action}`, {
      description: error instanceof Error ? error.message : String(error),
    });
  };
}

/** Starting and steering a run, with the questions and messages around each. */
export function useRunActions() {
  const queryClient = useQueryClient();

  /** Answers with the run's id, or null when it did not start. */
  const start = useCallback(
    async (input: OrchestratorStartInput): Promise<string | null> => {
      try {
        const result = await bridge().start(input);
        if (!result.ok) {
          toast.error('The team did not start', { description: result.error });
          return null;
        }
        putRun(queryClient, result.run);
        void queryClient.invalidateQueries({ queryKey: queryKeys.orchestratorHistory });
        return result.run.state.id;
      } catch (error) {
        failed('start the team')(error);
        return null;
      }
    },
    [queryClient],
  );

  const act = useCallback(
    (runId: string, action: OrchestratorAction, what: string): Promise<void> =>
      bridge().act(runId, action).catch(failed(what)),
    [],
  );

  const stop = useCallback(
    async (runId: string): Promise<void> => {
      const ok = await confirmDialog({
        title: 'Stop this team?',
        description:
          'Every agent stops where it is, for good. Unfinished work stays in its own folder until you throw it away.',
        confirmLabel: 'Stop team',
        variant: 'destructive',
      });
      if (ok) await act(runId, { type: 'stop' }, 'stop the team');
    },
    [act],
  );

  const discard = useCallback(async (runId: string, kept: readonly string[]): Promise<void> => {
    const ok = await confirmDialog({
      title: 'Throw away the unfinished work?',
      description:
        'These folders hold changes that are not on your branch. They can not be restored.',
      items: kept.map((name) => ({ name: name === 'run' ? 'The merged work of the team' : name })),
      confirmLabel: 'Throw away',
      variant: 'destructive',
    });
    if (ok) await bridge().discard(runId).catch(failed('throw the work away'));
  }, []);

  const remove = useCallback(
    async (runId: string): Promise<boolean> => {
      const ok = await confirmDialog({
        title: 'Delete this run from the history?',
        description:
          'Who decided, built, answered and reviewed is gone after this. Your code and your tasks stay as they are.',
        confirmLabel: 'Delete run',
        variant: 'destructive',
      });
      if (!ok) return false;
      try {
        await bridge().removeRun(runId);
        await queryClient.invalidateQueries({ queryKey: queryKeys.orchestrator });
        return true;
      } catch (error) {
        failed('delete the run')(error);
        return false;
      }
    },
    [queryClient],
  );

  const exportRun = useCallback(
    async (runId: string, format: OrchestratorExportFormat): Promise<void> => {
      try {
        const path = await bridge().exportRun(runId, format);
        if (path) toast.success('History exported', { description: path });
      } catch (error) {
        failed('export the history')(error);
      }
    },
    [],
  );

  return { start, act, stop, discard, remove, exportRun };
}

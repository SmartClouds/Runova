import type {
  HealthCloudEnableInput,
  HealthCloudMissing,
  HealthCloudPlan,
  HealthCloudSettingsPatch,
  HealthCreateResult,
  HealthSecretReveal,
  HealthTargetDetail,
  HealthTargetInput,
  HealthTargetSummary,
} from '@shared/healthTypes';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ipcErrorMessage } from '@/components/projects/environments/ipcError';
import { useLastGoodData } from '@/hooks/useLastGoodData';
import { queryKeys } from '@/lib/queryKeys';

/**
 * The Health page's reads and writes (E22). The main process pushes `onChanged` after every
 * probe and edit, so the lists and the open panel refresh on that instead of polling.
 *
 * A new key or password never goes near the query or mutation cache: `create` and `rotateSecret`
 * are plain calls, and their result is handed straight to the one-time reveal, which keeps it
 * in its own state and drops it on close.
 */

/** Health reads report progress on their own cards, so they never raise the page overlay. */
const QUIET = { silentLoading: true } as const;

/** Refreshes the health reads whenever the main process reports a change. */
export function useHealthChanges(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    return window.runova.health.onChanged((event) => {
      // `cancelRefetch: false` lets a second listener (the menu badge) join the same fetch.
      void queryClient.invalidateQueries(
        { queryKey: queryKeys.healthList() },
        { cancelRefetch: false },
      );
      for (const id of event?.targetIds ?? []) {
        void queryClient.invalidateQueries(
          { queryKey: queryKeys.healthTarget(id) },
          { cancelRefetch: false },
        );
      }
    });
  }, [queryClient]);
}

export function useHealthTargets(projectId?: string) {
  useHealthChanges();
  const query = useQuery({
    queryKey: queryKeys.healthList(projectId),
    queryFn: async (): Promise<HealthTargetSummary[]> =>
      (await window.runova.health.list(projectId ? { projectId } : undefined)) ?? [],
    meta: QUIET,
  });
  const lastGood = useLastGoodData({
    storageKey: `health-list:${projectId ?? 'all'}`,
    query,
    failureOf: () => null,
    title: 'Could not refresh health checks',
  });
  return {
    targets: lastGood.data,
    isLoading: query.isLoading && lastGood.data === undefined,
    isFetching: query.isFetching,
    error: lastGood.data === undefined && query.error ? query.error : null,
    failure: lastGood.failure,
    refresh: lastGood.refresh,
  };
}

export function useHealthTarget(targetId: string | null) {
  return useQuery({
    queryKey: queryKeys.healthTarget(targetId ?? ''),
    queryFn: async (): Promise<HealthTargetDetail | null> =>
      (await window.runova.health.get(targetId ?? '')) ?? null,
    enabled: targetId !== null,
    meta: QUIET,
  });
}

/**
 * Where a monitor may run (E56): the account type of its project's scope and what stands in the
 * way of Runova Cloud. A draft is asked about by its project and address.
 */
export function useHealthCloudPlan(
  which:
    | string
    | { projectId: string; url?: string; allowInsecure?: boolean; runMode?: 'local' | 'cloud' }
    | null,
) {
  const key = which === null ? '' : typeof which === 'string' ? which : JSON.stringify(which);
  return useQuery({
    queryKey: queryKeys.healthCloudPlan(key),
    queryFn: async (): Promise<HealthCloudPlan> => window.runova.health.cloudPlan(which ?? ''),
    enabled: which !== null && key !== '',
    retry: false,
    meta: QUIET,
  });
}

/**
 * Monitors Runova Cloud checks that have no entry here. Each read asks the server, and the first
 * sync after a start may still bring the entries, so it is asked again every minute.
 */
export function useHealthCloudMissing(projectId?: string): HealthCloudMissing[] {
  const query = useQuery({
    queryKey: queryKeys.healthCloudMissing(projectId),
    queryFn: async (): Promise<HealthCloudMissing[]> =>
      (await window.runova.health.cloudMissing(projectId ? { projectId } : undefined)) ?? [],
    refetchInterval: 60_000,
    retry: false,
    meta: QUIET,
  });
  return query.data ?? [];
}

/** A clock for "checked 2 min ago" labels, so they move without a refetch. */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function failed(title: string) {
  return (error: unknown): void => {
    toast.error(title, { description: ipcErrorMessage(error, 'Something went wrong.') });
  };
}

export function useHealthActions() {
  const queryClient = useQueryClient();

  const refreshAll = useCallback(
    () => queryClient.invalidateQueries({ queryKey: queryKeys.health }),
    [queryClient],
  );

  /** Not a mutation: the result carries the plaintext secret, which must not be cached. */
  const create = useCallback(
    async (input: HealthTargetInput): Promise<HealthCreateResult> => {
      const result = await window.runova.health.create(input);
      void refreshAll();
      return result;
    },
    [refreshAll],
  );

  /** Not a mutation, for the same reason as `create`. */
  const rotateSecret = useCallback(
    async (targetId: string): Promise<HealthSecretReveal> => {
      const result = await window.runova.health.rotateSecret(targetId);
      void refreshAll();
      return result;
    },
    [refreshAll],
  );

  const update = useMutation({
    mutationFn: ({ targetId, patch }: { targetId: string; patch: Partial<HealthTargetInput> }) =>
      window.runova.health.update(targetId, patch),
    meta: QUIET,
    onSuccess: () => {
      toast.success('Target saved');
      void refreshAll();
    },
    onError: failed('Could not save the target'),
  });

  const remove = useMutation({
    mutationFn: (targetId: string) => window.runova.health.remove(targetId),
    meta: QUIET,
    onSuccess: (_result, targetId) => {
      toast.success('Target removed');
      queryClient.removeQueries({ queryKey: queryKeys.healthTarget(targetId) });
      void refreshAll();
    },
    onError: failed('Could not remove the target'),
  });

  const setPaused = useMutation({
    mutationFn: ({ targetId, paused }: { targetId: string; paused: boolean }) =>
      window.runova.health.setPaused(targetId, paused),
    meta: QUIET,
    onSuccess: (_result, { paused }) => {
      toast.success(paused ? 'Checks paused' : 'Checks resumed');
      void refreshAll();
    },
    onError: failed('Could not change the schedule'),
  });

  const checkNow = useMutation({
    mutationFn: (targetId: string) => window.runova.health.checkNow(targetId),
    meta: QUIET,
    onSuccess: (result, targetId) => {
      if (result) queryClient.setQueryData(queryKeys.healthTarget(targetId), result);
      void queryClient.invalidateQueries({ queryKey: queryKeys.healthList() });
    },
    onError: failed('Could not run the check'),
  });

  const diagnose = useMutation({
    mutationFn: (targetId: string) => window.runova.health.diagnoseNow(targetId),
    meta: QUIET,
    onSuccess: (_result, targetId) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.healthTarget(targetId) });
    },
    onError: failed('Could not start the diagnosis'),
  });

  const cancelDiagnose = useMutation({
    mutationFn: (targetId: string) => window.runova.health.cancelDiagnose(targetId),
    meta: QUIET,
    onSuccess: (_result, targetId) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.healthTarget(targetId) });
    },
    onError: failed('Could not stop the diagnosis'),
  });

  /** Plain calls: the dialog shows their errors where the person is looking. */
  const cloudEnable = useCallback(
    async (targetId: string, input: HealthCloudEnableInput): Promise<HealthTargetSummary> => {
      const result = await window.runova.health.cloudEnable(targetId, input);
      void refreshAll();
      return result;
    },
    [refreshAll],
  );

  const cloudDisable = useCallback(
    async (targetId: string): Promise<HealthTargetSummary> => {
      const result = await window.runova.health.cloudDisable(targetId);
      void refreshAll();
      return result;
    },
    [refreshAll],
  );

  const cloudSettings = useMutation({
    mutationFn: ({ targetId, patch }: { targetId: string; patch: HealthCloudSettingsPatch }) =>
      window.runova.health.cloudSettings(targetId, patch),
    meta: QUIET,
    onSuccess: () => {
      void refreshAll();
    },
    onError: failed('Could not change the online settings'),
  });

  const cloudRestore = useMutation({
    mutationFn: (monitorIds: number[]) => window.runova.health.cloudRestore(monitorIds),
    meta: QUIET,
    onSuccess: (count) => {
      if (count > 0) {
        toast.success(count === 1 ? '1 monitor is back' : `${count} monitors are back`, {
          description: 'Runova Cloud never stopped checking, so nothing changes on your servers.',
        });
      }
      return refreshAll();
    },
    onError: failed('Could not bring the monitors back'),
  });

  return {
    create,
    cloudRestore,
    cloudEnable,
    cloudDisable,
    cloudSettings,
    rotateSecret,
    update,
    remove,
    setPaused,
    checkNow,
    diagnose,
    cancelDiagnose,
  };
}

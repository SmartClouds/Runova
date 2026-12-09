import { coreErrorMessage } from '@shared/coreErrors';
import type { ProcessNodeInfo } from '@shared/deployProcessWatchTypes';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { queryKeys } from '@/lib/queryKeys';
import { confirmDialog } from '@/stores/confirmStore';
import { PROCESS_TEXT } from './text';

/**
 * Kill behind a confirmation (T038), shared by the container's Processes tab and the evidence
 * view. The process goes by its pid and start time, so a pid the kernel gave to a new process is
 * never hit. A refusal from the core (it already ended, it is the main process) is a toast.
 */
export function useKillProcess(serverId: string) {
  const queryClient = useQueryClient();
  const [busyPid, setBusyPid] = useState<number | null>(null);

  async function kill(
    node: ProcessNodeInfo,
    where: { containerId?: string; containerName?: string; evidenceId?: number },
  ): Promise<void> {
    const yes = await confirmDialog({
      title: PROCESS_TEXT.killTitle(node),
      description: PROCESS_TEXT.killBody(where.containerName),
      confirmLabel: PROCESS_TEXT.killConfirm,
      variant: 'destructive',
    });
    if (!yes) return;
    setBusyPid(node.pid);
    try {
      const result = await window.runova.deployProcessWatch.kill({
        serverId,
        ...(where.containerId ? { container: where.containerId } : {}),
        pid: node.pid,
        startTicks: node.startTicks,
        ...(where.evidenceId ? { evidenceId: where.evidenceId } : {}),
      });
      if (result.problems.length > 0) toast.error(result.problems.join(' '));
      else if (result.done) toast.success(result.done);
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setBusyPid(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.deployProcessWatchAll(serverId) });
    }
  }

  return { kill, busyPid };
}

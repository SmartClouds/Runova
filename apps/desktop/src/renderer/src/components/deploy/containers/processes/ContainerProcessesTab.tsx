import { coreErrorMessage } from '@shared/coreErrors';
import type { ContainerSummary } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { useQuery } from '@tanstack/react-query';
import { Lock, RefreshCw, TriangleAlert } from '@/components/icons';
import { EmptyState } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { SetupFailure } from '../../SetupFailure';
import { ago, dateTime } from '../../security/format';
import { ProcessTree } from './ProcessTree';
import { PROCESS_TEXT } from './text';
import { useKillProcess } from './useKillProcess';

/**
 * A container's Processes tab (T038): its process tree right now, read from the server's /proc
 * by the core, with the reasons the process watch would flag a process and Kill for everything but
 * the main process. Admins only, since command lines can hold secrets.
 */
export function ContainerProcessesTab({
  serverId,
  container,
  canRead,
  active,
}: {
  serverId: string;
  container: Pick<ContainerSummary, 'id' | 'name' | 'state'>;
  canRead: boolean;
  /** Only the shown tab reads, and reads again every few seconds. */
  active: boolean;
}): React.JSX.Element {
  const killer = useKillProcess(serverId);
  const tree = useQuery({
    queryKey: queryKeys.deployContainerProcesses(serverId, container.id),
    queryFn: () => window.runova.deployProcessWatch.tree({ serverId, container: container.id }),
    enabled: canRead && active && container.state === 'running',
    retry: false,
    refetchInterval: 10_000,
  });

  if (!canRead) {
    return <EmptyState icon={Lock} size="sm" title={PROCESS_TEXT.adminsOnly} />;
  }
  if (container.state !== 'running') {
    return <EmptyState icon={Lock} size="sm" title="The container is not running." />;
  }
  if (tree.isPending) {
    return (
      <div aria-busy="true" className="space-y-2">
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="space-y-1.5" style={{ paddingLeft: row * 16 }}>
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-72 max-w-full" />
          </div>
        ))}
      </div>
    );
  }
  if (tree.isError) {
    return (
      <div className="space-y-3">
        <SetupFailure message={coreErrorMessage(tree.error)} />
        <Button size="sm" variant="soft" onClick={() => void tree.refetch()}>
          <RefreshCw /> Try again
        </Button>
      </div>
    );
  }
  const data = tree.data;
  return (
    <div className="space-y-3">
      {data.problem && (
        <p className="flex items-start gap-1.5 text-xs text-warning">
          <TriangleAlert className="mt-0.5 size-3 shrink-0" /> {data.problem}
        </p>
      )}
      {data.nodes.length === 0 ? (
        !data.problem && <EmptyState icon={Lock} size="sm" title={PROCESS_TEXT.empty} />
      ) : (
        <ProcessTree
          nodes={data.nodes}
          busyPid={killer.busyPid}
          onKill={(node) =>
            void killer.kill(node, { containerId: container.id, containerName: container.name })
          }
        />
      )}
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span title={dateTime(data.readAtUnixMs)}>
          {data.truncated ? `${PROCESS_TEXT.truncated} ` : ''}
          {PROCESS_TEXT.readAt(ago(data.readAtUnixMs))}
        </span>
        <Button
          size="sm"
          variant="ghost"
          disabled={tree.isFetching}
          onClick={() => void tree.refetch()}
        >
          <RefreshCw className={cn(tree.isFetching && 'motion-safe:animate-spin')} />
          {PROCESS_TEXT.refresh}
        </Button>
      </div>
    </div>
  );
}

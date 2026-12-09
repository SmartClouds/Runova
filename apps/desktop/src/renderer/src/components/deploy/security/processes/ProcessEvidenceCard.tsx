import { coreErrorMessage } from '@shared/coreErrors';
import type { ProcessEvidenceInfo, ProcessEvidenceReport } from '@shared/deployProcessWatchTypes';
import type { DeployServer } from '@shared/deployTypes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Bug,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  Spinner,
  StopCircle,
  TriangleAlert,
} from '@/components/icons';
import { Chip, PillTabs } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { ProcessTree } from '../../containers/processes/ProcessTree';
import { useKillProcess } from '../../containers/processes/useKillProcess';
import { ago, dateTime } from '../format';
import {
  CARD_BODY,
  CARD_ROWS,
  SecurityCard as Card,
  LoadFailure,
  RowsSkeleton,
} from '../SecurityCard';
import { ReviewEvidenceDialog } from './ReviewEvidenceDialog';
import { EVIDENCE_TEXT } from './text';

type Show = 'open' | 'all';

/**
 * Suspicious processes (T038): what the core's process watch flagged, newest first, each with its
 * reasons, where it ran and whether it still runs. Opening one shows the process tree as it was
 * when it was flagged, with Kill, Stop container and Mark reviewed. The alert stays open until an
 * Admin marks the evidence reviewed; Kill and Stop do not close it, since the way in is still open.
 * An alert's link (`&scope=process:<container>`) opens the newest open evidence for that scope.
 */
export function ProcessEvidenceCard({ server }: { server: DeployServer }): React.JSX.Element {
  const serverId = server.id;
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [show, setShow] = useState<Show>('open');
  const [reviewing, setReviewing] = useState<ProcessEvidenceInfo[] | null>(null);
  const [busy, setBusy] = useState<number | 'all' | null>(null);
  const all = show === 'all';
  const asked = Number(params.get('evidence'));
  const selected = Number.isSafeInteger(asked) && asked > 0 ? asked : null;
  const scope = params.get('scope');

  const evidence = useQuery({
    queryKey: queryKeys.deployProcessEvidence(serverId, all),
    queryFn: () => window.runova.deployProcessWatch.evidence({ serverId, ...(all ? { all } : {}) }),
    retry: false,
    refetchInterval: 30_000,
  });
  const report: ProcessEvidenceReport | undefined = evidence.data;
  const waiting = report?.items.filter((row) => row.status === 'open') ?? [];

  function select(id: number | null): void {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete('scope');
        if (id === null) next.delete('evidence');
        else next.set('evidence', String(id));
        return next;
      },
      { replace: true },
    );
  }

  // An alert names its container, not one piece of evidence: open the newest still open there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: select only writes the address
  useEffect(() => {
    if (!scope || !report) return;
    const newest = report.items.find((row) => row.resource === scope && row.status === 'open');
    select(newest ? newest.id : null);
  }, [scope, report]);

  function refresh(): void {
    void queryClient.invalidateQueries({ queryKey: queryKeys.deployProcessWatchAll(serverId) });
  }

  async function review(rows: ProcessEvidenceInfo[], note: string | undefined): Promise<void> {
    setReviewing(null);
    setBusy(rows.length === 1 && rows[0] ? rows[0].id : 'all');
    try {
      await window.runova.deployProcessWatch.review({
        serverId,
        ids: rows.map((row) => row.id),
        ...(note ? { note } : {}),
      });
      toast.success(EVIDENCE_TEXT.reviewed1(rows.length));
      refresh();
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <Card icon={<Bug />} title={EVIDENCE_TEXT.title} description={EVIDENCE_TEXT.description}>
        <div className={cn(CARD_BODY, 'flex flex-wrap items-center gap-2')}>
          <PillTabs
            id={`process-evidence-show-${serverId}`}
            label={EVIDENCE_TEXT.showLabel}
            kind="toggle"
            size="xs"
            value={show}
            onChange={setShow}
            items={[
              { value: 'open', label: EVIDENCE_TEXT.open, count: report?.openCount ?? 0 },
              { value: 'all', label: EVIDENCE_TEXT.all },
            ]}
          />
        </div>
        {evidence.isPending ? (
          <RowsSkeleton rows={2} />
        ) : evidence.isError || !report ? (
          <LoadFailure message={coreErrorMessage(evidence.error)} onRetry={refresh} />
        ) : report.items.length === 0 ? (
          <p className={cn(CARD_BODY, 'text-sm text-muted-foreground')}>
            {all ? EVIDENCE_TEXT.emptyAll : EVIDENCE_TEXT.emptyOpen}
          </p>
        ) : (
          <>
            {waiting.length > 1 && (
              <div className={cn(CARD_BODY, 'flex justify-end py-2')}>
                <Button
                  size="sm"
                  variant="soft"
                  disabled={busy !== null}
                  onClick={() => setReviewing(waiting)}
                >
                  {busy === 'all' ? (
                    <Spinner className="motion-safe:animate-spin" />
                  ) : (
                    <CircleCheck />
                  )}
                  {EVIDENCE_TEXT.markAllReviewed(waiting.length)}
                </Button>
              </div>
            )}
            <ul aria-label={EVIDENCE_TEXT.listLabel} className={CARD_ROWS}>
              {report.items.map((row) => (
                <EvidenceRow
                  key={row.id}
                  serverId={serverId}
                  row={row}
                  open={selected === row.id}
                  busy={busy === row.id}
                  onToggle={() => select(selected === row.id ? null : row.id)}
                  onReview={() => setReviewing([row])}
                  onChanged={refresh}
                />
              ))}
            </ul>
          </>
        )}
        {report && (report.problem || report.lastCheckAtUnixMs) && (
          <div className={cn(CARD_BODY, 'space-y-1 py-2.5 text-[11px] text-muted-foreground')}>
            {report.problem && (
              <p className="flex items-start gap-1.5 text-warning">
                <TriangleAlert className="mt-0.5 size-3 shrink-0" /> {report.problem}
              </p>
            )}
            {report.lastCheckAtUnixMs && (
              <p title={dateTime(report.lastCheckAtUnixMs)}>
                {EVIDENCE_TEXT.lastCheck(ago(report.lastCheckAtUnixMs))}
              </p>
            )}
          </div>
        )}
      </Card>
      {reviewing && (
        <ReviewEvidenceDialog
          count={reviewing.length}
          onClose={() => setReviewing(null)}
          onReview={(note) => void review(reviewing, note)}
        />
      )}
    </>
  );
}

function EvidenceRow({
  serverId,
  row,
  open,
  busy,
  onToggle,
  onReview,
  onChanged,
}: {
  serverId: string;
  row: ProcessEvidenceInfo;
  open: boolean;
  busy: boolean;
  onToggle: () => void;
  onReview: () => void;
  onChanged: () => void;
}): React.JSX.Element {
  const waiting = row.status === 'open';
  return (
    <li data-evidence={row.id} className="space-y-3 px-4 py-3">
      <div className="flex gap-3">
        <span
          aria-hidden
          className={cn(
            'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full [&_svg]:size-3.5',
            waiting
              ? 'bg-destructive/12 text-destructive'
              : 'bg-foreground/[0.06] text-muted-foreground',
          )}
        >
          <Bug />
        </span>
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className={cn('text-sm', waiting ? 'text-foreground' : 'text-muted-foreground')}>
            <span className="font-mono font-medium">{row.processName}</span>{' '}
            <span className="text-muted-foreground">(PID {row.pid})</span>{' '}
            {EVIDENCE_TEXT.where(row)}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {row.reasons.map((reason) => (
              <Chip
                key={`${reason.rule}:${reason.text}`}
                tone={waiting ? 'destructive' : 'neutral'}
                data-rule={reason.rule}
              >
                {reason.text}
              </Chip>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
            <span title={dateTime(row.firstSeenAtUnixMs)}>{ago(row.firstSeenAtUnixMs)}</span>
            <span aria-hidden>·</span>
            <span>{EVIDENCE_TEXT.seen(row.occurrences)}</span>
            <Chip tone={row.stillRunning ? 'warning' : 'neutral'} dot={row.stillRunning}>
              {row.stillRunning ? EVIDENCE_TEXT.running : EVIDENCE_TEXT.ended}
            </Chip>
            {!waiting && row.reviewedAtUnixMs !== undefined && (
              <span title={dateTime(row.reviewedAtUnixMs)}>
                {EVIDENCE_TEXT.reviewedBy(row.reviewedBy, ago(row.reviewedAtUnixMs))}
              </span>
            )}
          </div>
          {row.note && <p className="text-xs italic text-muted-foreground">{row.note}</p>}
        </div>
        <div className="flex shrink-0 items-start gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={open}
            aria-label={open ? EVIDENCE_TEXT.hide : EVIDENCE_TEXT.details}
            onClick={onToggle}
          >
            {open ? <ChevronUp /> : <ChevronDown />}
          </Button>
          {waiting && (
            <Button size="sm" variant="soft" disabled={busy} onClick={onReview}>
              {busy ? <Spinner className="motion-safe:animate-spin" /> : <CircleCheck />}
              {EVIDENCE_TEXT.markReviewed}
            </Button>
          )}
        </div>
      </div>
      {open && <EvidenceDetail serverId={serverId} row={row} onChanged={onChanged} />}
    </li>
  );
}

/** One piece of evidence opened: Stop container, and the frozen tree with Kill on its processes. */
function EvidenceDetail({
  serverId,
  row,
  onChanged,
}: {
  serverId: string;
  row: ProcessEvidenceInfo;
  onChanged: () => void;
}): React.JSX.Element {
  const killer = useKillProcess(serverId);
  const [stopping, setStopping] = useState(false);
  const item = useQuery({
    queryKey: queryKeys.deployProcessEvidenceItem(serverId, row.id),
    queryFn: () => window.runova.deployProcessWatch.evidence({ serverId, id: row.id }),
    retry: false,
  });
  const snapshot = item.data?.items[0]?.snapshot;
  const name = row.containerName ?? row.containerId?.slice(0, 12);

  async function stop(): Promise<void> {
    if (!row.containerId || !name) return;
    const yes = await confirmDialog({
      title: EVIDENCE_TEXT.stopTitle(name),
      description: EVIDENCE_TEXT.stopBody(name),
      confirmLabel: EVIDENCE_TEXT.stopConfirm,
      variant: 'destructive',
    });
    if (!yes) return;
    setStopping(true);
    try {
      const result = await window.runova.deployProcessWatch.stop({
        serverId,
        container: row.containerId,
        evidenceId: row.id,
      });
      if (result.problems.length > 0) toast.error(result.problems.join(' '));
      else if (result.done) toast.success(result.done);
      onChanged();
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setStopping(false);
    }
  }

  return (
    <div className="space-y-2 pl-10">
      {row.containerId && (
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="danger" disabled={stopping} onClick={() => void stop()}>
            {stopping ? <Spinner className="motion-safe:animate-spin" /> : <StopCircle />}
            {EVIDENCE_TEXT.stop}
          </Button>
        </div>
      )}
      <section className="space-y-1.5 rounded-xl bg-foreground/[0.03] p-2 ring-1 ring-inset ring-foreground/[0.07]">
        <h3 className="px-2 pt-1 text-xs font-medium text-foreground">
          {EVIDENCE_TEXT.snapshotHeading}
        </h3>
        {item.isPending ? (
          <div aria-busy="true" className="space-y-1.5 p-2">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-72 max-w-full" />
          </div>
        ) : item.isError ? (
          <p className="px-2 pb-1 text-xs text-destructive">{coreErrorMessage(item.error)}</p>
        ) : !snapshot ? (
          <p className="px-2 pb-1 text-xs text-muted-foreground">{EVIDENCE_TEXT.snapshotMissing}</p>
        ) : (
          <ProcessTree
            nodes={snapshot.nodes}
            focusPid={row.pid}
            busyPid={killer.busyPid}
            label={EVIDENCE_TEXT.snapshotHeading}
            onKill={(node) =>
              void killer
                .kill(node, {
                  ...(row.containerId ? { containerId: row.containerId } : {}),
                  ...(row.containerName ? { containerName: row.containerName } : {}),
                  evidenceId: row.id,
                })
                .then(onChanged)
            }
          />
        )}
      </section>
    </div>
  );
}

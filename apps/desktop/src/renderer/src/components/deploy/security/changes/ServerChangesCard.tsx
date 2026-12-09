import { coreErrorMessage } from '@shared/coreErrors';
import { SERVER_CHANGE_KINDS } from '@shared/deploy/serverChangesValidation';
import type {
  ServerChangeInfo,
  ServerChangeKind,
  ServerChangesActionResult,
  ServerChangesReport,
  WatchedPlaceInfo,
} from '@shared/deployServerChangesTypes';
import type { DeployServer } from '@shared/deployTypes';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  ChevronDown,
  ChevronUp,
  Clock,
  FileCog,
  History,
  Key,
  Layers,
  Lock,
  RefreshCw,
  Shield,
  Spinner,
  TerminalSquare,
  TriangleAlert,
  Undo,
  UserPlus,
} from '@/components/icons';
import { Chip, FilterChip, PillTabs } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { diffLines } from '@/lib/aiAccess/lineDiff';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { useProofStepUp } from '../../overview/useProofStepUp';
import { ago, dateTime } from '../format';
import {
  CARD_BODY,
  CARD_ROWS,
  SecurityCard as Card,
  LoadFailure,
  RowsSkeleton,
} from '../SecurityCard';
import { AcceptChangesDialog } from './AcceptChangesDialog';
import { SummaryText } from './SummaryText';
import { CHANGES_TEXT, KIND_TEXT, STATUS_TEXT } from './text';

const KIND_ICON: Record<ServerChangeKind, React.ComponentType<{ className?: string }>> = {
  sshKey: Key,
  user: UserPlus,
  sudo: Shield,
  shadow: Lock,
  cron: Clock,
  unit: FileCog,
  preload: Layers,
  setId: TriangleAlert,
  sshConfig: TerminalSquare,
};

type Show = 'waiting' | 'all';

/**
 * The Server changes card (T037): what changed in the places attackers use to stay on the server,
 * newest first, each as a line a person can read. A change waits until an Admin says "This was
 * me" (with a fresh step-up) or, for an added SSH key, removes it with Undo; one that went back by
 * itself is kept as history. With nothing waiting it lists what the core watches.
 */
export function ServerChangesCard({ server }: { server: DeployServer }): React.JSX.Element {
  const serverId = server.id;
  const queryClient = useQueryClient();
  const stepUp = useProofStepUp(server);
  const [kind, setKind] = useState<ServerChangeKind | undefined>();
  const [show, setShow] = useState<Show>('waiting');
  const [accepting, setAccepting] = useState<ServerChangeInfo[] | null>(null);
  const [busy, setBusy] = useState<number | 'all' | 'check' | null>(null);
  const all = show === 'all';
  const changes = useInfiniteQuery({
    queryKey: queryKeys.deployServerChanges(serverId, kind, all),
    queryFn: ({ pageParam }) =>
      window.runova.deployServerChanges.report({
        serverId,
        ...(kind ? { kind } : {}),
        ...(all ? { all: true } : {}),
        ...(pageParam === undefined ? {} : { beforeId: pageParam }),
      }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.nextBeforeId,
    retry: false,
    refetchInterval: 60_000,
  });
  const report: ServerChangesReport | undefined = changes.data?.pages[0];
  const rows = changes.data?.pages.flatMap((page) => page.changes) ?? [];
  const waiting = rows.filter((row) => row.status === 'pending');

  function refresh(): void {
    void queryClient.invalidateQueries({ queryKey: queryKeys.deployServerChangesAll(serverId) });
  }

  function settle(result: ServerChangesActionResult, done: string): void {
    if (result.problems.length > 0) toast.error(result.problems.join(' '));
    else toast.success(done);
    refresh();
  }

  async function check(): Promise<void> {
    setBusy('check');
    try {
      const checked = await window.runova.deployServerChanges.check({ serverId });
      toast.success(
        checked.pending === 0 ? CHANGES_TEXT.checked : CHANGES_TEXT.checkedFound(checked.pending),
      );
      refresh();
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function accept(picked: ServerChangeInfo[], note: string | undefined): Promise<void> {
    setAccepting(null);
    setBusy(picked.length === 1 && picked[0] ? picked[0].id : 'all');
    try {
      const result = await stepUp.run(
        (proof) =>
          window.runova.deployServerChanges.accept({
            serverId,
            ids: picked.map((row) => row.id),
            ...(note ? { note } : {}),
            ...proof,
          }),
        CHANGES_TEXT.acceptStepUp,
      );
      if (result) settle(result, CHANGES_TEXT.accepted(picked.length));
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function undo(change: ServerChangeInfo): Promise<void> {
    const key = change.key;
    if (!key) return;
    // The whole key in the question, never cut short: the fingerprint is what the user checks.
    const yes = await confirmDialog({
      title: CHANGES_TEXT.undoTitle,
      description: CHANGES_TEXT.undoBody(key),
      confirmLabel: CHANGES_TEXT.undoConfirm,
      variant: 'destructive',
    });
    if (!yes) return;
    setBusy(change.id);
    try {
      const result = await stepUp.run(
        (proof) => window.runova.deployServerChanges.undo({ serverId, id: change.id, ...proof }),
        CHANGES_TEXT.undoStepUp(key.fingerprint),
      );
      if (result) settle(result, CHANGES_TEXT.undone);
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <Card
        icon={<History />}
        title={CHANGES_TEXT.title}
        description={CHANGES_TEXT.description}
        actions={
          <Button size="sm" variant="soft" disabled={busy === 'check'} onClick={() => void check()}>
            {busy === 'check' ? (
              <Spinner className="motion-safe:animate-spin" />
            ) : (
              <RefreshCw className={cn(changes.isFetching && 'motion-safe:animate-spin')} />
            )}
            {CHANGES_TEXT.checkNow}
          </Button>
        }
      >
        <div className={cn(CARD_BODY, 'flex flex-wrap items-center gap-2')}>
          <PillTabs
            id={`server-changes-show-${serverId}`}
            label={CHANGES_TEXT.showLabel}
            kind="toggle"
            size="xs"
            value={show}
            onChange={setShow}
            items={[
              { value: 'waiting', label: CHANGES_TEXT.waiting, count: report?.pending ?? 0 },
              { value: 'all', label: CHANGES_TEXT.all },
            ]}
          />
          <fieldset className="flex flex-wrap gap-1.5" aria-label={CHANGES_TEXT.filterLabel}>
            <FilterChip active={kind === undefined} onClick={() => setKind(undefined)}>
              {CHANGES_TEXT.allKinds}
            </FilterChip>
            {SERVER_CHANGE_KINDS.map((value) => (
              <FilterChip
                key={value}
                active={kind === value}
                onClick={() => setKind(kind === value ? undefined : value)}
              >
                {KIND_TEXT[value]}
              </FilterChip>
            ))}
          </fieldset>
        </div>
        {changes.isPending ? (
          <RowsSkeleton rows={3} />
        ) : changes.isError || !report ? (
          <LoadFailure message={coreErrorMessage(changes.error)} onRetry={refresh} />
        ) : rows.length === 0 ? (
          <Empty report={report} filtered={kind !== undefined} all={all} />
        ) : (
          <>
            {waiting.length > 1 && (
              <div className={cn(CARD_BODY, 'flex justify-end py-2')}>
                <Button
                  size="sm"
                  variant="soft"
                  disabled={busy !== null}
                  onClick={() => setAccepting(waiting)}
                >
                  {busy === 'all' && <Spinner className="motion-safe:animate-spin" />}
                  {CHANGES_TEXT.thisWasMeAll(waiting.length)}
                </Button>
              </div>
            )}
            <ul aria-label={CHANGES_TEXT.listLabel} className={CARD_ROWS}>
              {rows.map((row) => (
                <ChangeRow
                  key={row.id}
                  change={row}
                  busy={busy === row.id}
                  disabled={busy !== null}
                  onAccept={() => setAccepting([row])}
                  onUndo={() => void undo(row)}
                />
              ))}
            </ul>
            {changes.hasNextPage && (
              <div className={cn(CARD_BODY, 'py-2')}>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={changes.isFetchingNextPage}
                  onClick={() => void changes.fetchNextPage()}
                >
                  {changes.isFetchingNextPage && <Spinner className="motion-safe:animate-spin" />}
                  {CHANGES_TEXT.older}
                </Button>
              </div>
            )}
          </>
        )}
        {report && <Footer report={report} />}
      </Card>
      {accepting && (
        <AcceptChangesDialog
          changes={accepting}
          onClose={() => setAccepting(null)}
          onAccept={(note) => void accept(accepting, note)}
        />
      )}
      {stepUp.dialog}
    </>
  );
}

function ChangeRow({
  change,
  busy,
  disabled,
  onAccept,
  onUndo,
}: {
  change: ServerChangeInfo;
  busy: boolean;
  disabled: boolean;
  onAccept: () => void;
  onUndo: () => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const Icon = KIND_ICON[change.kind];
  const pending = change.status === 'pending';
  const hasLines = change.before.length + change.after.length > 0;
  return (
    <li data-kind={change.kind} className="flex gap-3 px-4 py-3">
      <span
        className={cn(
          'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full [&_svg]:size-3.5',
          !pending
            ? 'bg-foreground/[0.06] text-muted-foreground'
            : change.severity === 'critical'
              ? 'bg-destructive/12 text-destructive'
              : 'bg-warning/12 text-warning',
        )}
        aria-hidden
      >
        <Icon />
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p
          className={cn(
            'break-words text-sm',
            pending ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          <SummaryText text={change.summary} />
        </p>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
          <Chip tone={change.severity === 'critical' ? 'destructive' : 'warning'}>
            {change.severity === 'critical' ? 'Critical' : 'Warning'}
          </Chip>
          <span>{KIND_TEXT[change.kind]}</span>
          <span aria-hidden>·</span>
          <span title={dateTime(change.detectedAtUnixMs)}>{ago(change.detectedAtUnixMs)}</span>
          {!pending && (
            <>
              <Chip tone={change.status === 'undone' ? 'success' : 'neutral'}>
                {STATUS_TEXT[change.status]}
              </Chip>
              {change.resolvedAtUnixMs !== undefined && (
                <span title={dateTime(change.resolvedAtUnixMs)}>
                  {CHANGES_TEXT.resolvedBy(change.resolvedBy, ago(change.resolvedAtUnixMs))}
                </span>
              )}
            </>
          )}
        </div>
        {change.note && <p className="text-xs italic text-muted-foreground">{change.note}</p>}
        {open && hasLines && <ChangeLines change={change} />}
      </div>
      <div className="flex shrink-0 items-start gap-1.5">
        {hasLines && (
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={open}
            aria-label={open ? CHANGES_TEXT.hideLines : CHANGES_TEXT.showLines}
            onClick={() => setOpen(!open)}
          >
            {open ? <ChevronUp /> : <ChevronDown />}
          </Button>
        )}
        {pending && change.canUndo && (
          <Button size="sm" variant="soft" disabled={disabled} onClick={onUndo}>
            <Undo /> {CHANGES_TEXT.undo}
          </Button>
        )}
        {pending && (
          <Button size="sm" variant="soft" disabled={disabled} onClick={onAccept}>
            {busy && <Spinner className="motion-safe:animate-spin" />}
            {CHANGES_TEXT.thisWasMe}
          </Button>
        )}
      </div>
    </li>
  );
}

/** The lines behind a change, as plain text: a removed line, an added one, or both for an edit. */
function ChangeLines({ change }: { change: ServerChangeInfo }): React.JSX.Element {
  const lines = diffLines(change.before.join('\n'), change.after.join('\n'));
  return (
    <div
      data-testid="server-change-diff"
      className="overflow-x-auto rounded-md bg-foreground/[0.04] py-1.5 font-mono text-[11px] leading-5"
    >
      {lines.map((line, index) => (
        <div
          // Lines repeat, so their place is their identity.
          key={index}
          data-line={line.kind}
          className={cn(
            'flex whitespace-pre px-2.5',
            line.kind === 'added' && 'bg-success/10 text-success',
            line.kind === 'removed' && 'bg-destructive/10 text-destructive',
          )}
        >
          <span aria-hidden className="w-4 shrink-0 select-none opacity-70">
            {line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '}
          </span>
          <span>{line.text}</span>
        </div>
      ))}
    </div>
  );
}

function Empty({
  report,
  filtered,
  all,
}: {
  report: ServerChangesReport;
  filtered: boolean;
  all: boolean;
}): React.JSX.Element {
  if (filtered) {
    return (
      <p className={cn(CARD_BODY, 'text-sm text-muted-foreground')}>{CHANGES_TEXT.emptyFiltered}</p>
    );
  }
  const since = report.baselineAtUnixMs ? ago(report.baselineAtUnixMs) : null;
  return (
    <div className={cn(CARD_BODY, 'space-y-3')}>
      <p className="text-sm text-muted-foreground">
        {all ? CHANGES_TEXT.emptyAll : CHANGES_TEXT.emptyWaiting(since)}
      </p>
      <Watched places={report.watched} />
    </div>
  );
}

function Watched({ places }: { places: WatchedPlaceInfo[] }): React.JSX.Element {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium text-foreground">{CHANGES_TEXT.watchedHeading}</h3>
      <ul aria-label={CHANGES_TEXT.watchedHeading} className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {places.map((place) => {
          const Icon = KIND_ICON[place.kind];
          return (
            <li key={place.label} className="flex gap-2">
              <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <p className="text-xs text-foreground">{place.label}</p>
                <p className="flex flex-wrap gap-x-2 font-mono text-[11px] text-muted-foreground">
                  {place.paths.map((path) => (
                    <span key={path} className="whitespace-nowrap">
                      {path}
                    </span>
                  ))}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Footer({ report }: { report: ServerChangesReport }): React.JSX.Element | null {
  if (!report.checkedAtUnixMs && report.problems.length === 0) return null;
  return (
    <div className={cn(CARD_BODY, 'space-y-1 py-2.5 text-[11px] text-muted-foreground')}>
      {report.problems.map((problem) => (
        <p key={problem} className="flex items-start gap-1.5 text-warning">
          <TriangleAlert className="mt-0.5 size-3 shrink-0" /> {problem}
        </p>
      ))}
      {report.checkedAtUnixMs && (
        <p title={dateTime(report.checkedAtUnixMs)}>Last checked {ago(report.checkedAtUnixMs)}.</p>
      )}
    </div>
  );
}

import { coreErrorMessage } from '@shared/coreErrors';
import {
  type ChangeGroup,
  groupChanges,
  isNewScript,
  scriptCount,
} from '@shared/deploy/siteFilesValidation';
import type { SiteFileChangeInfo, SiteFilesInfo } from '@shared/deploySiteFilesTypes';
import type { DeployServer } from '@shared/deployTypes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Check, Eye, FileCode, FolderOpen, RefreshCw, Spinner, Undo } from '@/components/icons';
import { Chip, type ChipTone, Notice, SECTION_HEADING } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ProgressBar } from '@/components/ui/progress-bar';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { ago, dateTime, hasRole } from '../../security/format';
import {
  CARD_BODY,
  SecurityCard as Card,
  LoadFailure,
  RowsSkeleton,
} from '../../security/SecurityCard';
import { serverFilesHref } from '../../serverFiles/params';
import { ExpectDialog, folderOf } from './ExpectDialog';
import { FilePreviewDialog } from './FilePreviewDialog';
import { FILES_TEXT } from './text';

const ROW =
  'flex items-start gap-3 px-4 py-2.5 transition-colors hover:bg-foreground/[0.03] [&+&]:shadow-[inset_0_1px_0_hsl(var(--foreground)/0.08)]';

function keyOf(change: Pick<SiteFileChangeInfo, 'source' | 'container' | 'path'>): string {
  return `${change.source}:${change.container ?? ''}:${change.path}`;
}

function modeText(mode: number): string {
  return (mode & 0o777).toString(8).padStart(3, '0');
}

/** The pill beside the title: how the site stands against its release. */
function status(info: SiteFilesInfo): { tone: ChipTone; text: string } | null {
  if (info.coverage === 'none' || info.release === undefined) return null;
  if (info.checkedAtUnixMs === undefined) return { tone: 'neutral', text: FILES_TEXT.notChecked };
  if (info.changes.length === 0) {
    const deployed = info.deployedAtUnixMs ? `, deployed ${ago(info.deployedAtUnixMs)}` : '';
    return { tone: 'success', text: `${FILES_TEXT.matches(info.release)}${deployed}` };
  }
  return {
    tone: scriptCount(info.changes) > 0 ? 'destructive' : 'warning',
    text: FILES_TEXT.changedSince(info.changes.length, info.release),
  };
}

function Details({ change }: { change: SiteFileChangeInfo }): React.JSX.Element | null {
  const parts: string[] = [];
  if (change.container) parts.push(FILES_TEXT.inContainer(change.container));
  if (change.oldPath) parts.push(FILES_TEXT.renamedFrom(change.oldPath));
  if (change.kind === 'modeChanged' && change.oldMode !== undefined && change.mode !== undefined) {
    parts.push(`Permissions ${modeText(change.oldMode)} to ${modeText(change.mode)}`);
  }
  if (change.linkTarget) {
    parts.push(
      change.linkOutside
        ? FILES_TEXT.linkOutside(change.linkTarget)
        : FILES_TEXT.link(change.linkTarget),
    );
  }
  if (change.size !== undefined && change.kind !== 'deleted') {
    parts.push(`${change.size.toLocaleString()} bytes`);
  }
  if (parts.length === 0) return null;
  return (
    <p
      className={cn(
        'break-all text-[11px] text-muted-foreground',
        change.linkOutside && 'text-destructive',
      )}
    >
      {parts.join(' · ')}
    </p>
  );
}

function ChangeRow({
  change,
  admin,
  picked,
  onPick,
  onShow,
  onOpen,
}: {
  change: SiteFileChangeInfo;
  admin: boolean;
  picked: boolean;
  onPick: (picked: boolean) => void;
  onShow: () => void;
  onOpen: (() => void) | null;
}): React.JSX.Element {
  const fresh = isNewScript(change);
  return (
    <li
      className={cn(ROW, fresh && 'bg-destructive/[0.04]')}
      data-path={change.path}
      data-script={change.script ? 'true' : undefined}
    >
      {admin && (
        <Checkbox
          className="mt-0.5"
          checked={picked}
          aria-label={`Pick ${change.path}`}
          onCheckedChange={(checked) => onPick(checked === true)}
        />
      )}
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={cn(
              'min-w-0 break-all font-mono text-[12px]',
              change.script && 'font-semibold text-destructive',
            )}
          >
            {change.path}
          </span>
          {change.script && (
            <Chip tone={fresh ? 'destructive' : 'warning'}>
              {fresh ? FILES_TEXT.newScript : FILES_TEXT.script}
            </Chip>
          )}
        </div>
        <Details change={change} />
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {admin && (
          <SimpleTooltip label={FILES_TEXT.showTip}>
            <Button
              size="sm"
              variant="ghost"
              aria-label={FILES_TEXT.show(change.path)}
              onClick={onShow}
            >
              <Eye />
            </Button>
          </SimpleTooltip>
        )}
        {onOpen && change.kind !== 'deleted' && (
          <SimpleTooltip label={FILES_TEXT.openTip}>
            <Button
              size="sm"
              variant="ghost"
              aria-label={FILES_TEXT.openInFiles(change.path)}
              onClick={onOpen}
            >
              <FolderOpen />
            </Button>
          </SimpleTooltip>
        )}
      </div>
    </li>
  );
}

function Group({
  group,
  ...row
}: {
  group: ChangeGroup;
  admin: boolean;
  picked: ReadonlySet<string>;
  onPick: (change: SiteFileChangeInfo, picked: boolean) => void;
  onShow: (change: SiteFileChangeInfo) => void;
  openOf: (change: SiteFileChangeInfo) => (() => void) | null;
}): React.JSX.Element {
  const title = FILES_TEXT.groups[group.kind];
  return (
    <div>
      <p className={cn(SECTION_HEADING, 'px-4 pb-1 pt-3')}>
        {title} <span className="tabular-nums">({group.changes.length})</span>
      </p>
      <ul aria-label={title}>
        {group.changes.map((change) => (
          <ChangeRow
            key={keyOf(change)}
            change={change}
            admin={row.admin}
            picked={row.picked.has(keyOf(change))}
            onPick={(next) => row.onPick(change, next)}
            onShow={() => row.onShow(change)}
            onOpen={row.openOf(change)}
          />
        ))}
      </ul>
    </div>
  );
}

/**
 * A website's Files tab (T032): what changed on disk and in its containers since the release
 * Runova deployed, from the last check (hourly, after a web shell answered, or Check now). New
 * scripts are red and listed first. Operators check; Admins read a file, open its folder in Files,
 * and mark files as expected with a reason; everyone else reads.
 */
export function SiteFilesTab({
  server,
  siteId,
}: {
  server: DeployServer;
  siteId: string;
}): React.JSX.Element {
  const serverId = server.id;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const key = queryKeys.deploySiteFiles(serverId, siteId);
  const [waiting, setWaiting] = useState<{ before: number | undefined } | null>(null);
  const [starting, setStarting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [expecting, setExpecting] = useState<SiteFileChangeInfo[] | null>(null);
  const [shown, setShown] = useState<SiteFileChangeInfo | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const access = useQuery({
    queryKey: queryKeys.deployAccess(serverId),
    queryFn: () => window.runova.deploy.access(serverId),
    retry: false,
    staleTime: 30_000,
  });
  const roles = access.data?.state === 'signed-in' ? access.data.user?.roles : undefined;
  const admin = hasRole(roles, 'admin');
  const operator = hasRole(roles, 'operator');
  const files = useQuery({
    queryKey: key,
    queryFn: () => window.runova.deploySiteFiles.status({ serverId, siteId }),
    retry: false,
    // Every second while a check runs (or one was asked for and has not shown yet), else now and then.
    refetchInterval: (query) => (query.state.data?.running || waiting ? 1000 : 60_000),
  });
  const info = files.data;
  if (waiting && info && !info.running && info.checkedAtUnixMs !== waiting.before) {
    setWaiting(null);
  }
  const running = info?.running ?? (waiting ? { phase: 'Starting', done: 0, total: 0 } : undefined);

  function update(next: SiteFilesInfo): void {
    queryClient.setQueryData(key, next);
    const kept = new Set(next.changes.map(keyOf));
    setPicked((current) => new Set([...current].filter((item) => kept.has(item))));
  }

  async function check(): Promise<void> {
    setStarting(true);
    try {
      await window.runova.deploySiteFiles.check({ serverId, siteId });
      setWaiting({ before: info?.checkedAtUnixMs });
      void files.refetch();
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setStarting(false);
    }
  }

  async function unexpect(id: number): Promise<void> {
    setRemoving(id);
    try {
      update(await window.runova.deploySiteFiles.unexpect({ serverId, siteId, expectationId: id }));
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setRemoving(null);
    }
  }

  // The DevHost has no SSH disk, so a release folder can only be opened on a real server.
  const openOf = (change: SiteFileChangeInfo): (() => void) | null => {
    if (!admin) return null;
    if (change.source === 'container') {
      if (!change.container) return null;
      const target = change.container;
      return () =>
        navigate(
          serverFilesHref(serverId, { source: 'container', target }, folderOf(change.path) || '/'),
        );
    }
    if (server.dev || !info?.releaseFolder) return null;
    const folder = `${info.releaseFolder}/${folderOf(change.path)}`.replace(/\/$/, '');
    return () => navigate(serverFilesHref(serverId, { source: 'server', target: null }, folder));
  };

  const pill = info ? status(info) : null;
  const changes = info?.changes ?? [];
  const pickedChanges = changes.filter((change) => picked.has(keyOf(change)));
  const progress =
    running && running.total > 0 ? Math.round((running.done / running.total) * 100) : null;

  return (
    <>
      <Card
        icon={<FileCode />}
        title={FILES_TEXT.title}
        description={FILES_TEXT.description}
        tone={info && scriptCount(info.changes) > 0 ? 'destructive' : 'primary'}
        extra={pill ? <Chip tone={pill.tone}>{pill.text}</Chip> : undefined}
        actions={
          <>
            <Button
              size="sm"
              variant="soft"
              disabled={files.isFetching}
              aria-label="Read again"
              onClick={() => void files.refetch()}
            >
              <RefreshCw className={cn(files.isFetching && 'motion-safe:animate-spin')} />
            </Button>
            {operator && info && info.coverage !== 'none' && (
              <Button
                size="sm"
                disabled={starting || running !== undefined}
                onClick={() => void check()}
              >
                {starting || running ? <Spinner /> : <RefreshCw />} {FILES_TEXT.checkNow}
              </Button>
            )}
          </>
        }
      >
        {files.isPending ? (
          <RowsSkeleton rows={3} />
        ) : files.isError || !info ? (
          <LoadFailure
            message={coreErrorMessage(files.error)}
            onRetry={() => void files.refetch()}
          />
        ) : (
          <>
            <div className={cn(CARD_BODY, 'space-y-2.5')}>
              {info.coverage === 'none' ? (
                <p className="text-sm text-muted-foreground">{FILES_TEXT.notServed}</p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Release {info.release}
                  {info.app ? ` of ${info.app}` : ''}
                  {info.deployedAtUnixMs ? `, deployed ${dateTime(info.deployedAtUnixMs)}` : ''}.
                  {info.checkedAtUnixMs
                    ? ` Last checked ${ago(info.checkedAtUnixMs)}.`
                    : ' Not checked yet.'}
                </p>
              )}
              {running && (
                <div className="space-y-1">
                  <ProgressBar
                    value={progress}
                    label={FILES_TEXT.checking}
                    valueText={
                      running.total > 0
                        ? `${running.phase}: ${running.done} of ${running.total}`
                        : running.phase
                    }
                    live
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {running.total > 0
                      ? `${running.phase}: ${running.done.toLocaleString()} of ${running.total.toLocaleString()}`
                      : `${FILES_TEXT.checking}…`}
                  </p>
                </div>
              )}
              {info.coverage !== 'none' && !info.hasManifest && (
                <Notice tone="neutral">{FILES_TEXT.noManifest}</Notice>
              )}
              {info.checkedRelease !== undefined &&
                info.release !== undefined &&
                info.checkedRelease !== info.release && (
                  <Notice tone="warning">
                    {FILES_TEXT.otherRelease(info.checkedRelease, info.release)}
                  </Notice>
                )}
              {info.problem && <Notice tone="warning">{info.problem}</Notice>}
              {info.coverage !== 'none' &&
                info.checkedAtUnixMs !== undefined &&
                changes.length === 0 && (
                  <p className="flex items-center gap-1.5 text-sm text-success">
                    <Check className="h-3.5 w-3.5" /> {FILES_TEXT.nothingChanged}
                  </p>
                )}
            </div>
            {changes.length > 0 && (
              <div className="pb-2">
                {admin && pickedChanges.length > 0 && (
                  <div className="flex items-center gap-2 px-4 pt-2">
                    <Button size="sm" variant="soft" onClick={() => setExpecting(pickedChanges)}>
                      <Check /> {FILES_TEXT.expectButton(pickedChanges.length)}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
                      Clear
                    </Button>
                  </div>
                )}
                {groupChanges(changes).map((group) => (
                  <Group
                    key={group.kind}
                    group={group}
                    admin={admin}
                    picked={picked}
                    onPick={(change, next) =>
                      setPicked((current) => {
                        const copy = new Set(current);
                        if (next) copy.add(keyOf(change));
                        else copy.delete(keyOf(change));
                        return copy;
                      })
                    }
                    onShow={setShown}
                    openOf={openOf}
                  />
                ))}
              </div>
            )}
            {info.expected.length > 0 && (
              <div className="pb-2">
                <p className={cn(SECTION_HEADING, 'px-4 pb-1 pt-3')}>
                  {FILES_TEXT.expected}{' '}
                  <span className="tabular-nums">({info.expected.length})</span>
                </p>
                <ul aria-label={FILES_TEXT.expected}>
                  {info.expected.map((expectation) => (
                    <li key={expectation.id} className={ROW}>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="break-all font-mono text-[12px]">
                          {expectation.path}
                          {expectation.folder ? '/' : ''}
                          {expectation.source === 'container' && (
                            <span className="ml-2 font-sans text-[11px] text-muted-foreground">
                              {FILES_TEXT.inContainers}
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          <span className="text-foreground">{expectation.reason}</span>
                          {` · ${expectation.createdBy}, ${ago(expectation.createdAtUnixMs)}`}
                        </p>
                      </div>
                      {admin && (
                        <SimpleTooltip label={FILES_TEXT.stopTip}>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={removing === expectation.id}
                            aria-label={FILES_TEXT.stopExpecting(expectation.path)}
                            onClick={() => void unexpect(expectation.id)}
                          >
                            {removing === expectation.id ? <Spinner /> : <Undo />}
                          </Button>
                        </SimpleTooltip>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </Card>
      {expecting && (
        <ExpectDialog
          serverId={serverId}
          siteId={siteId}
          changes={expecting}
          onClose={() => setExpecting(null)}
          onDone={(next) => {
            setExpecting(null);
            update(next);
          }}
        />
      )}
      {shown && (
        <FilePreviewDialog
          serverId={serverId}
          siteId={siteId}
          change={shown}
          onClose={() => setShown(null)}
        />
      )}
    </>
  );
}

import { coreErrorMessage } from '@shared/coreErrors';
import { type Ladder, lookbackOf, stepsOf } from '@shared/deploy/blockLadder';
import type {
  SshAttemptAddressInfo,
  SshBlockInfo,
} from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { compactNumber, countryName } from '@shared/deploy/trafficFormat';
import type { DeployServer } from '@shared/deployTypes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { CountryFlag } from '@/components/CountryFlag';
import { Ban, Key, RefreshCw, Sliders, Spinner } from '@/components/icons';
import { Chip, Notice, SECTION_HEADING } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { OffenceChip } from '../blocks/OffenceChip';
import { hasCount, type UnblockChoice, useUnblockChoice } from '../blocks/UnblockDialog';
import { ago, fromNow } from '../format';
import {
  CARD_BODY,
  SecurityCard as Card,
  LoadFailure,
  RowsSkeleton,
  TABLE_CELL,
  TABLE_HEAD,
} from '../SecurityCard';
import { SshGuardSettingsDialog } from './SshGuardSettingsDialog';
import { minutesText, portsText, SSH_TEXT } from './sshText';
import { useSshBlock } from './useSshBlock';

const ROW =
  'align-top transition-colors hover:bg-foreground/[0.03] [&>td]:shadow-[inset_0_1px_0_hsl(var(--foreground)/0.08)]';

function Address({ address, country }: { address: string; country?: string }): React.JSX.Element {
  return (
    <>
      <span className="flex items-center gap-1.5 font-mono text-[12px]">
        {country && (
          <CountryFlag countryCode={country} className="h-2.5 w-[15px] shrink-0 rounded-[2px]" />
        )}
        {address}
      </span>
      {country && <span className="text-[11px] text-muted-foreground">{countryName(country)}</span>}
    </>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <p className={SECTION_HEADING}>{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums leading-tight">{value}</p>
      {note && <p className="text-[11px] text-muted-foreground">{note}</p>}
    </div>
  );
}

/**
 * Wrong SSH passwords on a server (T031): how many in the last day and week, the addresses behind
 * them with their country, the user names they tried, and the addresses blocked at the firewall.
 * While sshd accepts passwords a banner says so, and an Admin gets the way to turn them off. Admins
 * block an address after reading what that does, and let it back the same way; everyone else reads.
 */
export function SshAttemptsCard({
  server,
  admin,
  owner,
}: {
  server: DeployServer;
  admin: boolean;
  owner: boolean;
}): React.JSX.Element {
  const serverId = server.id;
  const queryClient = useQueryClient();
  const unblockChoice = useUnblockChoice();
  const [, setParams] = useSearchParams();
  const [unblocking, setUnblocking] = useState<string | null>(null);
  const blocker = useSshBlock(serverId);
  const busy = blocker.busy ?? unblocking;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const attempts = useQuery({
    queryKey: queryKeys.deploySshAttempts(serverId),
    queryFn: () => window.runova.deploySshGuard.attempts(serverId),
    retry: false,
    refetchInterval: 30_000,
  });
  const blocks = useQuery({
    queryKey: queryKeys.deploySshBlocks(serverId),
    queryFn: () => window.runova.deploySshGuard.blocks(serverId),
    retry: false,
    refetchInterval: 30_000,
  });
  const info = attempts.data;
  const refreshing = attempts.isFetching || blocks.isFetching;

  function refresh(): void {
    void queryClient.invalidateQueries({ queryKey: queryKeys.deploySshGuard(serverId) });
  }

  function openChecklist(): void {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set('tab', 'checklist');
        return next;
      },
      { replace: true },
    );
  }

  async function block(row: SshAttemptAddressInfo): Promise<void> {
    await blocker.block(
      row.address,
      info?.settings.blockMinutes ?? 60,
      `Guessed ${row.count} SSH ${row.count === 1 ? 'password' : 'passwords'}`,
    );
  }

  /** The ladder in Traffic settings (T034), for naming the next block's length; none on a failure. */
  async function ladder(): Promise<Ladder | undefined> {
    try {
      const status = await queryClient.fetchQuery({
        queryKey: queryKeys.deployTrafficStatus(serverId),
        queryFn: () => window.runova.deployTraffic.status(serverId),
        staleTime: 30_000,
      });
      return { steps: stepsOf(status.autoBlock), lookbackDays: lookbackOf(status.autoBlock) };
    } catch {
      return undefined;
    }
  }

  async function unblock(entry: SshBlockInfo): Promise<void> {
    // An automatic block has a count (T034): letting it in keeps it, forgiving starts it over.
    let choice: UnblockChoice | null;
    if (hasCount(entry)) {
      const known = await ladder();
      choice = await unblockChoice.ask({
        title: SSH_TEXT.unblockTitle(entry.address),
        description: SSH_TEXT.unblockBody,
        offence: entry.offence ?? 1,
        ssh: true,
        ...(known ? { ladder: known } : {}),
      });
    } else {
      const confirmed = await confirmDialog({
        title: SSH_TEXT.unblockTitle(entry.address),
        description: SSH_TEXT.unblockBody,
        confirmLabel: 'Unblock',
      });
      choice = confirmed ? 'letIn' : null;
    }
    if (!choice) return;
    setUnblocking(entry.address);
    try {
      const input = { serverId, blockId: entry.id };
      const problems =
        choice === 'forgive'
          ? await window.runova.deploySshGuard.forgive(input)
          : await window.runova.deploySshGuard.unblock(input);
      if (problems.length > 0) {
        toast.error(problems.join(' '));
        return;
      }
      toast.success(
        choice === 'forgive' ? SSH_TEXT.forgiven(entry.address) : SSH_TEXT.unblocked(entry.address),
      );
      refresh();
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setUnblocking(null);
    }
  }

  const canBlock = info !== undefined && info.firewall !== 'none' && info.firewallActive;
  const blocked = blocks.data ?? [];

  return (
    <>
      <Card
        icon={<Key />}
        title={SSH_TEXT.title}
        description={SSH_TEXT.description}
        tone={info?.passwordsAccepted && info.last24Hours > 0 ? 'destructive' : 'primary'}
        extra={
          info && info.last24Hours > 0 ? (
            <Chip tone={info.passwordsAccepted ? 'destructive' : 'neutral'}>
              {compactNumber(info.last24Hours)} today
            </Chip>
          ) : undefined
        }
        actions={
          <>
            <Button
              size="sm"
              variant="soft"
              disabled={refreshing}
              aria-label="Check again"
              onClick={refresh}
            >
              <RefreshCw className={cn(refreshing && 'motion-safe:animate-spin')} />
            </Button>
            {info && (
              <Button size="sm" variant="soft" onClick={() => setSettingsOpen(true)}>
                <Sliders /> Settings
              </Button>
            )}
          </>
        }
      >
        {attempts.isPending ? (
          <RowsSkeleton rows={3} />
        ) : attempts.isError || !info ? (
          <LoadFailure message={coreErrorMessage(attempts.error)} onRetry={refresh} />
        ) : (
          <>
            <div className={cn(CARD_BODY, 'space-y-3')}>
              {info.passwordsAccepted === true && (
                <Notice
                  size="sm"
                  tone="warning"
                  action={
                    admin ? (
                      <Button size="sm" variant="soft" onClick={openChecklist}>
                        {SSH_TEXT.turnOff}
                      </Button>
                    ) : undefined
                  }
                >
                  {SSH_TEXT.passwordsOn(server.nickname)}
                  {!admin && ` ${SSH_TEXT.passwordsOnOthers}`}
                </Notice>
              )}
              {info.readProblem && (
                <Notice size="sm" tone="destructive" role="alert">
                  {info.readProblem}
                </Notice>
              )}
              {!info.settings.enabled && <Notice size="sm">{SSH_TEXT.guardOff}</Notice>}
              {info.firewall === 'none' ? (
                <Notice size="sm">{SSH_TEXT.firewallNone}</Notice>
              ) : (
                !info.firewallActive && <Notice size="sm">{SSH_TEXT.firewallOff}</Notice>
              )}
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                <Figure
                  label="Last 24 hours"
                  value={compactNumber(info.last24Hours)}
                  note="wrong passwords"
                />
                <Figure
                  label="Last 7 days"
                  value={compactNumber(info.last7Days)}
                  note="wrong passwords"
                />
                <Figure
                  label="Flags an address"
                  value={`${info.settings.attempts} in ${minutesText(info.settings.windowMinutes)}`}
                  note={info.settings.autoBlock ? 'and blocks it by itself' : 'Auto-block is off'}
                />
              </div>
            </div>
            {info.addresses.length === 0 ? (
              <p className={cn(CARD_BODY, 'text-sm text-muted-foreground')}>
                {SSH_TEXT.noAttempts}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs" aria-label={SSH_TEXT.addressesTitle}>
                  <thead className="text-left">
                    <tr className="shadow-[inset_0_1px_0_hsl(var(--foreground)/0.08)]">
                      <th className={TABLE_HEAD}>Address</th>
                      <th className={TABLE_HEAD}>Wrong passwords</th>
                      <th className={TABLE_HEAD}>Last</th>
                      <th className={TABLE_HEAD}>
                        <span className="sr-only">Action</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {info.addresses.map((row) => (
                      <tr key={row.address} className={ROW}>
                        <td className={TABLE_CELL}>
                          <Address address={row.address} country={row.country} />
                        </td>
                        <td className={cn(TABLE_CELL, 'tabular-nums')}>
                          {compactNumber(row.count)}
                        </td>
                        <td className={cn(TABLE_CELL, 'whitespace-nowrap text-muted-foreground')}>
                          {ago(row.lastAtUnixMs)}
                        </td>
                        <td className={cn(TABLE_CELL, 'text-right')}>
                          {row.blockId !== undefined ? (
                            <Chip tone="neutral">
                              <Ban /> Blocked
                              {row.blockedUntilUnixMs !== undefined &&
                                `, ends ${fromNow(row.blockedUntilUnixMs)}`}
                            </Chip>
                          ) : admin && canBlock ? (
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={busy === row.address}
                              aria-label={`Block ${row.address}`}
                              onClick={() => void block(row)}
                            >
                              {busy === row.address ? (
                                <Spinner className="motion-safe:animate-spin" />
                              ) : (
                                <Ban />
                              )}
                              Block
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {info.users.length > 0 && (
              <div className={cn(CARD_BODY, 'space-y-2')}>
                <h4 className={SECTION_HEADING}>{SSH_TEXT.usersTitle}</h4>
                <ul className="flex flex-wrap gap-1.5" aria-label={SSH_TEXT.usersTitle}>
                  {info.users.map((user) => (
                    <li key={user.userName}>
                      <Chip tone="neutral">
                        <span className="font-mono">{user.userName}</span>
                        <span className="tabular-nums text-muted-foreground">
                          {compactNumber(user.count)}
                        </span>
                      </Chip>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        <div className={cn(CARD_BODY, 'space-y-2', blocked.length > 0 && 'pb-1')}>
          <h4 className={SECTION_HEADING}>{SSH_TEXT.blockedTitle}</h4>
          {blocks.isPending ? (
            <Skeleton className="h-8 w-full" aria-busy="true" />
          ) : blocks.isError ? (
            <p role="alert" className="text-xs text-muted-foreground">
              {coreErrorMessage(blocks.error)}
            </p>
          ) : blocked.length === 0 ? (
            <p className="text-xs text-muted-foreground">{SSH_TEXT.noBlocks}</p>
          ) : null}
        </div>
        {blocked.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs" aria-label={SSH_TEXT.blockedTitle}>
              <thead className="text-left">
                <tr>
                  <th className={TABLE_HEAD}>Address</th>
                  <th className={TABLE_HEAD}>Why</th>
                  <th className={TABLE_HEAD}>Since</th>
                  <th className={TABLE_HEAD}>Ends</th>
                  <th className={TABLE_HEAD}>
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {blocked.map((entry) => (
                  <tr key={entry.id} className={ROW}>
                    <td className={TABLE_CELL}>
                      <Address address={entry.address} country={entry.country} />
                    </td>
                    <td className={TABLE_CELL}>
                      <span className="flex items-center gap-1.5">
                        <span className="block max-w-[18rem] truncate" title={entry.reason}>
                          {entry.reason}
                        </span>
                        <OffenceChip offence={entry.offence} earlier={entry.earlier} />
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {SSH_TEXT.blockedBy(entry.automatic, entry.createdBy)},{' '}
                        {portsText(entry.ports)}
                      </span>
                    </td>
                    <td className={cn(TABLE_CELL, 'whitespace-nowrap text-muted-foreground')}>
                      {ago(entry.createdAtUnixMs)}
                    </td>
                    <td className={cn(TABLE_CELL, 'whitespace-nowrap text-muted-foreground')}>
                      {fromNow(entry.expiresAtUnixMs)}
                    </td>
                    <td className={cn(TABLE_CELL, 'text-right')}>
                      {admin && (
                        <Button
                          size="sm"
                          variant="soft"
                          disabled={busy === entry.address}
                          aria-label={`Unblock ${entry.address}`}
                          onClick={() => void unblock(entry)}
                        >
                          {busy === entry.address && (
                            <Spinner className="motion-safe:animate-spin" />
                          )}
                          Unblock
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {unblockChoice.element}
      {settingsOpen && info && (
        <SshGuardSettingsDialog
          server={server}
          settings={info.settings}
          admin={admin}
          owner={owner}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </>
  );
}

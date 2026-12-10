import { coreErrorMessage } from '@shared/coreErrors';
import { lookbackOf, stepsOf } from '@shared/deploy/blockLadder';
import type {
  AttackEventInfo,
  AttackKind,
  BlockedAddressInfo,
} from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { compactNumber, countryName } from '@shared/deploy/trafficFormat';
import { axisLabel, bucketLabel } from '@shared/deploy/trafficRanges';
import { ATTACK_KINDS, attackKindLabel } from '@shared/deploy/trafficValidation';
import { useQueryClient } from '@tanstack/react-query';
import { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CountryFlag } from '@/components/CountryFlag';
import { Ban, Shield, Sliders, Spinner } from '@/components/icons';
import { Chip, Notice, SECTION_HEADING } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useChartColors } from '@/lib/chartColors';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { OffenceChip } from '../security/blocks/OffenceChip';
import { hasCount, useUnblockChoice } from '../security/blocks/UnblockDialog';
import { ago, fromNow } from '../security/format';
import { CARD_BODY, SecurityCard as Card, TABLE_CELL, TABLE_HEAD } from '../security/SecurityCard';
import { AttackDetailsDialog } from './AttackDetailsDialog';
import { BlockDetailsDialog } from './BlockDetailsDialog';
import { useAttacks, useBlocked, useTrafficStatus } from './hooks';
import { SECURITY_TEXT } from './messages';
import { StackedColumns } from './StackedColumns';

const HOUR = 3_600_000;
/**
 * Each kind keeps its slot in the chart's categorical order, whatever is shown. Web shells (T030)
 * take the red one, trap paths (T035) the aqua one, and the firewall for requests (T041) the
 * second, three slots no other kind uses.
 */
const KIND_SLOT: Record<AttackKind, number> = {
  scan: 2,
  bruteForce: 5,
  flood: 6,
  injection: 3,
  shell: 7,
  trap: 4,
  firewall: 1,
};
const SHOWN_EVENTS = 12;

function Paths({ paths }: { paths: string[] }): React.JSX.Element {
  const [first, second, ...rest] = paths;
  return (
    <span
      className="block max-w-[18rem] truncate font-mono text-[11px] text-muted-foreground"
      title={paths.join('\n')}
    >
      {[first, second].filter(Boolean).join('  ')}
      {rest.length > 0 && ` +${rest.length}`}
    </span>
  );
}

/**
 * Attacks on the server's websites (E110 T7): scans, password guessing, floods and injection probes
 * over the last 7 days, the addresses behind the recent ones with what they tried, and the blocked
 * addresses. An Admin blocks an address after reading what that does, and lets it back the same
 * way. The colours of the kinds are identity only; every kind is also named. A row opens the
 * attack's details (E126), by a click anywhere on it or from the keyboard on its address. A blocked
 * address opens the newest attack from it the same way, or the block alone when none is kept.
 */
export const SecurityCard = forwardRef<
  HTMLDivElement,
  {
    serverId: string;
    siteId: string | null;
    admin: boolean;
    detectionOn: boolean;
    timeZone: string;
    /** Site ids to the first domain, for naming them. */
    siteNames: ReadonlyMap<string, string>;
    onOpenSettings?: () => void;
    /** Opens the newest attack of this kind once the list is in, as an alert asked (T030). */
    openKind?: AttackKind;
  }
>(function SecurityCard(
  { serverId, siteId, admin, detectionOn, timeZone, siteNames, onOpenSettings, openKind },
  ref,
) {
  const queryClient = useQueryClient();
  const { categorical } = useChartColors();
  const attacks = useAttacks(serverId, siteId);
  const blocked = useBlocked(serverId);
  const status = useTrafficStatus(serverId);
  const unblockChoice = useUnblockChoice();
  const [busy, setBusy] = useState<string | null>(null);
  /** The attack open in full, and the list Previous and Next walk: the attacks or the blocks. */
  const [opened, setOpened] = useState<{
    event: AttackEventInfo;
    from: 'attacks' | 'blocks';
  } | null>(null);
  const [openedBlock, setOpenedBlock] = useState<number | null>(null);
  const summary = attacks.data;
  // The core keeps everything-together rows under the site id `*`.
  const siteName = (id: string | undefined) =>
    id && id !== '*' ? (siteNames.get(id) ?? id) : 'every site';
  const siteDomain = (id: string | undefined) =>
    id && id !== '*' ? (siteNames.get(id) ?? null) : null;

  const chart = useMemo(() => {
    const series = summary?.series ?? [];
    const step = series.length > 1 ? series[1].startUnixMs - series[0].startUnixMs : HOUR;
    return {
      granularity: step <= HOUR ? ('hour' as const) : ('day' as const),
      times: series.map((point) => point.startUnixMs),
      columns: series.map((point) => ATTACK_KINDS.map((kind) => point[kind.value] ?? 0)),
      // An older core sends no shell, trap or firewall count.
      any: series.some(
        (point) =>
          point.scan +
            point.bruteForce +
            point.flood +
            point.injection +
            (point.shell ?? 0) +
            (point.trap ?? 0) +
            (point.firewall ?? 0) >
          0,
      ),
    };
  }, [summary]);
  const kinds = ATTACK_KINDS.map((kind) => ({
    key: kind.value,
    label: kind.label,
    color: categorical[KIND_SLOT[kind.value]],
  }));

  function refresh(): void {
    void queryClient.invalidateQueries({ queryKey: queryKeys.deployTraffic(serverId) });
  }

  async function block(event: AttackEventInfo): Promise<void> {
    const confirmed = await confirmDialog({
      title: SECURITY_TEXT.blockTitle(event.address),
      description: SECURITY_TEXT.blockPreview(event.address),
      confirmLabel: SECURITY_TEXT.block,
      variant: 'destructive',
    });
    if (!confirmed) return;
    setBusy(event.address);
    try {
      const result = await window.runova.deployTraffic.block({
        serverId,
        network: event.address,
        reason: `${attackKindLabel(event.kind)} on ${siteName(event.siteId)}`,
        ...(event.siteId && event.siteId !== '*' ? { siteId: event.siteId } : {}),
      });
      if (result.problems.length > 0) {
        toast.error(result.problems.join(' '));
        return;
      }
      toast.success(SECURITY_TEXT.blockedToast(event.address));
      refresh();
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function unblock(entry: BlockedAddressInfo): Promise<void> {
    // An automatic block has a count (T034): letting it in keeps it, forgiving starts it over.
    const autoBlock = status.data?.autoBlock;
    const choice = hasCount(entry)
      ? await unblockChoice.ask({
          title: SECURITY_TEXT.unblockTitle(entry.network),
          description: SECURITY_TEXT.unblockBody,
          offence: entry.offence ?? 1,
          ...(autoBlock
            ? { ladder: { steps: stepsOf(autoBlock), lookbackDays: lookbackOf(autoBlock) } }
            : {}),
        })
      : (await confirmDialog({
            title: SECURITY_TEXT.unblockTitle(entry.network),
            description: SECURITY_TEXT.unblockBody,
            confirmLabel: SECURITY_TEXT.unblock,
          }))
        ? 'letIn'
        : null;
    if (!choice) return;
    setBusy(entry.network);
    try {
      const input = { serverId, blockId: entry.id };
      if (choice === 'forgive') await window.runova.deployTraffic.forgive(input);
      else await window.runova.deployTraffic.unblock(input);
      toast.success(
        choice === 'forgive'
          ? SECURITY_TEXT.forgivenToast(entry.network)
          : SECURITY_TEXT.unblockedToast(entry.network),
      );
      refresh();
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  const events = summary?.events ?? [];
  const shown = events.slice(0, SHOWN_EVENTS);
  // Once per alert: closing the attack it opened leaves the card as it is. The list on screen can
  // be from before the attack arrived, so this waits for one of the kind to show up.
  const autoOpened = useRef<AttackKind | null>(null);
  useEffect(() => {
    if (!openKind) {
      autoOpened.current = null;
      return;
    }
    if (autoOpened.current === openKind || !summary) return;
    const newest = summary.events
      .filter((event) => event.kind === openKind)
      .sort((a, b) => b.lastSeenAtUnixMs - a.lastSeenAtUnixMs)[0];
    if (!newest) return;
    autoOpened.current = openKind;
    setOpened({ event: newest, from: 'attacks' });
  }, [openKind, summary]);
  const blocks = blocked.data ?? [];
  const blockAttacks = blocks.flatMap((entry) => (entry.attack ? [entry.attack] : []));
  // Gone once it is unblocked, which closes its dialog.
  const shownBlock = openedBlock === null ? null : blocks.find((entry) => entry.id === openedBlock);

  function openBlock(entry: BlockedAddressInfo): void {
    if (entry.attack) setOpened({ event: entry.attack, from: 'blocks' });
    else setOpenedBlock(entry.id);
  }
  return (
    <div ref={ref} id="traffic-security" className="scroll-mt-4">
      <Card
        icon={<Shield />}
        title={SECURITY_TEXT.title}
        description={SECURITY_TEXT.description}
        tone={events.length > 0 ? 'destructive' : 'primary'}
        extra={
          summary && summary.addresses > 0 ? (
            <Chip tone="destructive">
              {summary.addresses} {summary.addresses === 1 ? 'address' : 'addresses'}
            </Chip>
          ) : undefined
        }
        actions={
          admin && onOpenSettings ? (
            <Button size="sm" variant="soft" onClick={onOpenSettings}>
              <Sliders /> {SECURITY_TEXT.settings}
            </Button>
          ) : undefined
        }
      >
        <div className={cn(CARD_BODY, 'space-y-4')}>
          {!detectionOn && (
            <Notice size="sm" tone="warning">
              {SECURITY_TEXT.detectionOff}
            </Notice>
          )}
          {attacks.isPending ? (
            <Skeleton className="h-28 w-full" aria-busy="true" />
          ) : attacks.isError ? (
            <p role="alert" className="text-sm text-muted-foreground">
              {coreErrorMessage(attacks.error)}
            </p>
          ) : chart.any ? (
            <StackedColumns
              title="Attacks over the last 7 days"
              times={chart.times}
              columns={chart.columns}
              series={kinds}
              formatValue={compactNumber}
              bucketLabel={(at) => bucketLabel(at, chart.granularity, timeZone)}
              axisLabel={(at) => axisLabel(at, chart.granularity, timeZone)}
              height={96}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{SECURITY_TEXT.noAttacks}</p>
          )}
        </div>
        {events.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs" aria-label={SECURITY_TEXT.openAttacks}>
              <thead className="text-left">
                <tr className="shadow-[inset_0_1px_0_hsl(var(--foreground)/0.08)]">
                  <th className={TABLE_HEAD}>Address</th>
                  <th className={TABLE_HEAD}>What</th>
                  <th className={TABLE_HEAD}>Requests</th>
                  <th className={TABLE_HEAD}>Seen</th>
                  <th className={TABLE_HEAD}>Tried</th>
                  <th className={TABLE_HEAD}>
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((event) => (
                  <tr
                    key={event.id}
                    onClick={() => setOpened({ event, from: 'attacks' })}
                    className="cursor-pointer align-top transition-colors hover:bg-foreground/[0.03] [&>td]:shadow-[inset_0_1px_0_hsl(var(--foreground)/0.08)]"
                  >
                    <td className={TABLE_CELL}>
                      <button
                        type="button"
                        aria-label={SECURITY_TEXT.showDetails(event.address)}
                        onClick={(click) => {
                          click.stopPropagation();
                          setOpened({ event, from: 'attacks' });
                        }}
                        className="-mx-1 flex cursor-pointer items-center gap-1.5 rounded px-1 font-mono text-[12px] underline-offset-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {event.country && (
                          <CountryFlag
                            countryCode={event.country}
                            className="h-2.5 w-[15px] shrink-0 rounded-[2px]"
                          />
                        )}
                        {event.address}
                      </button>
                      {event.country && (
                        <span className="text-[11px] text-muted-foreground">
                          {countryName(event.country)}
                        </span>
                      )}
                    </td>
                    <td className={TABLE_CELL}>
                      <span className="flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 shrink-0 rounded-[2px]"
                          style={{ backgroundColor: categorical[KIND_SLOT[event.kind]] }}
                        />
                        {attackKindLabel(event.kind)}
                      </span>
                      {!siteId && (
                        <span className="text-[11px] text-muted-foreground">
                          on {siteName(event.siteId)}
                        </span>
                      )}
                    </td>
                    <td className={cn(TABLE_CELL, 'tabular-nums')}>{compactNumber(event.count)}</td>
                    <td className={cn(TABLE_CELL, 'whitespace-nowrap text-muted-foreground')}>
                      {ago(event.lastSeenAtUnixMs)}
                      <span className="block text-[11px]">
                        first {ago(event.firstSeenAtUnixMs)}
                      </span>
                    </td>
                    <td className={TABLE_CELL}>
                      <Paths paths={event.samplePaths} />
                    </td>
                    <td className={cn(TABLE_CELL, 'text-right')}>
                      {event.blocked ? (
                        <Chip tone="neutral">
                          <Ban /> {SECURITY_TEXT.blocked}
                        </Chip>
                      ) : admin ? (
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={busy === event.address}
                          aria-label={`Block ${event.address}`}
                          onClick={(click) => {
                            click.stopPropagation();
                            void block(event);
                          }}
                        >
                          {busy === event.address ? (
                            <Spinner className="motion-safe:animate-spin" />
                          ) : (
                            <Ban />
                          )}
                          {SECURITY_TEXT.block}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className={cn(CARD_BODY, 'space-y-2', blocks.length > 0 && 'pb-1')}>
          <h4 className={SECTION_HEADING}>{SECURITY_TEXT.blockedTitle}</h4>
          {blocked.isPending ? (
            <Skeleton className="h-8 w-full" />
          ) : blocks.length === 0 ? (
            <p className="text-xs text-muted-foreground">{SECURITY_TEXT.noneBlocked}</p>
          ) : null}
        </div>
        {blocks.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs" aria-label={SECURITY_TEXT.blockedTitle}>
              <thead className="text-left">
                <tr>
                  <th className={TABLE_HEAD}>{SECURITY_TEXT.blockHeads.address}</th>
                  <th className={TABLE_HEAD}>{SECURITY_TEXT.blockHeads.why}</th>
                  <th className={TABLE_HEAD}>{SECURITY_TEXT.blockHeads.since}</th>
                  <th className={TABLE_HEAD}>{SECURITY_TEXT.blockHeads.ends}</th>
                  <th className={TABLE_HEAD}>
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {blocks.map((entry) => (
                  <tr
                    key={entry.id}
                    onClick={() => openBlock(entry)}
                    className="cursor-pointer align-top transition-colors hover:bg-foreground/[0.03] [&>td]:shadow-[inset_0_1px_0_hsl(var(--foreground)/0.08)]"
                  >
                    <td className={TABLE_CELL}>
                      <button
                        type="button"
                        aria-label={SECURITY_TEXT.showDetails(entry.network)}
                        onClick={(click) => {
                          click.stopPropagation();
                          openBlock(entry);
                        }}
                        className="-mx-1 flex cursor-pointer items-center gap-1.5 rounded px-1 font-mono text-[12px] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {entry.country && (
                          <CountryFlag
                            countryCode={entry.country}
                            className="h-2.5 w-[15px] shrink-0 rounded-[2px]"
                          />
                        )}
                        {entry.network}
                      </button>
                      {entry.country && (
                        <span className="text-[11px] text-muted-foreground">
                          {countryName(entry.country)}
                        </span>
                      )}
                    </td>
                    <td className={TABLE_CELL}>
                      <span className="flex items-center gap-1.5">
                        <span className="block max-w-[18rem] truncate" title={entry.reason}>
                          {entry.reason}
                        </span>
                        <OffenceChip offence={entry.offence} earlier={entry.earlier} />
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {SECURITY_TEXT.blockedBy(entry.automatic, entry.createdBy)}
                      </span>
                    </td>
                    <td className={cn(TABLE_CELL, 'whitespace-nowrap text-muted-foreground')}>
                      {ago(entry.createdAtUnixMs)}
                    </td>
                    <td className={cn(TABLE_CELL, 'whitespace-nowrap text-muted-foreground')}>
                      {entry.expiresAtUnixMs
                        ? fromNow(entry.expiresAtUnixMs)
                        : SECURITY_TEXT.forGood}
                    </td>
                    <td className={cn(TABLE_CELL, 'text-right')}>
                      {admin && (
                        <Button
                          size="sm"
                          variant="soft"
                          disabled={busy === entry.network}
                          aria-label={`Unblock ${entry.network}`}
                          onClick={(click) => {
                            click.stopPropagation();
                            void unblock(entry);
                          }}
                        >
                          {busy === entry.network && (
                            <Spinner className="motion-safe:animate-spin" />
                          )}
                          {SECURITY_TEXT.unblock}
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
      {opened && (
        <AttackDetailsDialog
          serverId={serverId}
          events={opened.from === 'blocks' ? blockAttacks : shown}
          initial={opened.event}
          admin={admin}
          timeZone={timeZone}
          kindColour={(kind) => categorical[KIND_SLOT[kind]]}
          siteName={siteName}
          siteDomain={siteDomain}
          blocks={blocks}
          busy={busy}
          onBlock={block}
          onUnblock={unblock}
          onClose={() => setOpened(null)}
        />
      )}
      {shownBlock && (
        <BlockDetailsDialog
          entry={shownBlock}
          admin={admin}
          busy={busy}
          siteName={siteName}
          onUnblock={unblock}
          onClose={() => setOpenedBlock(null)}
        />
      )}
    </div>
  );
});

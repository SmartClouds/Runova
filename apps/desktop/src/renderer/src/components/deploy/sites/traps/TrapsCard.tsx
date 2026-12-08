import { coreErrorMessage } from '@shared/coreErrors';
import type {
  TrapInfo,
  TrapsInfo,
} from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { countryName } from '@shared/deploy/trafficFormat';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { CountryFlag } from '@/components/CountryFlag';
import { Ban, Crosshair, Plus, RefreshCw, Spinner, Trash2, Wand2 } from '@/components/icons';
import { Chip, Notice, SECTION_HEADING } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { ago, hasRole } from '../../security/format';
import {
  CARD_BODY,
  SecurityCard as Card,
  LoadFailure,
  RowsSkeleton,
} from '../../security/SecurityCard';
import { useTraps } from '../../traffic/hooks';
import { AddTrapDialog } from './AddTrapDialog';
import { TRAPS_TEXT } from './text';

const ROW =
  'flex items-center gap-3 px-4 py-2.5 [&+&]:shadow-[inset_0_1px_0_hsl(var(--foreground)/0.08)]';

function TrapRow({
  trap,
  admin,
  removing,
  onRemove,
}: {
  trap: TrapInfo;
  admin: boolean;
  removing: boolean;
  onRemove: () => void;
}): React.JSX.Element {
  return (
    <li className={ROW}>
      <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={trap.path}>
        {trap.path}
      </span>
      <SimpleTooltip label={trap.prefix ? TRAPS_TEXT.prefixTip : TRAPS_TEXT.exactTip}>
        <Chip tone="neutral">{trap.prefix ? TRAPS_TEXT.prefix : TRAPS_TEXT.exact}</Chip>
      </SimpleTooltip>
      {trap.caught > 0 && trap.lastCaughtAtUnixMs !== undefined ? (
        <SimpleTooltip label={TRAPS_TEXT.caughtTip(trap.caught, ago(trap.lastCaughtAtUnixMs))}>
          <Chip tone="warning">{TRAPS_TEXT.caught(trap.caught)}</Chip>
        </SimpleTooltip>
      ) : (
        <span className="w-20 text-right text-[11px] text-muted-foreground">
          {TRAPS_TEXT.nothingYet}
        </span>
      )}
      {admin && (
        <SimpleTooltip label={TRAPS_TEXT.remove(trap.path)}>
          <Button
            size="sm"
            variant="ghost"
            aria-label={TRAPS_TEXT.remove(trap.path)}
            disabled={removing}
            onClick={onRemove}
          >
            {removing ? <Spinner /> : <Trash2 />}
          </Button>
        </SimpleTooltip>
      )}
    </li>
  );
}

/**
 * A site's trap paths (T035), in its Security tab: the traps with what each caught, the addresses
 * caught lately, and for Admins adding one (checked against last week's real visitors), adding the
 * suggested ones for the site's kind, and removing one. Traps live in the core's log reading, not
 * in nginx, so they work at once and need no Save or Apply.
 */
export function TrapsCard({
  serverId,
  siteId,
}: {
  serverId: string;
  siteId: string;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const key = queryKeys.deployTrafficTraps(serverId, siteId);
  const [adding, setAdding] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [removing, setRemoving] = useState<number | null>(null);
  const access = useQuery({
    queryKey: queryKeys.deployAccess(serverId),
    queryFn: () => window.runova.deploy.access(serverId),
    retry: false,
    staleTime: 30_000,
  });
  const roles = access.data?.state === 'signed-in' ? access.data.user?.roles : undefined;
  const admin = hasRole(roles, 'admin');
  const traps = useTraps(serverId, siteId);
  const info = traps.data;

  function update(next: TrapsInfo): void {
    queryClient.setQueryData(key, next);
  }

  async function addSuggested(): Promise<void> {
    setSuggesting(true);
    try {
      const before = info?.traps.length ?? 0;
      const result = await window.runova.deployTraffic.addSuggestedTraps({ serverId, siteId });
      if (result.problems.length > 0 || !result.traps) {
        toast.error(result.problems.join(' '));
        return;
      }
      update(result.traps);
      const added = result.traps.traps.length - before;
      if (added > 0) toast.success(TRAPS_TEXT.added(added));
      else toast.warning(TRAPS_TEXT.addedNone);
      for (const skipped of result.skipped ?? []) {
        toast.warning(TRAPS_TEXT.skipped(skipped.path, skipped.reason));
      }
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setSuggesting(false);
    }
  }

  async function remove(trap: TrapInfo): Promise<void> {
    setRemoving(trap.id);
    try {
      const result = await window.runova.deployTraffic.removeTrap({
        serverId,
        siteId,
        trapId: trap.id,
      });
      if (result.problems.length > 0 || !result.traps) {
        toast.error(result.problems.join(' '));
        void traps.refetch();
        return;
      }
      update(result.traps);
      toast.success(TRAPS_TEXT.removed(trap.path));
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setRemoving(null);
    }
  }

  const full = info !== undefined && info.traps.length >= info.maxTraps;
  const caught = info?.addressesCaught ?? 0;

  return (
    <>
      <Card
        aria-label={TRAPS_TEXT.title}
        icon={<Crosshair />}
        title={TRAPS_TEXT.title}
        description={TRAPS_TEXT.description}
        tone="primary"
        extra={
          info ? (
            caught > 0 ? (
              <Chip tone="warning">{TRAPS_TEXT.addressesCaught(caught)}</Chip>
            ) : (
              <Chip tone="neutral">{TRAPS_TEXT.nothingCaught}</Chip>
            )
          ) : undefined
        }
        actions={
          <>
            <Button
              size="sm"
              variant="soft"
              disabled={traps.isFetching}
              aria-label="Read again"
              onClick={() => void traps.refetch()}
            >
              <RefreshCw className={cn(traps.isFetching && 'motion-safe:animate-spin')} />
            </Button>
            {admin && info && (
              <SimpleTooltip label={full ? TRAPS_TEXT.limit(info.maxTraps) : TRAPS_TEXT.add}>
                <Button size="sm" disabled={full} onClick={() => setAdding(true)}>
                  <Plus /> {TRAPS_TEXT.add}
                </Button>
              </SimpleTooltip>
            )}
          </>
        }
      >
        {traps.isPending ? (
          <RowsSkeleton rows={2} />
        ) : traps.isError || !info ? (
          <LoadFailure
            message={coreErrorMessage(traps.error)}
            onRetry={() => void traps.refetch()}
          />
        ) : (
          <>
            {!info.detectionOn && (
              <div className={CARD_BODY}>
                <Notice tone="warning">{TRAPS_TEXT.detectionOff}</Notice>
              </div>
            )}
            {info.traps.length === 0 ? (
              <p className={cn(CARD_BODY, 'text-sm text-muted-foreground')}>{TRAPS_TEXT.none}</p>
            ) : (
              <ul aria-label={TRAPS_TEXT.traps} className="border-t border-foreground/[0.08]">
                {info.traps.map((trap) => (
                  <TrapRow
                    key={trap.id}
                    trap={trap}
                    admin={admin}
                    removing={removing === trap.id}
                    onRemove={() => void remove(trap)}
                  />
                ))}
              </ul>
            )}
            {info.suggested.length > 0 && (
              <div className={cn(CARD_BODY, 'space-y-2')}>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className={SECTION_HEADING}>{TRAPS_TEXT.suggested}</p>
                    <p className="text-[11px] text-muted-foreground">{TRAPS_TEXT.suggestedHint}</p>
                  </div>
                  {admin && (
                    <Button
                      size="sm"
                      variant="soft"
                      disabled={suggesting || full}
                      onClick={() => void addSuggested()}
                    >
                      {suggesting ? <Spinner /> : <Wand2 />} {TRAPS_TEXT.addSuggested}
                    </Button>
                  )}
                </div>
                <ul aria-label={TRAPS_TEXT.suggested} className="space-y-1">
                  {info.suggested.map((suggestion) => (
                    <li
                      key={`${suggestion.path}:${suggestion.prefix}`}
                      className="flex items-baseline gap-2 text-xs"
                    >
                      <span className="shrink-0 font-mono text-foreground">{suggestion.path}</span>
                      {suggestion.prefix && (
                        <span className="shrink-0 text-muted-foreground">{TRAPS_TEXT.prefix}</span>
                      )}
                      <span
                        className="min-w-0 truncate text-muted-foreground"
                        title={suggestion.why}
                      >
                        {suggestion.why}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {info.recent.length > 0 && (
              <div className={cn(CARD_BODY, 'space-y-2')}>
                <p className={SECTION_HEADING}>{TRAPS_TEXT.recent}</p>
                <ul aria-label={TRAPS_TEXT.recent} className="space-y-1.5">
                  {info.recent.map((entry) => (
                    <li key={entry.attackId} className="flex items-center gap-2 text-xs">
                      {entry.country && (
                        <CountryFlag
                          countryCode={entry.country}
                          className="h-2.5 w-[15px] shrink-0 rounded-[2px]"
                        />
                      )}
                      <span className="font-mono text-[12px] text-foreground">{entry.address}</span>
                      {entry.country && (
                        <span className="text-[11px] text-muted-foreground">
                          {countryName(entry.country)}
                        </span>
                      )}
                      <span
                        className="min-w-0 flex-1 truncate font-mono text-muted-foreground"
                        title={entry.path}
                      >
                        {entry.path}
                      </span>
                      {entry.blocked && (
                        <Chip tone="destructive">
                          <Ban className="h-3 w-3" /> {TRAPS_TEXT.blocked}
                        </Chip>
                      )}
                      <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                        {ago(entry.atUnixMs)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </Card>
      {adding && (
        <AddTrapDialog
          serverId={serverId}
          siteId={siteId}
          onClose={() => setAdding(false)}
          onDone={(next) => {
            update(next);
            setAdding(false);
          }}
        />
      )}
    </>
  );
}

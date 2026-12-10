import { coreErrorMessage } from '@shared/coreErrors';
import type {
  SiteFirewallExclusion,
  SiteFirewallMode,
  WafFindingGroup,
  WafFindings,
} from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { covers, exclusionWords } from '@shared/deploy/wafExclusions';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { RefreshCw, Shield, Spinner, Trash2 } from '@/components/icons';
import { Chip, Notice } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { queryKeys } from '@/lib/queryKeys';
import { useFinishedOnce, useFollowedJob } from '@/stores/deployFollowedJobStore';
import { JobLogDialog } from '../../overview/JobLogDialog';
import { ago } from '../../security/format';
import { ChoiceCards, FieldError, Section } from '../fields';
import type { SiteTabProps } from '../tabTypes';
import { AllowDialog } from './AllowDialog';
import { WAF_TEXT } from './text';

const ROW = 'px-3 py-2.5 [&+&]:shadow-[inset_0_1px_0_hsl(var(--foreground)/0.08)]';
const LIST = 'overflow-hidden rounded-lg bg-background/40 ring-1 ring-inset ring-foreground/[0.08]';

function useWafStatus(serverId: string) {
  return useQuery({
    queryKey: queryKeys.deployWaf(serverId),
    queryFn: () => window.runova.deploySites.wafStatus(serverId),
    retry: false,
  });
}

function useWafFindings(serverId: string, siteId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.deployWafFindings(serverId, siteId ?? ''),
    queryFn: () => window.runova.deploySites.wafFindings(serverId, siteId ?? ''),
    enabled: enabled && siteId !== undefined,
    retry: false,
  });
}

function FindingRow({
  group,
  allowed,
  canAllow,
  onAllow,
}: {
  group: WafFindingGroup;
  /** An exclusion in the draft already lets these requests through. */
  allowed: boolean;
  canAllow: boolean;
  onAllow: () => void;
}): React.JSX.Element {
  return (
    <li className={ROW}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-w-0 items-center gap-2">
            <Chip tone="neutral" className="font-mono">
              {group.ruleId}
            </Chip>
            <span className="min-w-0 truncate font-mono text-[13px]" title={group.path}>
              {group.path}
            </span>
          </div>
          <p className="text-xs text-foreground">{group.message}</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            <span>{WAF_TEXT.groupCounts(group.requests, group.addresses)}</span>
            <span>{ago(group.lastSeenAtUnixMs)}</span>
            {group.normalLooking > 0 && (
              <SimpleTooltip label={WAF_TEXT.normalLookingTip}>
                <Chip tone="warning">{WAF_TEXT.normalLooking(group.normalLooking)}</Chip>
              </SimpleTooltip>
            )}
          </div>
          {group.example && (
            <p className="truncate text-[11px] text-muted-foreground" title={group.example}>
              {WAF_TEXT.example}{' '}
              <span className="font-mono text-foreground/80">{group.example}</span>
            </p>
          )}
        </div>
        {allowed ? (
          <SimpleTooltip label={WAF_TEXT.allowedTip}>
            <Chip tone="success">{WAF_TEXT.allowed}</Chip>
          </SimpleTooltip>
        ) : (
          canAllow && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={WAF_TEXT.allowLabel(group.ruleId, group.path)}
              onClick={onAllow}
            >
              {WAF_TEXT.allow}
            </Button>
          )
        )}
      </div>
    </li>
  );
}

function Findings({
  query,
  exclusions,
  canAllow,
  onAllow,
}: {
  query: ReturnType<typeof useWafFindings>;
  exclusions: readonly SiteFirewallExclusion[];
  canAllow: boolean;
  onAllow: (group: WafFindingGroup) => void;
}): React.JSX.Element {
  if (query.isPending) {
    return (
      <div className="space-y-2" aria-busy="true">
        <Skeleton className="h-3 w-48" />
        <Skeleton className="h-14 w-full rounded-lg" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <Notice size="sm" tone="destructive">
        {WAF_TEXT.findingsFailed} {coreErrorMessage(query.error)}
      </Notice>
    );
  }
  const found: WafFindings = query.data;
  return (
    <div className="space-y-2">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="text-sm font-medium">{WAF_TEXT.findingsTitle}</p>
          <p className="text-xs text-muted-foreground">
            {found.detections > 0
              ? WAF_TEXT.findingsSummary(found.detections, found.normalLooking)
              : WAF_TEXT.noFindings}
            {found.refused > 0 && ` ${WAF_TEXT.refused(found.refused)}`}
          </p>
        </div>
        <SimpleTooltip label={WAF_TEXT.readAgain}>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={WAF_TEXT.readAgain}
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {query.isFetching ? <Spinner /> : <RefreshCw />}
          </Button>
        </SimpleTooltip>
      </div>
      {found.groups.length > 0 && (
        <ul aria-label={WAF_TEXT.findingsTitle} className={LIST}>
          {found.groups.map((group) => (
            <FindingRow
              key={`${group.ruleId}:${group.path}`}
              group={group}
              allowed={exclusions.some((exclusion) => covers(exclusion, group.ruleId, group.path))}
              canAllow={canAllow}
              onAllow={() => onAllow(group)}
            />
          ))}
        </ul>
      )}
      <p className="text-[11px] text-muted-foreground">{WAF_TEXT.findingsHint}</p>
    </div>
  );
}

function BlockWarning({
  found,
  onKeep,
  onSwitch,
}: {
  found: WafFindings;
  onKeep: () => void;
  onSwitch: () => void;
}): React.JSX.Element {
  return (
    <Dialog open onOpenChange={(open) => !open && onKeep()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{WAF_TEXT.blockTitle}</DialogTitle>
          <DialogDescription>
            {WAF_TEXT.blockBody(found.normalLooking, found.detections)}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onKeep}>
            {WAF_TEXT.keepDetect}
          </Button>
          <Button type="button" variant="destructive" onClick={onSwitch}>
            {WAF_TEXT.switchBlock}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The firewall for requests of one site (T041), in its Security tab: installing it on the server
 * when it is not there yet, the mode (Off, Detect only, Block, where Block opens only once Detect
 * only was saved), the paranoia level, what Detect only would have refused with "Allow this here"
 * for each, and the site's exclusions. Mode, level and exclusions are part of the site's draft and
 * go live with Save and Apply; switching to Block warns first when visitors who look normal
 * tripped it lately.
 */
export function WafSection({
  draft,
  set,
  error,
  readOnly,
  serverId,
  siteId,
  savedMode,
}: SiteTabProps & {
  serverId: string;
  /** Undefined for a site not saved yet, which has nothing found. */
  siteId?: string;
  /** The mode the site is saved with, which decides whether Block may be picked. */
  savedMode: SiteFirewallMode;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const status = useWafStatus(serverId);
  const installed = status.data?.installed === true;
  const findings = useWafFindings(serverId, siteId, installed && savedMode !== 'off');
  const [installJob, setInstallJob] = useFollowedJob(serverId, 'waf');
  const installFinished = useFinishedOnce(serverId, () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.deployWaf(serverId) });
  });
  const [installing, setInstalling] = useState(false);
  const [allowing, setAllowing] = useState<WafFindingGroup | null>(null);
  const [warning, setWarning] = useState(false);

  async function install(): Promise<void> {
    setInstalling(true);
    try {
      setInstallJob(await window.runova.deploySites.installWaf(serverId));
    } catch (failure) {
      toast.error(coreErrorMessage(failure));
    } finally {
      setInstalling(false);
    }
  }

  function chooseMode(mode: SiteFirewallMode): void {
    if (mode === 'block' && (findings.data?.normalLooking ?? 0) > 0) {
      setWarning(true);
      return;
    }
    set({ firewallMode: mode });
  }

  function add(exclusion: SiteFirewallExclusion): void {
    set({ firewallExclusions: [...draft.firewallExclusions, exclusion] });
    setAllowing(null);
    toast.success(WAF_TEXT.added);
  }

  const modes = WAF_TEXT.modes.map((mode) =>
    mode.value === 'block' ? { ...mode, disabled: savedMode === 'off' } : mode,
  );

  return (
    <Section title={WAF_TEXT.title} description={WAF_TEXT.description}>
      {status.isPending ? (
        <Skeleton className="h-16 w-full rounded-xl" aria-busy="true" />
      ) : status.isError ? (
        <Notice size="sm" tone="destructive">
          {coreErrorMessage(status.error)}
        </Notice>
      ) : !installed ? (
        <Notice
          size="sm"
          tone="primary"
          icon={Shield}
          action={
            !readOnly && status.data.possible ? (
              <Button type="button" size="sm" disabled={installing} onClick={() => void install()}>
                {installing ? <Spinner /> : null}
                {installing ? WAF_TEXT.installing : WAF_TEXT.install}
              </Button>
            ) : undefined
          }
        >
          {status.data.possible ? WAF_TEXT.notInstalled : status.data.problem}
        </Notice>
      ) : (
        <div className="space-y-4">
          {status.data.ruleSet && (
            <Chip tone="success" dot>
              {WAF_TEXT.ruleSet(status.data.ruleSet)}
            </Chip>
          )}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">{WAF_TEXT.modeLabel}</p>
            <ChoiceCards
              label={WAF_TEXT.modeLabel}
              options={modes}
              value={draft.firewallMode}
              onChange={chooseMode}
              disabled={readOnly}
              className="sm:grid-cols-3"
            />
            {savedMode === 'off' && (
              <p className="text-xs text-muted-foreground">{WAF_TEXT.blockFirst}</p>
            )}
            <FieldError message={error('firewall.mode')} />
          </div>
          {draft.firewallMode !== 'off' && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">{WAF_TEXT.paranoiaLabel}</p>
              <ChoiceCards
                label={WAF_TEXT.paranoiaLabel}
                options={WAF_TEXT.paranoia}
                value={String(draft.firewallParanoia) as '1' | '2'}
                onChange={(level) => set({ firewallParanoia: level === '2' ? 2 : 1 })}
                disabled={readOnly}
                className="sm:grid-cols-2"
              />
              <FieldError message={error('firewall.paranoia')} />
            </div>
          )}
          {savedMode === 'off' ? (
            <p className="text-xs text-muted-foreground">{WAF_TEXT.findingsOff}</p>
          ) : (
            <Findings
              query={findings}
              exclusions={draft.firewallExclusions}
              canAllow={!readOnly}
              onAllow={setAllowing}
            />
          )}
          {draft.firewallExclusions.length > 0 && (
            <div className="space-y-2">
              <div className="space-y-0.5">
                <p className="text-sm font-medium">{WAF_TEXT.exclusionsTitle}</p>
                <p className="text-xs text-muted-foreground">{WAF_TEXT.exclusionsHint}</p>
              </div>
              <ul aria-label={WAF_TEXT.exclusionsTitle} className={LIST}>
                {draft.firewallExclusions.map((exclusion, index) => {
                  const words = exclusionWords(exclusion);
                  return (
                    <li key={`${exclusion.ruleId ?? ''}:${exclusion.path ?? ''}`} className={ROW}>
                      <div className="flex items-center gap-3">
                        <span className="min-w-0 flex-1 text-[13px]">{words}</span>
                        {!readOnly && (
                          <SimpleTooltip label={WAF_TEXT.remove(words)}>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              aria-label={WAF_TEXT.remove(words)}
                              onClick={() =>
                                set({
                                  firewallExclusions: draft.firewallExclusions.filter(
                                    (_, at) => at !== index,
                                  ),
                                })
                              }
                            >
                              <Trash2 />
                            </Button>
                          </SimpleTooltip>
                        )}
                      </div>
                      <FieldError message={error(`firewall.exclusions[${index}]`)} />
                    </li>
                  );
                })}
              </ul>
              <FieldError message={error('firewall.exclusions')} />
            </div>
          )}
        </div>
      )}
      {allowing && (
        <AllowDialog
          group={allowing}
          exclusions={draft.firewallExclusions}
          onClose={() => setAllowing(null)}
          onAdd={add}
        />
      )}
      {warning && findings.data && (
        <BlockWarning
          found={findings.data}
          onKeep={() => setWarning(false)}
          onSwitch={() => {
            setWarning(false);
            set({ firewallMode: 'block' });
          }}
        />
      )}
      <JobLogDialog
        serverId={serverId}
        job={installJob}
        canCancel={!readOnly}
        onClose={() => setInstallJob(null)}
        onFinished={installFinished}
      />
    </Section>
  );
}

import type { GithubSpendOverview, GithubSpendPeriod } from '@shared/apiTypes';
import { useQuery } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'framer-motion';
import { useId, useMemo, useState } from 'react';
import { ChevronDown, RefreshCw, Users } from '@/components/icons';
import { Chip, Notice, PillTabs, Problem, SectionCardHeader } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { useLastGoodData } from '@/hooks/useLastGoodData';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { AccountSpendDialog } from './AccountSpendDialog';
import { AccountSpendTile } from './AccountSpendTile';
import { currentPeriod, formatUsd, periodLabel, previousPeriod } from './spendFormat';

const COLLAPSED_KEY = 'runova:github-spend-collapsed';
const TILE_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-2.5';

type Month = 'this' | 'last';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    // Storage blocked: the card simply opens unfolded next time.
  }
}

function LoadingTiles(): React.JSX.Element {
  return (
    <div data-testid="spend-loading" aria-busy="true" className={TILE_GRID}>
      {[0, 1, 2].map((index) => (
        <div
          key={index}
          className="space-y-3 rounded-2xl bg-foreground/[0.03] p-3.5 ring-1 ring-inset ring-foreground/[0.07]"
        >
          <div className="flex items-center gap-2.5">
            <Skeleton className="h-8 w-8 rounded-lg" />
            <Skeleton className="h-4 w-24" />
          </div>
          <div className="flex items-center justify-between">
            <Skeleton className="h-7 w-20" />
            <Skeleton className="h-14 w-14 rounded-full" />
          </div>
          <Skeleton className="h-2 w-full rounded-full" />
        </div>
      ))}
    </div>
  );
}

/**
 * The card on top of the Pipelines page that lists the GitHub CLI's user and every organization
 * they belong to, each with its Actions spend for the month against what its plan includes.
 */
export function GithubSpendPanel({
  onGrantAccess,
}: {
  /** Opens a terminal that adds the scopes the billing API needs to the GitHub CLI. */
  onGrantAccess: () => void;
}): React.JSX.Element | null {
  const bodyId = useId();
  const reduceMotion = useReducedMotion();
  const [month, setMonth] = useState<Month>('this');
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [openLogin, setOpenLogin] = useState<string | null>(null);

  const period: GithubSpendPeriod = useMemo(() => {
    const now = currentPeriod();
    return month === 'this' ? now : previousPeriod(now);
  }, [month]);

  const query = useQuery({
    queryKey: queryKeys.githubSpend(period.year, period.month),
    queryFn: () => window.runova.pipelines.githubSpend(period),
    // Billing data moves slowly and every refresh costs a handful of gh calls per org.
    staleTime: 5 * 60_000,
    refetchInterval: 15 * 60_000,
  });

  const lastGood = useLastGoodData<GithubSpendOverview>({
    storageKey: `github-spend:${period.year}-${period.month}`,
    query,
    failureOf: (result) => (result?.ok ? null : result?.error || 'GitHub did not return billing.'),
    title: 'Could not refresh GitHub spend',
  });

  const result = lastGood.data;
  const ready = result?.ok ? result : null;
  const totalBilled = ready
    ? ready.accounts.reduce(
        (sum, account) => sum + (account.access === 'ok' ? account.billedUsd : 0),
        0,
      )
    : null;
  const openSpend = ready?.accounts.find((account) => account.login === openLogin) ?? null;

  // Signed out or no CLI: the run list already says how to fix that, once is enough.
  if (result && !result.ok && (!result.cliAvailable || !result.authenticated)) return null;

  function toggleCollapsed(): void {
    const next = !collapsed;
    setCollapsed(next);
    writeCollapsed(next);
  }

  const hideLabel = collapsed ? 'Show organizations' : 'Hide organizations';

  return (
    <section
      aria-label="GitHub spend"
      className="glass flex max-h-[50%] shrink-0 flex-col overflow-hidden rounded-[calc(var(--radius)+2px)]"
    >
      <SectionCardHeader
        className="shrink-0 py-3"
        headingLevel={2}
        icon={<Users />}
        title="Organizations"
        description="GitHub Actions spend on hosted runners, against what each plan includes."
        extra={
          <>
            <Chip tone="neutral">{periodLabel(period)}</Chip>
            {totalBilled != null ? (
              <Chip
                data-testid="spend-total"
                tone={totalBilled > 0 ? 'destructive' : 'success'}
                dot
              >
                {formatUsd(totalBilled)} billed
              </Chip>
            ) : null}
          </>
        }
        actions={
          <>
            <PillTabs<Month>
              id="github-spend-month"
              label="Billing month"
              kind="toggle"
              size="xs"
              value={month}
              onChange={setMonth}
              items={[
                { value: 'this', label: 'This month' },
                { value: 'last', label: 'Last month' },
              ]}
            />
            <SimpleTooltip label="Refresh spend">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Refresh spend"
                onClick={lastGood.refresh}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', query.isFetching && 'animate-spin')} />
              </Button>
            </SimpleTooltip>
            <SimpleTooltip label={hideLabel}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={hideLabel}
                aria-expanded={!collapsed}
                aria-controls={collapsed ? undefined : bodyId}
                onClick={toggleCollapsed}
              >
                <ChevronDown
                  className={cn(
                    'h-3.5 w-3.5 transition-transform duration-200',
                    collapsed ? 'rotate-0' : 'rotate-180',
                  )}
                />
              </Button>
            </SimpleTooltip>
          </>
        }
      />

      {collapsed ? null : (
        <div id={bodyId} className="rail-scroll min-h-0 space-y-2.5 overflow-y-auto px-4 pb-4">
          {!result ? (
            <LoadingTiles />
          ) : !ready ? (
            <Problem message={result.ok ? '' : result.error} onRetry={lastGood.refresh} />
          ) : (
            <>
              {ready.orgsHidden ? (
                <Notice
                  size="sm"
                  tone="primary"
                  className="items-center"
                  action={
                    <Button size="sm" variant="soft" onClick={onGrantAccess}>
                      Allow
                    </Button>
                  }
                >
                  The GitHub CLI can't list your organizations yet. Allow the read:org scope to see
                  each one's spend.
                </Notice>
              ) : null}
              <ul aria-label="GitHub accounts" className={TILE_GRID}>
                {ready.accounts.map((account, index) => (
                  <motion.li
                    key={account.login}
                    className="flex"
                    initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.25, delay: Math.min(index, 8) * 0.04 }}
                  >
                    <AccountSpendTile
                      spend={account}
                      onOpen={setOpenLogin}
                      onGrantAccess={onGrantAccess}
                    />
                  </motion.li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <AccountSpendDialog
        spend={openSpend}
        period={ready?.period ?? period}
        onOpenChange={(open) => {
          if (!open) setOpenLogin(null);
        }}
      />
    </section>
  );
}

import type { GithubAccountSpend, GithubSpendPeriod } from '@shared/apiTypes';
import {
  Bank,
  ChartColumn,
  CircleCheck,
  ExternalLink,
  FolderKanban,
  Gauge,
} from '@/components/icons';
import { Notice, SECTION_HEADING, SECTION_WELL } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { AccountAvatar, PlanChip } from './AccountSpendTile';
import { RunnerMixBar } from './RunnerMixBar';
import { SpendRing } from './SpendRing';
import { formatMinutes, formatRate, formatUsd, periodLabel } from './spendFormat';

function Metric({
  id,
  icon,
  label,
  value,
  hint,
  tone = 'default',
}: {
  id: string;
  icon: React.ReactNode;
  label: string;
  value: number;
  hint: string;
  tone?: 'default' | 'success' | 'destructive';
}): React.JSX.Element {
  return (
    <div className={cn(SECTION_WELL, 'space-y-1')}>
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground [&_svg]:size-3">
        {icon}
        {label}
      </div>
      <div
        data-testid={`metric-${id}`}
        className={cn(
          'text-xl font-semibold tracking-tight tabular-nums',
          tone === 'destructive' && value > 0 && 'text-destructive',
          tone === 'success' && value > 0 && 'text-success',
        )}
      >
        {formatUsd(value)}
      </div>
      <div className="text-[11px] text-muted-foreground">{hint}</div>
    </div>
  );
}

function RunnerTable({ spend }: { spend: GithubAccountSpend }): React.JSX.Element {
  return (
    <div className="overflow-x-auto rounded-xl ring-1 ring-inset ring-foreground/[0.07]">
      <table aria-label="Spend by runner" className="w-full text-xs">
        <thead>
          <tr className="text-left text-[10px] uppercase tracking-[0.06em] text-muted-foreground/70">
            <th className="px-3 py-2 font-semibold">Runner</th>
            <th className="px-3 py-2 text-right font-semibold">Minutes</th>
            <th className="px-3 py-2 text-right font-semibold">Rate</th>
            <th className="px-3 py-2 text-right font-semibold">Cost</th>
            <th className="px-3 py-2 text-right font-semibold">Covered</th>
            <th className="px-3 py-2 text-right font-semibold">Billed</th>
          </tr>
        </thead>
        <tbody>
          {spend.skus.map((sku) => (
            <tr
              key={sku.sku}
              className="shadow-[inset_0_1px_0_hsl(var(--foreground)/0.06)] transition-colors hover:bg-foreground/[0.03]"
            >
              <td className="px-3 py-2 font-medium text-foreground">{sku.label}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatMinutes(sku.minutes)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                {formatRate(sku.pricePerMinute)}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{formatUsd(sku.grossUsd)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-success">
                {formatUsd(sku.coveredUsd)}
              </td>
              <td
                className={cn(
                  'px-3 py-2 text-right font-medium tabular-nums',
                  sku.billedUsd > 0 && 'text-destructive',
                )}
              >
                {formatUsd(sku.billedUsd)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TopRepos({ spend }: { spend: GithubAccountSpend }): React.JSX.Element | null {
  if (spend.repos.length === 0) return null;
  const most = Math.max(...spend.repos.map((repo) => repo.minutes), 1);
  return (
    <section className="space-y-2">
      <h3 className={SECTION_HEADING}>Top repositories</h3>
      <ul aria-label="Top repositories" className="space-y-2">
        {spend.repos.map((repo) => (
          <li key={repo.repo} className="space-y-1">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="flex min-w-0 items-center gap-1.5">
                <FolderKanban className="h-3 w-3 shrink-0 text-muted-foreground" />
                <span className="truncate font-medium text-foreground">{repo.repo}</span>
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {formatMinutes(repo.minutes)}
                <span className="mx-1 opacity-50">·</span>
                {formatUsd(repo.grossUsd)}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-foreground/[0.06]">
              <div
                className="h-full rounded-full bg-primary/70 transition-[width] duration-500"
                style={{ width: `${(repo.minutes / most) * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The full month for one account: the money in three figures, every runner, the busiest repos. */
export function AccountSpendDialog({
  spend,
  period,
  onOpenChange,
}: {
  spend: GithubAccountSpend | null;
  period: GithubSpendPeriod;
  onOpenChange: (open: boolean) => void;
}): React.JSX.Element {
  return (
    <Dialog open={spend !== null} onOpenChange={onOpenChange}>
      {spend ? (
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <div className="flex items-center gap-3 pr-8">
              <AccountAvatar spend={spend} size={40} />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle className="truncate text-base">{spend.login}</DialogTitle>
                  <PlanChip plan={spend.plan} />
                </div>
                <DialogDescription className="text-xs">
                  <span>GitHub Actions in {periodLabel(period)}</span>
                  <span className="mx-1.5 opacity-50">·</span>
                  <span className="tabular-nums">{formatMinutes(spend.minutes)}</span>
                </DialogDescription>
              </div>
              <SpendRing
                usedUsd={spend.includedUsedUsd}
                includedUsd={spend.includedUsd}
                billedUsd={spend.billedUsd}
                size={52}
              />
            </div>
          </DialogHeader>

          <div className="rail-scroll -mx-1 min-h-0 space-y-5 overflow-y-auto px-1">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Metric
                id="gross"
                icon={<ChartColumn />}
                label="Cost of the minutes"
                value={spend.grossUsd}
                hint="At GitHub's per-minute rates"
              />
              <Metric
                id="covered"
                icon={<CircleCheck />}
                label="Covered"
                value={spend.coveredUsd}
                hint={
                  spend.includedUsd != null
                    ? `Plan includes ${formatUsd(spend.includedUsd)} a month`
                    : 'Included compute and free use'
                }
                tone="success"
              />
              <Metric
                id="billed"
                icon={<Bank />}
                label="Billed"
                value={spend.billedUsd}
                hint="What GitHub charges"
                tone="destructive"
              />
            </div>

            {spend.skus.length > 0 ? (
              <section className="space-y-2">
                <h3 className={SECTION_HEADING}>By runner</h3>
                <RunnerMixBar skus={spend.skus} />
                <RunnerTable spend={spend} />
              </section>
            ) : (
              <Notice size="sm" icon={Gauge}>
                No GitHub-hosted runner minutes in {periodLabel(period)}.
              </Notice>
            )}

            <TopRepos spend={spend} />

            <Notice size="sm" tone="neutral">
              Self-hosted runners are free, and so are standard runners on public repositories.
              Neither uses the included compute.
            </Notice>
          </div>

          <div className="flex justify-end">
            <Button
              size="sm"
              variant="soft"
              onClick={() => void window.runova.shell.openExternal(spend.billingUrl)}
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open billing on GitHub
            </Button>
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

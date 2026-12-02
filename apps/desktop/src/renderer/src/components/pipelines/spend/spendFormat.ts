import type { GithubAccountSpend, GithubSpendPeriod } from '@shared/apiTypes';

/** "1.2k", "25k", "1.5M": one decimal, dropped when it is a zero. */
function compact(value: number): string {
  if (value >= 1_000_000) return `${trim(value / 1_000_000)}M`;
  return `${trim(value / 1_000)}k`;
}

function trim(value: number): string {
  return value.toFixed(1).replace(/\.0$/, '');
}

/** Dollars the way the spend card shows them: cents below $1,000, shortened above. */
export function formatUsd(value: number): string {
  const amount = Number.isFinite(value) ? Math.abs(value) : 0;
  if (amount > 0 && amount < 0.005) return '<$0.01';
  if (amount >= 1_000) return `$${compact(amount)}`;
  return `$${amount.toFixed(2)}`;
}

export function formatMinutes(value: number): string {
  const minutes = Math.round(Number.isFinite(value) ? value : 0);
  if (minutes >= 10_000) return `${compact(minutes)} min`;
  return `${minutes.toLocaleString('en-US')} min`;
}

/** A runner's per-minute rate, with every digit GitHub prices it in ($0.006/min). */
export function formatRate(value: number): string {
  if (!value) return 'Free';
  return `$${Number(value.toFixed(4))}/min`;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function periodLabel(period: GithubSpendPeriod): string {
  return `${MONTHS[period.month - 1]} ${period.year}`;
}

/** This month as GitHub's billing sees it, which is in UTC. */
export function currentPeriod(now: Date = new Date()): GithubSpendPeriod {
  return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 };
}

export function previousPeriod(period: GithubSpendPeriod): GithubSpendPeriod {
  return period.month === 1
    ? { year: period.year - 1, month: 12 }
    : { year: period.year, month: period.month - 1 };
}

/** How much of the included compute is used, 0 to 1. Zero when the plan is unknown. */
export function allowanceShare(used: number, included: number | null): number {
  if (!included || included <= 0) return 0;
  return Math.min(1, Math.max(0, used / included));
}

export type AllowanceTone = 'primary' | 'warning' | 'destructive' | 'neutral';

/** Past this share of the included compute the ring warms, before GitHub starts billing. */
const WARM_SHARE = 0.8;

export function allowanceTone(
  spend: Pick<GithubAccountSpend, 'includedUsedUsd' | 'includedUsd' | 'billedUsd'>,
): AllowanceTone {
  if (spend.billedUsd > 0) return 'destructive';
  if (spend.includedUsd == null) return 'neutral';
  return allowanceShare(spend.includedUsedUsd, spend.includedUsd) >= WARM_SHARE
    ? 'warning'
    : 'primary';
}

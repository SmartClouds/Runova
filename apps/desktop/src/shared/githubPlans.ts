/**
 * GitHub plans and Actions runner SKUs, for the spend card on the Pipelines page.
 *
 * GitHub gives every plan a monthly amount of Actions compute, in dollars rather than minutes
 * (https://docs.github.com/en/billing/concepts/product-billing/github-actions). The per-minute
 * rates are not kept here: the billing API returns them with every usage row.
 */

export type GithubPlanKey = 'free' | 'pro' | 'team' | 'enterprise' | 'unknown';

export interface GithubPlanInfo {
  key: GithubPlanKey;
  label: string;
  /** Actions compute the plan includes each month, in USD. Null when we don't know the plan. */
  includedUsd: number | null;
}

/** Included Actions compute per month, in USD, for each plan. */
export const GITHUB_PLAN_INCLUDED_COMPUTE = {
  free: 12,
  pro: 18,
  team: 18,
  enterprise: 300,
} as const satisfies Record<Exclude<GithubPlanKey, 'unknown'>, number>;

const PLAN_LABELS: Record<Exclude<GithubPlanKey, 'unknown'>, string> = {
  free: 'Free',
  pro: 'Pro',
  team: 'Team',
  enterprise: 'Enterprise',
};

/** The names GitHub has given its plans over the years, mapped to today's plans. */
const PLAN_ALIASES: Record<string, Exclude<GithubPlanKey, 'unknown'>> = {
  free: 'free',
  pro: 'pro',
  developer: 'pro',
  team: 'team',
  business: 'team',
  enterprise: 'enterprise',
  enterprise_cloud: 'enterprise',
  business_plus: 'enterprise',
};

function readable(text: string): string {
  const spaced = text.replace(/[_-]+/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

/**
 * Turns the `plan.name` GitHub returns for a user or an organization into a plan we can show.
 * The account kind is accepted for when the two ever differ; today the same names mean the same
 * allowance for both.
 */
export function normalizeGithubPlan(
  name: string | null | undefined,
  _kind: 'user' | 'organization',
): GithubPlanInfo | null {
  const trimmed = name?.trim().toLowerCase();
  if (!trimmed) return null;
  const key = PLAN_ALIASES[trimmed];
  if (!key) return { key: 'unknown', label: readable(trimmed), includedUsd: null };
  return { key, label: PLAN_LABELS[key], includedUsd: GITHUB_PLAN_INCLUDED_COMPUTE[key] };
}

export type RunnerFamily = 'linux' | 'windows' | 'macos' | 'other';

/** The operating system behind an Actions SKU such as `actions_linux_arm`. */
export function runnerFamily(sku: string): RunnerFamily {
  const lower = sku.toLowerCase();
  if (/^actions_linux/.test(lower)) return 'linux';
  if (/^actions_windows/.test(lower)) return 'windows';
  if (/^actions_macos/.test(lower)) return 'macos';
  return 'other';
}

const FAMILY_NAMES: Record<Exclude<RunnerFamily, 'other'>, string> = {
  linux: 'Linux',
  windows: 'Windows',
  macos: 'macOS',
};

/** The standard runners, named the way GitHub's pricing page names them. */
const STANDARD_LABELS: Record<string, string> = {
  actions_linux: 'Linux 2-core',
  actions_linux_slim: 'Linux 1-core',
  actions_linux_arm: 'Linux 2-core arm64',
  actions_windows: 'Windows 2-core',
  actions_windows_arm: 'Windows 2-core arm64',
  actions_macos: 'macOS',
};

/** A person-friendly name for an Actions SKU, larger runners included. */
export function runnerLabel(sku: string): string {
  const lower = sku.toLowerCase();
  if (!lower) return 'Other';
  const standard = STANDARD_LABELS[lower];
  if (standard) return standard;

  const family = runnerFamily(lower);
  if (family === 'other') return readable(lower.replace(/^actions_/, ''));

  const parts = [FAMILY_NAMES[family]];
  const cores = lower.match(/_(\d+)_core/);
  if (cores) parts.push(`${cores[1]}-core`);
  if (/_arm(_|$)/.test(lower)) parts.push('arm64');
  if (/_gpu(_|$)/.test(lower)) parts.push('GPU');
  return parts.join(' ');
}

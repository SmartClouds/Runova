import type {
  GithubAccountSpend,
  GithubSpendOverview,
  GithubSpendPeriod,
  GithubSpendRepo,
  GithubSpendSku,
} from '../../shared/apiTypes';
import { normalizeGithubPlan, runnerFamily, runnerLabel } from '../../shared/githubPlans';
import { GITHUB_NAME_PATTERN } from '../git/githubAccount';
import { ghApi, ghErrorMessage, isGhCliAvailable } from '../git/githubCli';

/**
 * GitHub Actions spend of the signed-in user and each of their organizations, for the spend card
 * on the Pipelines page. Usage comes from GitHub's billing usage report, which lists every metered
 * row with its own rate and discount, so nothing here guesses at prices.
 */

/** GitHub's billing API only keeps the last 24 months. */
const MONTHS_KEPT = 24;
const TOP_REPOS = 5;

/** A row of `GET .../settings/billing/usage`. */
export interface GithubUsageItem {
  date?: string;
  product?: string;
  sku?: string;
  quantity?: number;
  unitType?: string;
  pricePerUnit?: number;
  grossAmount?: number;
  discountAmount?: number;
  netAmount?: number;
  organizationName?: string;
  repositoryName?: string;
}

interface GithubApiAccount {
  login: string;
  avatar_url?: string | null;
  plan?: { name?: string | null } | null;
}

export interface ActionsUsageSummary {
  minutes: number;
  grossUsd: number;
  coveredUsd: number;
  billedUsd: number;
  skus: GithubSpendSku[];
  repos: GithubSpendRepo[];
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Adding hundreds of small amounts leaves float noise such as 0.30000000000000004. */
function money(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function isActionsMinutes(item: GithubUsageItem): boolean {
  return item.product?.toLowerCase() === 'actions' && /minute/i.test(item.unitType ?? '');
}

/** Totals, per-runner and per-repo sums of the Actions minutes in a usage report. */
export function summarizeActionsUsage(items: GithubUsageItem[]): ActionsUsageSummary {
  const skus = new Map<string, GithubSpendSku>();
  const repos = new Map<string, GithubSpendRepo>();
  const total = { minutes: 0, grossUsd: 0, coveredUsd: 0, billedUsd: 0 };

  for (const item of items) {
    if (!isActionsMinutes(item)) continue;
    const minutes = num(item.quantity);
    const gross = num(item.grossAmount);
    const covered = num(item.discountAmount);
    const billed = num(item.netAmount);
    total.minutes += minutes;
    total.grossUsd += gross;
    total.coveredUsd += covered;
    total.billedUsd += billed;

    const skuName = (item.sku ?? '').toLowerCase();
    const sku = skus.get(skuName) ?? {
      sku: skuName,
      label: runnerLabel(skuName),
      family: runnerFamily(skuName),
      minutes: 0,
      pricePerMinute: num(item.pricePerUnit),
      grossUsd: 0,
      coveredUsd: 0,
      billedUsd: 0,
    };
    sku.minutes += minutes;
    sku.grossUsd += gross;
    sku.coveredUsd += covered;
    sku.billedUsd += billed;
    skus.set(skuName, sku);

    const repoName = item.repositoryName?.trim();
    if (repoName) {
      const repo = repos.get(repoName) ?? { repo: repoName, minutes: 0, grossUsd: 0, billedUsd: 0 };
      repo.minutes += minutes;
      repo.grossUsd += gross;
      repo.billedUsd += billed;
      repos.set(repoName, repo);
    }
  }

  return {
    minutes: total.minutes,
    grossUsd: money(total.grossUsd),
    coveredUsd: money(total.coveredUsd),
    billedUsd: money(total.billedUsd),
    skus: [...skus.values()]
      .map((sku) => ({
        ...sku,
        grossUsd: money(sku.grossUsd),
        coveredUsd: money(sku.coveredUsd),
        billedUsd: money(sku.billedUsd),
      }))
      .sort((a, b) => b.grossUsd - a.grossUsd || b.minutes - a.minutes),
    repos: [...repos.values()]
      .sort((a, b) => b.minutes - a.minutes || a.repo.localeCompare(b.repo))
      .slice(0, TOP_REPOS)
      .map((repo) => ({
        ...repo,
        grossUsd: money(repo.grossUsd),
        billedUsd: money(repo.billedUsd),
      })),
  };
}

/** True for this month and the 23 before it, the months GitHub's billing API answers for. */
export function validSpendPeriod(period: GithubSpendPeriod, now: Date = new Date()): boolean {
  if (!period || typeof period !== 'object') return false;
  const { year, month } = period;
  if (!Number.isInteger(year) || !Number.isInteger(month)) return false;
  if (month < 1 || month > 12) return false;
  const monthsBack = now.getUTCFullYear() * 12 + now.getUTCMonth() + 1 - (year * 12 + month);
  return monthsBack >= 0 && monthsBack < MONTHS_KEPT;
}

const SIGNED_OUT = /401|not logged|must authenticate|gh auth login/i;
const OLD_BILLING = /enhanced billing|billing platform/i;
const REFUSED = /HTTP 40[34]/;

function emptySpend(
  login: string,
  kind: GithubAccountSpend['kind'],
  avatarUrl: string | null,
): GithubAccountSpend {
  return {
    login,
    kind,
    avatarUrl,
    plan: null,
    access: 'ok',
    minutes: 0,
    grossUsd: 0,
    coveredUsd: 0,
    billedUsd: 0,
    includedUsd: null,
    includedUsedUsd: 0,
    skus: [],
    repos: [],
    billingUrl:
      kind === 'user'
        ? 'https://github.com/settings/billing'
        : `https://github.com/organizations/${login}/settings/billing`,
  };
}

/** The usage half of one account: reads the report and fills in the money, or says why not. */
async function withUsage(
  spend: GithubAccountSpend,
  includedUsd: number | null,
  period: GithubSpendPeriod,
): Promise<GithubAccountSpend> {
  const base =
    spend.kind === 'user'
      ? `users/${spend.login}/settings/billing/usage`
      : `organizations/${spend.login}/settings/billing/usage`;
  const withPlan = { ...spend, includedUsd };
  try {
    const report = await ghApi<{ usageItems?: GithubUsageItem[] }>(
      `${base}?year=${period.year}&month=${period.month}`,
    );
    const summary = summarizeActionsUsage(report.usageItems ?? []);
    const includedUsedUsd =
      includedUsd == null
        ? 0
        : summary.billedUsd > 0
          ? includedUsd
          : Math.min(summary.coveredUsd, includedUsd);
    return { ...withPlan, ...summary, includedUsedUsd: money(includedUsedUsd) };
  } catch (error) {
    const message = ghErrorMessage(error);
    if (OLD_BILLING.test(message)) {
      return {
        ...withPlan,
        access: 'unavailable',
        message:
          'GitHub only reports usage for accounts on its current billing platform. Open billing on GitHub to see this one.',
      };
    }
    if (REFUSED.test(message)) {
      return {
        ...withPlan,
        access: 'no-access',
        message:
          spend.kind === 'user'
            ? "GitHub did not share this account's billing. Granting the user scope to the GitHub CLI fixes it."
            : 'Only owners and billing managers can see what this organization spends.',
      };
    }
    return { ...withPlan, access: 'error', message };
  }
}

async function readOrgSpend(
  org: GithubApiAccount,
  period: GithubSpendPeriod,
): Promise<GithubAccountSpend> {
  const spend = emptySpend(org.login, 'organization', org.avatar_url || null);
  // The plan is only shown to owners and tokens with admin:org; members just see the name.
  const details = await ghApi<GithubApiAccount>(`orgs/${org.login}`).catch(() => null);
  const plan = normalizeGithubPlan(details?.plan?.name, 'organization');
  const withPlan = { ...spend, plan: plan ? { key: plan.key, label: plan.label } : null };
  return withUsage(withPlan, plan?.includedUsd ?? null, period);
}

function orgOrder(a: GithubAccountSpend, b: GithubAccountSpend): number {
  const locked = Number(a.access !== 'ok') - Number(b.access !== 'ok');
  return (
    locked || b.billedUsd - a.billedUsd || b.grossUsd - a.grossUsd || a.login.localeCompare(b.login)
  );
}

/** Actions spend of the GitHub CLI's user and every organization they belong to, for one month. */
export async function readGithubSpend(
  period: GithubSpendPeriod,
  now: Date = new Date(),
): Promise<GithubSpendOverview> {
  if (!validSpendPeriod(period, now)) {
    return {
      ok: false,
      cliAvailable: true,
      authenticated: true,
      error: `GitHub keeps billing for the last ${MONTHS_KEPT} months only. Pick a month in that range.`,
    };
  }
  if (!(await isGhCliAvailable())) {
    return {
      ok: false,
      cliAvailable: false,
      authenticated: false,
      error: 'GitHub CLI (gh) is not installed.',
    };
  }

  let user: GithubApiAccount;
  try {
    user = await ghApi<GithubApiAccount>('user');
  } catch (error) {
    const message = ghErrorMessage(error);
    const signedOut = SIGNED_OUT.test(message);
    return {
      ok: false,
      cliAvailable: true,
      authenticated: !signedOut,
      error: signedOut
        ? `Not signed in to the GitHub CLI. Run "gh auth login" first. (${message})`
        : message,
    };
  }

  let orgs: GithubApiAccount[] = [];
  let orgsHidden = false;
  try {
    orgs = await ghApi<GithubApiAccount[]>('user/orgs?per_page=100');
  } catch {
    // Listing organizations needs read:org. The user's own spend is still worth showing.
    orgsHidden = true;
  }

  const userPlan = normalizeGithubPlan(user.plan?.name, 'user');
  const userSpend = withUsage(
    {
      ...emptySpend(user.login, 'user', user.avatar_url || null),
      plan: userPlan ? { key: userPlan.key, label: userPlan.label } : null,
    },
    userPlan?.includedUsd ?? null,
    period,
  );
  // gh runs at most four at a time, so asking for every org at once is fine.
  const orgSpends = orgs
    .filter((org) => typeof org?.login === 'string' && GITHUB_NAME_PATTERN.test(org.login))
    .map((org) => readOrgSpend(org, period));

  const [mine, ...theirs] = await Promise.all([userSpend, ...orgSpends]);
  return {
    ok: true,
    cliAvailable: true,
    authenticated: true,
    period: { year: period.year, month: period.month },
    orgsHidden,
    accounts: [mine, ...theirs.sort(orgOrder)],
  };
}

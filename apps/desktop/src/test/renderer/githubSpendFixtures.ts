import type { GithubAccountSpend, GithubSpendOverview, GithubSpendSku } from '@shared/apiTypes';

/** Fake GitHub spend for the Pipelines spend card tests. */

export function sku(overrides: Partial<GithubSpendSku> & { sku: string }): GithubSpendSku {
  return {
    label: 'Linux 2-core',
    family: 'linux',
    minutes: 1000,
    pricePerMinute: 0.006,
    grossUsd: 6,
    coveredUsd: 6,
    billedUsd: 0,
    ...overrides,
  };
}

export function accountSpend(
  overrides: Partial<GithubAccountSpend> & { login: string },
): GithubAccountSpend {
  return {
    kind: 'organization',
    avatarUrl: `https://avatars.example/${overrides.login}`,
    plan: { key: 'team', label: 'Team' },
    access: 'ok',
    minutes: 1500,
    grossUsd: 9,
    coveredUsd: 9,
    billedUsd: 0,
    includedUsd: 18,
    includedUsedUsd: 9,
    skus: [
      sku({ sku: 'actions_linux', minutes: 1200, grossUsd: 7.2, coveredUsd: 7.2 }),
      sku({
        sku: 'actions_windows',
        label: 'Windows 2-core',
        family: 'windows',
        minutes: 300,
        pricePerMinute: 0.01,
        grossUsd: 1.8,
        coveredUsd: 1.8,
      }),
    ],
    repos: [
      { repo: `${overrides.login}/api`, minutes: 1000, grossUsd: 6, billedUsd: 0 },
      { repo: `${overrides.login}/web`, minutes: 500, grossUsd: 3, billedUsd: 0 },
    ],
    billingUrl: `https://github.com/organizations/${overrides.login}/settings/billing`,
    ...overrides,
  };
}

export function spendOverview(
  accounts: GithubAccountSpend[],
  overrides: Partial<Extract<GithubSpendOverview, { ok: true }>> = {},
): GithubSpendOverview {
  return {
    ok: true,
    cliAvailable: true,
    authenticated: true,
    period: { year: 2026, month: 12 },
    orgsHidden: false,
    accounts,
    ...overrides,
  };
}

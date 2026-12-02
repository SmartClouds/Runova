import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The spend card on the Pipelines page. Everything goes through `gh api`, so the tests answer
 * each GitHub path with a payload or a failure and check what the card is given.
 */

const cli = vi.hoisted(() => ({
  available: true,
  api: vi.fn(),
}));

vi.mock('../git/githubCli', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../git/githubCli')>();
  return {
    ...actual,
    isGhCliAvailable: async () => cli.available,
    ghApi: cli.api,
  };
});

const { readGithubSpend, summarizeActionsUsage, validSpendPeriod } = await import('./githubSpend');

const NOW = new Date('2026-12-15T12:00:00Z');
const DECEMBER = { year: 2026, month: 12 };

function ghFailure(stderr: string): Error {
  return Object.assign(new Error('Command failed: gh api'), { stderr });
}

interface UsageRow {
  product?: string;
  sku?: string;
  quantity?: number;
  unitType?: string;
  pricePerUnit?: number;
  grossAmount?: number;
  discountAmount?: number;
  netAmount?: number;
  repositoryName?: string;
  organizationName?: string;
  date?: string;
}

function row(overrides: UsageRow): Required<Omit<UsageRow, 'repositoryName'>> & UsageRow {
  return {
    date: '2026-12-01T00:00:00Z',
    product: 'actions',
    sku: 'actions_linux',
    quantity: 100,
    unitType: 'Minutes',
    pricePerUnit: 0.006,
    grossAmount: 0.6,
    discountAmount: 0.6,
    netAmount: 0,
    organizationName: 'acme',
    ...overrides,
  };
}

type Answer = unknown | Error;

/** Answers `gh api <path>` from a table; anything unexpected fails the test loudly. */
function answer(table: Record<string, Answer>): void {
  cli.api.mockImplementation(async (path: string) => {
    if (!(path in table)) throw new Error(`unexpected gh api ${path}`);
    const value = table[path];
    if (value instanceof Error) throw value;
    return value;
  });
}

const USER = { login: 'octocat', avatar_url: 'https://avatars/octocat', plan: { name: 'pro' } };
const userUsage = (rows: UsageRow[]) => ({
  'users/octocat/settings/billing/usage?year=2026&month=12': { usageItems: rows.map(row) },
});

describe('summarizeActionsUsage', () => {
  it('adds up minutes and money per runner and per repo, most expensive first', () => {
    const summary = summarizeActionsUsage([
      row({
        sku: 'actions_linux',
        quantity: 100,
        grossAmount: 0.6,
        discountAmount: 0.6,
        netAmount: 0,
        repositoryName: 'acme/api',
      }),
      row({
        sku: 'actions_linux',
        quantity: 50,
        grossAmount: 0.3,
        discountAmount: 0.1,
        netAmount: 0.2,
        repositoryName: 'acme/web',
      }),
      row({
        sku: 'actions_macos',
        pricePerUnit: 0.062,
        quantity: 10,
        grossAmount: 0.62,
        discountAmount: 0,
        netAmount: 0.62,
        repositoryName: 'acme/ios',
      }),
    ]);

    expect(summary.minutes).toBe(160);
    expect(summary.grossUsd).toBeCloseTo(1.52);
    expect(summary.coveredUsd).toBeCloseTo(0.7);
    expect(summary.billedUsd).toBeCloseTo(0.82);
    expect(summary.skus).toEqual([
      {
        sku: 'actions_linux',
        label: 'Linux 2-core',
        family: 'linux',
        minutes: 150,
        pricePerMinute: 0.006,
        grossUsd: 0.9,
        coveredUsd: 0.7,
        billedUsd: 0.2,
      },
      {
        sku: 'actions_macos',
        label: 'macOS',
        family: 'macos',
        minutes: 10,
        pricePerMinute: 0.062,
        grossUsd: 0.62,
        coveredUsd: 0,
        billedUsd: 0.62,
      },
    ]);
    expect(summary.repos.map((repo) => [repo.repo, repo.minutes])).toEqual([
      ['acme/api', 100],
      ['acme/web', 50],
      ['acme/ios', 10],
    ]);
  });

  it('ignores storage, other products and rows that are not minutes', () => {
    const summary = summarizeActionsUsage([
      row({ quantity: 20, grossAmount: 0.12, discountAmount: 0.12, netAmount: 0 }),
      row({
        product: 'packages',
        sku: 'packages_storage',
        unitType: 'GigabyteHours',
        grossAmount: 5,
        netAmount: 5,
      }),
      row({
        product: 'Actions',
        sku: 'actions_storage',
        unitType: 'GigabyteHours',
        grossAmount: 2,
        netAmount: 2,
      }),
      row({
        product: 'copilot',
        sku: 'copilot_premium_request',
        unitType: 'Requests',
        grossAmount: 9,
        netAmount: 9,
      }),
    ]);

    expect(summary.minutes).toBe(20);
    expect(summary.grossUsd).toBeCloseTo(0.12);
    expect(summary.billedUsd).toBe(0);
    expect(summary.skus).toHaveLength(1);
  });

  it('keeps the five busiest repos and leaves out rows with no repo', () => {
    const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((name, index) =>
      row({ repositoryName: `acme/${name}`, quantity: (index + 1) * 10 }),
    );
    rows.push(row({ repositoryName: undefined, quantity: 999 }));

    const summary = summarizeActionsUsage(rows);

    expect(summary.repos.map((repo) => repo.repo)).toEqual([
      'acme/f',
      'acme/e',
      'acme/d',
      'acme/c',
      'acme/b',
    ]);
  });

  it('rounds away float noise from adding many small amounts', () => {
    const rows = Array.from({ length: 10 }, () => row({ grossAmount: 0.1, discountAmount: 0.1 }));
    expect(summarizeActionsUsage(rows).grossUsd).toBe(1);
  });

  it('treats missing numbers as zero instead of NaN', () => {
    const summary = summarizeActionsUsage([
      { product: 'actions', sku: 'actions_linux', unitType: 'minutes' } as never,
    ]);
    expect(summary.minutes).toBe(0);
    expect(summary.grossUsd).toBe(0);
  });
});

describe('validSpendPeriod', () => {
  it('accepts this month and the 23 before it', () => {
    expect(validSpendPeriod(DECEMBER, NOW)).toBe(true);
    expect(validSpendPeriod({ year: 2025, month: 1 }, NOW)).toBe(true);
  });

  it('refuses the future, older months and anything that is not a month', () => {
    expect(validSpendPeriod({ year: 2027, month: 1 }, NOW)).toBe(false);
    expect(validSpendPeriod({ year: 2024, month: 12 }, NOW)).toBe(false);
    expect(validSpendPeriod({ year: 2026, month: 13 }, NOW)).toBe(false);
    expect(validSpendPeriod({ year: 2026, month: 0 }, NOW)).toBe(false);
    expect(validSpendPeriod({ year: 2026.5, month: 1 }, NOW)).toBe(false);
    expect(validSpendPeriod({ year: '2026', month: 1 } as never, NOW)).toBe(false);
    expect(validSpendPeriod(null as never, NOW)).toBe(false);
  });
});

describe('readGithubSpend', () => {
  beforeEach(() => {
    cli.available = true;
    cli.api.mockReset();
  });

  it('reports a missing CLI without calling GitHub', async () => {
    cli.available = false;

    expect(await readGithubSpend(DECEMBER, NOW)).toEqual({
      ok: false,
      cliAvailable: false,
      authenticated: false,
      error: 'GitHub CLI (gh) is not installed.',
    });
    expect(cli.api).not.toHaveBeenCalled();
  });

  it('refuses a month GitHub keeps no billing for, without calling GitHub', async () => {
    const result = await readGithubSpend({ year: 2020, month: 1 }, NOW);

    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/24 months/) });
    expect(cli.api).not.toHaveBeenCalled();
  });

  it('reads a sign-out as not authenticated', async () => {
    answer({ user: ghFailure('HTTP 401: Bad credentials') });

    expect(await readGithubSpend(DECEMBER, NOW)).toEqual({
      ok: false,
      cliAvailable: true,
      authenticated: false,
      error: expect.stringMatching(/gh auth login/),
    });
  });

  it('keeps a network failure apart from a sign-out', async () => {
    answer({ user: ghFailure('dial tcp: lookup api.github.com: no such host') });

    expect(await readGithubSpend(DECEMBER, NOW)).toMatchObject({
      ok: false,
      cliAvailable: true,
      authenticated: true,
      error: expect.stringMatching(/no such host/),
    });
  });

  it('shows the user and every organization with plan, allowance and spend', async () => {
    answer({
      user: USER,
      'user/orgs?per_page=100': [
        { login: 'acme', avatar_url: 'https://avatars/acme' },
        { login: 'labs', avatar_url: 'https://avatars/labs' },
      ],
      'orgs/acme': { login: 'acme', plan: { name: 'team' } },
      'orgs/labs': { login: 'labs', plan: { name: 'free' } },
      ...userUsage([row({ quantity: 300, grossAmount: 1.8, discountAmount: 1.8, netAmount: 0 })]),
      'organizations/acme/settings/billing/usage?year=2026&month=12': {
        usageItems: [
          row({
            quantity: 3000,
            grossAmount: 18,
            discountAmount: 18,
            netAmount: 0,
            repositoryName: 'acme/api',
          }),
          row({
            sku: 'actions_macos',
            pricePerUnit: 0.062,
            quantity: 100,
            grossAmount: 6.2,
            discountAmount: 0,
            netAmount: 6.2,
            repositoryName: 'acme/ios',
          }),
        ],
      },
      'organizations/labs/settings/billing/usage?year=2026&month=12': { usageItems: [] },
    });

    const result = await readGithubSpend(DECEMBER, NOW);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.period).toEqual(DECEMBER);
    expect(result.orgsHidden).toBe(false);
    expect(result.accounts.map((account) => account.login)).toEqual(['octocat', 'acme', 'labs']);

    const [user, acme, labs] = result.accounts;
    expect(user).toMatchObject({
      kind: 'user',
      avatarUrl: 'https://avatars/octocat',
      plan: { key: 'pro', label: 'Pro' },
      access: 'ok',
      minutes: 300,
      grossUsd: 1.8,
      coveredUsd: 1.8,
      billedUsd: 0,
      includedUsd: 18,
      includedUsedUsd: 1.8,
      billingUrl: 'https://github.com/settings/billing',
    });
    expect(acme).toMatchObject({
      kind: 'organization',
      avatarUrl: 'https://avatars/acme',
      plan: { key: 'team', label: 'Team' },
      access: 'ok',
      minutes: 3100,
      billedUsd: 6.2,
      includedUsd: 18,
      // Anything billed means the included compute ran out first.
      includedUsedUsd: 18,
      billingUrl: 'https://github.com/organizations/acme/settings/billing',
    });
    expect(acme.skus.map((sku) => sku.sku)).toEqual(['actions_linux', 'actions_macos']);
    expect(labs).toMatchObject({
      plan: { key: 'free' },
      access: 'ok',
      minutes: 0,
      includedUsd: 12,
    });
  });

  it('never counts more of the allowance than the plan includes', async () => {
    answer({
      user: { ...USER, plan: { name: 'free' } },
      'user/orgs?per_page=100': [],
      // Free public-repo minutes are discounted too, so the discount can pass the allowance.
      ...userUsage([row({ quantity: 5000, grossAmount: 30, discountAmount: 30, netAmount: 0 })]),
    });

    const result = await readGithubSpend(DECEMBER, NOW);
    if (!result.ok) throw new Error('expected ok');
    expect(result.accounts[0]).toMatchObject({ includedUsd: 12, includedUsedUsd: 12 });
  });

  it('still shows the user when the token cannot list organizations', async () => {
    answer({
      user: USER,
      'user/orgs?per_page=100': ghFailure('HTTP 403: Resource not accessible by integration'),
      ...userUsage([]),
    });

    const result = await readGithubSpend(DECEMBER, NOW);

    expect(result).toMatchObject({ ok: true, orgsHidden: true });
    if (result.ok) expect(result.accounts.map((account) => account.login)).toEqual(['octocat']);
  });

  it('marks an org whose billing the user cannot see, without failing the others', async () => {
    answer({
      user: USER,
      'user/orgs?per_page=100': [
        { login: 'corp', avatar_url: 'https://avatars/corp' },
        { login: 'acme', avatar_url: 'https://avatars/acme' },
      ],
      'orgs/corp': { login: 'corp' },
      'orgs/acme': { login: 'acme', plan: { name: 'team' } },
      ...userUsage([]),
      'organizations/corp/settings/billing/usage?year=2026&month=12': ghFailure(
        'HTTP 403: Must have admin rights to Repository.',
      ),
      'organizations/acme/settings/billing/usage?year=2026&month=12': {
        usageItems: [row({ quantity: 10, grossAmount: 0.06, discountAmount: 0.06 })],
      },
    });

    const result = await readGithubSpend(DECEMBER, NOW);
    if (!result.ok) throw new Error('expected ok');

    // Orgs with spend to show come before the ones that are locked.
    expect(result.accounts.map((account) => account.login)).toEqual(['octocat', 'acme', 'corp']);
    expect(result.accounts[2]).toMatchObject({
      login: 'corp',
      plan: null,
      access: 'no-access',
      message: expect.stringMatching(/owners and billing managers/),
      minutes: 0,
      includedUsd: null,
      skus: [],
      repos: [],
    });
  });

  it('reads a 404 on billing as no access, since GitHub hides it from members', async () => {
    answer({
      user: USER,
      'user/orgs?per_page=100': [{ login: 'corp', avatar_url: '' }],
      'orgs/corp': ghFailure('HTTP 404: Not Found'),
      ...userUsage([]),
      'organizations/corp/settings/billing/usage?year=2026&month=12':
        ghFailure('HTTP 404: Not Found'),
    });

    const result = await readGithubSpend(DECEMBER, NOW);
    if (!result.ok) throw new Error('expected ok');
    expect(result.accounts[1]).toMatchObject({ access: 'no-access', avatarUrl: null, plan: null });
  });

  it('tells an account on the old billing platform apart from a refusal', async () => {
    answer({
      user: USER,
      'user/orgs?per_page=100': [],
      'users/octocat/settings/billing/usage?year=2026&month=12': ghFailure(
        'HTTP 400: This endpoint is only available to accounts on the enhanced billing platform.',
      ),
    });

    const result = await readGithubSpend(DECEMBER, NOW);
    if (!result.ok) throw new Error('expected ok');
    expect(result.accounts[0]).toMatchObject({
      access: 'unavailable',
      message: expect.stringMatching(/billing platform/),
      plan: { key: 'pro' },
      includedUsd: 18,
    });
  });

  it('passes any other failure through as an error on that account', async () => {
    answer({
      user: USER,
      'user/orgs?per_page=100': [],
      'users/octocat/settings/billing/usage?year=2026&month=12': ghFailure('HTTP 500: boom'),
    });

    const result = await readGithubSpend(DECEMBER, NOW);
    if (!result.ok) throw new Error('expected ok');
    expect(result.accounts[0]).toMatchObject({ access: 'error', message: 'HTTP 500: boom' });
  });

  it('skips an organization login that is not a valid GitHub name', async () => {
    answer({
      user: USER,
      'user/orgs?per_page=100': [{ login: '../evil?x=1', avatar_url: '' }],
      ...userUsage([]),
    });

    const result = await readGithubSpend(DECEMBER, NOW);
    if (!result.ok) throw new Error('expected ok');
    expect(result.accounts.map((account) => account.login)).toEqual(['octocat']);
    expect(cli.api.mock.calls.map(([path]) => path)).not.toContainEqual(
      expect.stringContaining('evil'),
    );
  });

  it('asks GitHub for the month it was given', async () => {
    answer({
      user: USER,
      'user/orgs?per_page=100': [],
      'users/octocat/settings/billing/usage?year=2026&month=11': { usageItems: [] },
    });

    const result = await readGithubSpend({ year: 2026, month: 11 }, NOW);
    expect(result).toMatchObject({ ok: true, period: { year: 2026, month: 11 } });
  });
});

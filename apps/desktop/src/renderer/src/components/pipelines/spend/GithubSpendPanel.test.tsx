import type { GithubSpendOverview, GithubSpendPeriod } from '@shared/apiTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { accountSpend, spendOverview } from '../../../../../test/renderer/githubSpendFixtures';
import { renderWithProviders } from '../../../../../test/renderer/renderWithProviders';

/**
 * The spend card on top of the Pipelines page: one tile per GitHub account with its Actions spend
 * against its plan, a month switch, and the full breakdown in a dialog.
 */

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() }),
);
vi.mock('sonner', () => ({ toast, Toaster: () => null }));

const { clearLastGoodData } = await import('@/hooks/useLastGoodData');
const { GithubSpendPanel } = await import('./GithubSpendPanel');
const { currentPeriod, periodLabel, previousPeriod } = await import('./spendFormat');

const THIS_MONTH = currentPeriod();
const LAST_MONTH = previousPeriod(THIS_MONTH);

const ACCOUNTS = [
  accountSpend({
    login: 'octocat',
    kind: 'user',
    plan: { key: 'pro', label: 'Pro' },
    billedUsd: 0,
  }),
  accountSpend({ login: 'acme', billedUsd: 6.2, includedUsedUsd: 18 }),
  accountSpend({
    login: 'corp',
    plan: null,
    access: 'no-access',
    message: 'Only owners and billing managers can see what this organization spends.',
  }),
];

function answer(byMonth: (period: GithubSpendPeriod) => GithubSpendOverview) {
  return async (period: GithubSpendPeriod) => byMonth(period);
}

function renderPanel(
  overview: GithubSpendOverview | ((period: GithubSpendPeriod) => GithubSpendOverview),
  onGrantAccess = vi.fn(),
) {
  const byMonth = typeof overview === 'function' ? overview : () => overview;
  return {
    onGrantAccess,
    ...renderWithProviders(<GithubSpendPanel onGrantAccess={onGrantAccess} />, {
      bridge: { 'pipelines.githubSpend': answer(byMonth) },
    }),
  };
}

describe('GithubSpendPanel', () => {
  beforeEach(() => {
    clearLastGoodData();
    localStorage.clear();
  });

  it('holds the space with placeholder tiles while GitHub answers', () => {
    renderWithProviders(<GithubSpendPanel onGrantAccess={vi.fn()} />, {
      bridge: { 'pipelines.githubSpend': () => new Promise(() => undefined) },
    });

    const panel = screen.getByRole('region', { name: 'GitHub spend' });
    expect(within(panel).getByRole('heading', { name: 'Organizations' })).toBeInTheDocument();
    expect(within(panel).getByTestId('spend-loading')).toHaveAttribute('aria-busy', 'true');
  });

  it('shows a tile for the user and every organization, for this month', async () => {
    const { bridge } = renderPanel(spendOverview(ACCOUNTS, { period: THIS_MONTH }));

    const list = await screen.findByRole('list', { name: 'GitHub accounts' });
    const tiles = within(list).getAllByRole('listitem');
    expect(tiles).toHaveLength(3);
    expect(tiles[0]).toHaveTextContent('octocat');
    expect(tiles[1]).toHaveTextContent('acme');
    expect(tiles[2]).toHaveTextContent('corp');
    expect(bridge.$fn('pipelines.githubSpend')).toHaveBeenCalledWith(THIS_MONTH);
    expect(screen.getByText(periodLabel(THIS_MONTH))).toBeInTheDocument();
    expect(screen.getByTestId('spend-total')).toHaveTextContent('$6.20 billed');
  });

  it('switches to last month', async () => {
    const { bridge, user } = renderPanel((period) =>
      spendOverview(
        period.month === LAST_MONTH.month
          ? [accountSpend({ login: 'octocat', kind: 'user', billedUsd: 1.5 })]
          : ACCOUNTS,
        { period },
      ),
    );
    await screen.findByRole('list', { name: 'GitHub accounts' });

    await user.click(screen.getByRole('button', { name: 'Last month' }));

    await waitFor(() =>
      expect(bridge.$fn('pipelines.githubSpend')).toHaveBeenLastCalledWith(LAST_MONTH),
    );
    expect(await screen.findByText(periodLabel(LAST_MONTH))).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'GitHub accounts' })).getAllByRole('listitem'),
      ).toHaveLength(1),
    );
    expect(screen.getByRole('button', { name: 'Last month' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('opens the breakdown of a tile and closes it again', async () => {
    const { user } = renderPanel(spendOverview(ACCOUNTS, { period: THIS_MONTH }));

    await user.click(await screen.findByRole('button', { name: /acme Actions spend/ }));

    const dialog = await screen.findByRole('dialog', { name: 'acme' });
    expect(within(dialog).getByTestId('metric-billed')).toHaveTextContent('$6.20');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('asks for access from a locked organization', async () => {
    const { user, onGrantAccess } = renderPanel(spendOverview(ACCOUNTS, { period: THIS_MONTH }));

    const locked = await screen.findByRole('article', { name: 'corp' });
    await user.click(within(locked).getByRole('button', { name: 'Grant access' }));

    expect(onGrantAccess).toHaveBeenCalledTimes(1);
  });

  it('explains why only the personal account shows when orgs cannot be listed', async () => {
    const { user, onGrantAccess } = renderPanel(
      spendOverview([ACCOUNTS[0]], { period: THIS_MONTH, orgsHidden: true }),
    );

    expect(await screen.findByText(/can't list your organizations/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Allow' }));
    expect(onGrantAccess).toHaveBeenCalledTimes(1);
  });

  it('shows a failure with a way to try again', async () => {
    let calls = 0;
    const { user } = renderPanel(() => {
      calls += 1;
      return calls === 1
        ? { ok: false, cliAvailable: true, authenticated: true, error: 'HTTP 502: bad gateway' }
        : spendOverview(ACCOUNTS, { period: THIS_MONTH });
    });

    expect(await screen.findByText(/HTTP 502/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('list', { name: 'GitHub accounts' })).toBeInTheDocument();
  });

  it('stays out of the way when the GitHub CLI is signed out', async () => {
    const { bridge, container } = renderPanel({
      ok: false,
      cliAvailable: true,
      authenticated: false,
      error: 'Not signed in',
    });

    await waitFor(() => expect(bridge.$fn('pipelines.githubSpend')).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('folds away and remembers it', async () => {
    const first = renderPanel(spendOverview(ACCOUNTS, { period: THIS_MONTH }));
    await screen.findByRole('list', { name: 'GitHub accounts' });

    await first.user.click(screen.getByRole('button', { name: 'Hide organizations' }));

    expect(screen.queryByRole('list', { name: 'GitHub accounts' })).toBeNull();
    // The total stays in the header, so a folded card still says what matters.
    expect(screen.getByTestId('spend-total')).toHaveTextContent('$6.20 billed');
    first.unmount();

    renderPanel(spendOverview(ACCOUNTS, { period: THIS_MONTH }));
    expect(await screen.findByRole('button', { name: 'Show organizations' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('refreshes on request', async () => {
    const { bridge, user } = renderPanel(spendOverview(ACCOUNTS, { period: THIS_MONTH }));
    await screen.findByRole('list', { name: 'GitHub accounts' });
    const before = bridge.$fn('pipelines.githubSpend').mock.calls.length;

    await user.click(screen.getByRole('button', { name: 'Refresh spend' }));

    await waitFor(() =>
      expect(bridge.$fn('pipelines.githubSpend').mock.calls.length).toBeGreaterThan(before),
    );
  });
});

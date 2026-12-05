import type { GithubSpendOverview, GithubSpendPeriod } from '@shared/apiTypes';
import { act, screen, waitFor, within } from '@testing-library/react';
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

  it('hides a tile from its corner, takes it out of the total, and offers an undo', async () => {
    const { user } = renderPanel(spendOverview(ACCOUNTS, { period: THIS_MONTH }));
    const list = await screen.findByRole('list', { name: 'GitHub accounts' });

    await user.click(within(list).getByRole('button', { name: 'Hide acme' }));

    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    expect(within(list).queryByText('acme')).toBeNull();
    expect(screen.getByTestId('spend-total')).toHaveTextContent('$0.00 billed');
    expect(toast).toHaveBeenCalledWith(
      'acme is hidden',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }),
    );
    // A hidden account that was billed keeps a red dot on the header control.
    expect(screen.getByTestId('hidden-billed-dot')).toBeInTheDocument();

    const undo = toast.mock.calls.at(-1)?.[1] as { action: { onClick: () => void } };
    act(() => undo.action.onClick());

    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(3));
    expect(screen.getByTestId('spend-total')).toHaveTextContent('$6.20 billed');
  });

  it('remembers hidden accounts across launches and months', async () => {
    const first = renderPanel(spendOverview(ACCOUNTS, { period: THIS_MONTH }));
    const list = await screen.findByRole('list', { name: 'GitHub accounts' });
    await first.user.click(within(list).getByRole('button', { name: 'Hide corp' }));
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    first.unmount();

    renderPanel(spendOverview(ACCOUNTS, { period: THIS_MONTH }));
    const again = await screen.findByRole('list', { name: 'GitHub accounts' });
    expect(within(again).getAllByRole('listitem')).toHaveLength(2);
    expect(within(again).queryByText('corp')).toBeNull();
    expect(
      screen.getByRole('button', { name: '1 hidden, choose which accounts show' }),
    ).toBeInTheDocument();
  });

  it('picks the accounts to show from the header menu', async () => {
    const { user } = renderPanel(spendOverview(ACCOUNTS, { period: THIS_MONTH }));
    const list = await screen.findByRole('list', { name: 'GitHub accounts' });

    await user.click(screen.getByRole('button', { name: 'Choose which accounts show' }));
    const menu = await screen.findByRole('dialog', { name: 'Accounts on this card' });
    expect(within(menu).getByText('3 of 3 shown')).toBeInTheDocument();
    expect(within(menu).getByRole('button', { name: 'Show all' })).toBeDisabled();

    await user.click(within(menu).getByRole('switch', { name: 'Show octocat' }));
    await user.click(within(menu).getByRole('switch', { name: 'Show corp' }));

    expect(within(menu).getByRole('switch', { name: 'Show octocat' })).not.toBeChecked();
    expect(within(menu).getByText('1 of 3 shown')).toBeInTheDocument();
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
    expect(list).toHaveTextContent('acme');

    await user.click(within(menu).getByRole('button', { name: 'Show all' }));
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(3));
    expect(within(menu).getByText('3 of 3 shown')).toBeInTheDocument();
  });

  it('says so when every account is hidden, with a way back', async () => {
    localStorage.setItem('runova:github-spend-hidden', JSON.stringify(['octocat', 'acme', 'corp']));
    const { user } = renderPanel(spendOverview(ACCOUNTS, { period: THIS_MONTH }));

    expect(await screen.findByText('All 3 accounts are hidden')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'GitHub accounts' })).toBeNull();
    // Nothing on the card, so no total that would read as "nothing billed".
    expect(screen.queryByTestId('spend-total')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show all' }));

    const list = await screen.findByRole('list', { name: 'GitHub accounts' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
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

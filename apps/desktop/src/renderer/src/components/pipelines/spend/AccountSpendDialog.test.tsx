import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { accountSpend, sku } from '../../../../../test/renderer/githubSpendFixtures';
import { installRunovaBridge } from '../../../../../test/renderer/runovaBridge';
import { AccountSpendDialog } from './AccountSpendDialog';

const ACME = accountSpend({
  login: 'acme',
  minutes: 3100,
  grossUsd: 24.2,
  coveredUsd: 18,
  billedUsd: 6.2,
  includedUsedUsd: 18,
  skus: [
    sku({ sku: 'actions_linux', minutes: 3000, grossUsd: 18, coveredUsd: 18, billedUsd: 0 }),
    sku({
      sku: 'actions_macos',
      label: 'macOS',
      family: 'macos',
      minutes: 100,
      pricePerMinute: 0.062,
      grossUsd: 6.2,
      coveredUsd: 0,
      billedUsd: 6.2,
    }),
  ],
  repos: [
    { repo: 'acme/api', minutes: 3000, grossUsd: 18, billedUsd: 0 },
    { repo: 'acme/ios', minutes: 100, grossUsd: 6.2, billedUsd: 6.2 },
  ],
});

describe('AccountSpendDialog', () => {
  it('shows nothing while closed', () => {
    render(
      <AccountSpendDialog spend={null} period={{ year: 2026, month: 12 }} onOpenChange={vi.fn()} />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('breaks the month down into the cost, what the plan covered and what GitHub billed', () => {
    render(
      <AccountSpendDialog spend={ACME} period={{ year: 2026, month: 12 }} onOpenChange={vi.fn()} />,
    );

    const dialog = screen.getByRole('dialog', { name: 'acme' });
    expect(within(dialog).getByText(/December 2026/)).toBeInTheDocument();
    expect(within(dialog).getByTestId('metric-gross')).toHaveTextContent('$24.20');
    expect(within(dialog).getByTestId('metric-covered')).toHaveTextContent('$18.00');
    expect(within(dialog).getByTestId('metric-billed')).toHaveTextContent('$6.20');
    expect(within(dialog).getByText('3,100 min')).toBeInTheDocument();
  });

  it('lists every runner with its minutes, rate and money', () => {
    render(
      <AccountSpendDialog spend={ACME} period={{ year: 2026, month: 12 }} onOpenChange={vi.fn()} />,
    );

    const table = screen.getByRole('table', { name: 'Spend by runner' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    const mac = within(rows[1])
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(mac).toEqual(['macOS', '100 min', '$0.062/min', '$6.20', '$0.00', '$6.20']);
  });

  it('ranks the repositories that used the most minutes', () => {
    render(
      <AccountSpendDialog spend={ACME} period={{ year: 2026, month: 12 }} onOpenChange={vi.fn()} />,
    );

    const list = screen.getByRole('list', { name: 'Top repositories' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('acme/api');
    expect(items[0]).toHaveTextContent('3,000 min');
    expect(items[1]).toHaveTextContent('acme/ios');
  });

  it('says plainly when nothing ran on GitHub-hosted runners', () => {
    render(
      <AccountSpendDialog
        spend={accountSpend({
          login: 'labs',
          minutes: 0,
          grossUsd: 0,
          coveredUsd: 0,
          skus: [],
          repos: [],
        })}
        period={{ year: 2026, month: 12 }}
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.queryByRole('table')).toBeNull();
    expect(
      screen.getByText(/No GitHub-hosted runner minutes in December 2026/),
    ).toBeInTheDocument();
  });

  it('notes that self-hosted runners cost nothing and links to GitHub billing', async () => {
    const bridge = installRunovaBridge();
    render(
      <AccountSpendDialog spend={ACME} period={{ year: 2026, month: 12 }} onOpenChange={vi.fn()} />,
    );

    expect(screen.getByText(/Self-hosted runners are free/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Open billing on GitHub' }));
    expect(bridge.$fn('shell.openExternal')).toHaveBeenCalledWith(
      'https://github.com/organizations/acme/settings/billing',
    );
  });
});

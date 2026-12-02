import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { accountSpend } from '../../../../../test/renderer/githubSpendFixtures';
import { installRunovaBridge } from '../../../../../test/renderer/runovaBridge';
import { AccountSpendTile } from './AccountSpendTile';

describe('AccountSpendTile', () => {
  it('shows the org, its plan, what GitHub billed and how much of the plan is used', () => {
    render(
      <AccountSpendTile
        spend={accountSpend({ login: 'acme' })}
        onOpen={vi.fn()}
        onGrantAccess={vi.fn()}
      />,
    );

    const tile = screen.getByRole('button', { name: /acme/ });
    expect(within(tile).getByText('acme')).toBeInTheDocument();
    expect(within(tile).getByText('Team')).toBeInTheDocument();
    expect(within(tile).getByText('Organization')).toBeInTheDocument();
    expect(within(tile).getByTestId('spend-billed')).toHaveTextContent('$0.00');
    expect(within(tile).getByText('$9.00 of $18.00 included')).toBeInTheDocument();
    expect(within(tile).getByText('1,500 min')).toBeInTheDocument();
    expect(within(tile).getByRole('meter', { name: 'Included compute used' })).toHaveAttribute(
      'aria-valuenow',
      '9',
    );
    expect(within(tile).getByRole('img', { name: 'Minutes by runner' })).toBeInTheDocument();
    expect(within(tile).getByRole('img', { name: 'acme' })).toHaveAttribute(
      'src',
      'https://avatars.example/acme',
    );
  });

  it('labels the personal account as such', () => {
    render(
      <AccountSpendTile
        spend={accountSpend({ login: 'octocat', kind: 'user', plan: { key: 'pro', label: 'Pro' } })}
        onOpen={vi.fn()}
        onGrantAccess={vi.fn()}
      />,
    );

    expect(screen.getByText('Personal')).toBeInTheDocument();
    expect(screen.getByText('Pro')).toBeInTheDocument();
  });

  it('turns red and says so once GitHub bills past the plan', () => {
    render(
      <AccountSpendTile
        spend={accountSpend({ login: 'acme', billedUsd: 6.2, includedUsedUsd: 18 })}
        onOpen={vi.fn()}
        onGrantAccess={vi.fn()}
      />,
    );

    expect(screen.getByTestId('spend-billed')).toHaveTextContent('$6.20');
    expect(screen.getByTestId('spend-billed')).toHaveAttribute('data-tone', 'destructive');
    expect(screen.getByText('Over the included compute')).toBeInTheDocument();
  });

  it('opens the details when clicked', async () => {
    const onOpen = vi.fn();
    render(
      <AccountSpendTile
        spend={accountSpend({ login: 'acme' })}
        onOpen={onOpen}
        onGrantAccess={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: /acme/ }));

    expect(onOpen).toHaveBeenCalledWith('acme');
  });

  it('falls back to the first letter when there is no avatar', () => {
    render(
      <AccountSpendTile
        spend={accountSpend({ login: 'labs', avatarUrl: null })}
        onOpen={vi.fn()}
        onGrantAccess={vi.fn()}
      />,
    );

    expect(screen.getByText('L')).toBeInTheDocument();
  });

  it('keeps a hidden plan from reading as a guess', () => {
    render(
      <AccountSpendTile
        spend={accountSpend({ login: 'acme', plan: null, includedUsd: null, includedUsedUsd: 0 })}
        onOpen={vi.fn()}
        onGrantAccess={vi.fn()}
      />,
    );

    expect(screen.getByText('Plan hidden')).toBeInTheDocument();
    expect(screen.getByText('$9.00 used')).toBeInTheDocument();
  });

  it('locks an org whose billing is only for owners, with a way to grant access', async () => {
    const onGrantAccess = vi.fn();
    const onOpen = vi.fn();
    render(
      <AccountSpendTile
        spend={accountSpend({
          login: 'corp',
          plan: null,
          access: 'no-access',
          message: 'Only owners and billing managers can see what this organization spends.',
          minutes: 0,
          skus: [],
          repos: [],
        })}
        onOpen={onOpen}
        onGrantAccess={onGrantAccess}
      />,
    );

    const tile = screen.getByRole('article', { name: 'corp' });
    expect(within(tile).getByText(/owners and billing managers/)).toBeInTheDocument();
    expect(within(tile).queryByRole('meter')).toBeNull();
    await userEvent.click(within(tile).getByRole('button', { name: 'Grant access' }));
    expect(onGrantAccess).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('offers the GitHub billing page for an account it cannot read usage for', async () => {
    const bridge = installRunovaBridge();
    render(
      <AccountSpendTile
        spend={accountSpend({
          login: 'legacy',
          access: 'unavailable',
          message: 'GitHub only reports usage for accounts on its current billing platform.',
        })}
        onOpen={vi.fn()}
        onGrantAccess={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Grant access' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Open billing on GitHub' }));
    expect(bridge.$fn('shell.openExternal')).toHaveBeenCalledWith(
      'https://github.com/organizations/legacy/settings/billing',
    );
  });
});

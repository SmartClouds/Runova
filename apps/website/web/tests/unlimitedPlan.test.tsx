// @vitest-environment jsdom
import './setup/dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import AccountTypesEditor from '../src/components/admin/AccountTypesEditor';
import { UserPlanPanel } from '../src/components/admin/UserPlanPanel';
import type { AccountType } from '../src/lib/billing';
import { fakeFetch, json } from './helpers/fakeAdminFetch';

const FREE: AccountType = {
  id: 1,
  key: 'free',
  name: 'Free',
  description: '',
  features: [],
  sortOrder: 0,
  isFree: true,
  isActive: true,
  highlight: false,
  maxCloudMonitors: 1,
  minIntervalSec: 300,
  historyDays: 7,
  encryptedItems: false,
  monthlyPriceCents: null,
  yearlyPriceCents: null,
  currency: 'usd',
  version: '1',
};
const GO: AccountType = {
  ...FREE,
  id: 2,
  key: 'go',
  name: 'Go',
  isFree: false,
  maxCloudMonitors: 10,
  monthlyPriceCents: 500,
};
const PARTNER: AccountType = {
  ...GO,
  id: 101,
  key: 'partner',
  name: 'Partner',
  isActive: false,
  maxCloudMonitors: null,
  monthlyPriceCents: null,
};

const TYPES = 'GET /api/v1/account-types?includeInactive=true';

describe('a plan with no limit on online monitors', () => {
  it('is made with the Unlimited switch', async () => {
    const api = fakeFetch({
      [TYPES]: json([FREE, GO]),
      'POST /api/v1/account-types': json(PARTNER, { status: 201 }),
    });
    const user = userEvent.setup();
    render(<AccountTypesEditor />);

    await user.click(await screen.findByRole('button', { name: 'New account type' }));
    await user.type(screen.getByLabelText('Key'), 'partner');
    await user.type(screen.getByLabelText('Name'), 'Partner');
    expect(screen.getByLabelText('Online monitors')).toBeEnabled();
    await user.click(screen.getByRole('checkbox', { name: 'Unlimited' }));
    expect(screen.getByLabelText('Online monitors')).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Make type' }));

    await waitFor(() => expect(api.calls('POST /api/v1/account-types')).toHaveLength(1));
    expect(api.calls('POST /api/v1/account-types')[0].json()).toMatchObject({
      key: 'partner',
      maxCloudMonitors: null,
    });
  });

  it('opens with the switch on, and gets a number again once it is off', async () => {
    const api = fakeFetch({
      [TYPES]: json([FREE, PARTNER]),
      'PATCH /api/v1/account-types/101': json({ ...PARTNER, maxCloudMonitors: 25 }),
    });
    const user = userEvent.setup();
    render(<AccountTypesEditor />);

    await user.click(await screen.findByRole('button', { name: 'Edit Partner' }));
    const unlimited = screen.getByRole('checkbox', { name: 'Unlimited' });
    expect(unlimited).toBeChecked();
    await user.click(unlimited);
    await user.type(screen.getByLabelText('Online monitors'), '25');
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    await waitFor(() => expect(api.calls('PATCH /api/v1/account-types/101')).toHaveLength(1));
    expect(api.calls('PATCH /api/v1/account-types/101')[0].json()).toMatchObject({
      maxCloudMonitors: 25,
    });
  });

  it('is told apart on the page of a user and given to them with no end', async () => {
    const path = '/api/v1/users/7/subscriptions/current';
    const api = fakeFetch({
      [TYPES]: json([FREE, GO, PARTNER]),
      [`GET ${path}`]: json({ accountType: FREE, subscription: null }),
      [`PUT ${path}`]: json({
        accountType: PARTNER,
        subscription: {
          id: 9,
          accountTypeId: 101,
          provider: 'manual',
          status: 'active',
          startedAt: '2026-12-14T08:00:00Z',
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          endedAt: null,
        },
      }),
    });
    const user = userEvent.setup();
    render(<UserPlanPanel userId={7} />);

    expect(await screen.findByText('Free · 1 online monitor')).toBeVisible();
    const select = screen.getByLabelText('Give them');
    await waitFor(() => expect(select).toHaveAccessibleDescription('10 online monitors'));
    await user.selectOptions(select, 'Partner (archived)');
    expect(select).toHaveAccessibleDescription('Unlimited online monitors');
    await user.click(screen.getByRole('button', { name: 'Give plan' }));

    expect(
      await screen.findByText(
        'Partner · Unlimited online monitors · Given by Runova · No end date',
      ),
    ).toBeVisible();
    expect(api.calls(`PUT ${path}`)[0].json()).toEqual({ accountTypeId: 101, endsAt: null });
  });
});

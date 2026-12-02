// @vitest-environment jsdom
import './setup/dom';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import PaymentsList from '../src/components/admin/PaymentsList';
import type { AdminPayment } from '../src/lib/billing';
import { fakeFetch, json, problem } from './helpers/fakeAdminFetch';

const PAYMENT: AdminPayment = {
  id: 5,
  userId: 12,
  email: 'ada@example.com',
  orderId: 'rnv-5',
  provider: 'nowpayments',
  accountTypeId: 2,
  accountTypeName: 'Pro',
  months: 3,
  amountCents: 2700,
  currency: 'usd',
  status: 'pending',
  providerStatus: 'confirming',
  createdAt: '2026-11-06T08:00:00.000Z',
  paidAt: null,
};

const page = (items: unknown[], at = 1, totalPages = 1, totalItems = items.length) =>
  json({ items, page: at, pageSize: 20, totalItems, totalPages });

const FIRST = 'GET /api/v1/payments?page=1&pageSize=20';

beforeEach(() => {
  window.history.replaceState(null, '', '/admin/plans/payments');
});

describe('PaymentsList', () => {
  it('lists who paid what and how it went', async () => {
    fakeFetch({ [FIRST]: page([PAYMENT, { ...PAYMENT, id: 6, email: null, months: null }]) });
    render(<PaymentsList />);

    const link = await screen.findByRole('link', { name: 'ada@example.com' });
    expect(link).toHaveAttribute('href', '/admin/users/12');
    const row = link.closest('tr') as HTMLElement;
    expect(within(row).getByText('Pro · 3 mo')).toBeVisible();
    expect(row).toHaveTextContent('Crypto');
    expect(row).toHaveTextContent('$27');
    expect(row).toHaveTextContent('Waiting for payment (confirming)');
    expect(screen.getByRole('link', { name: 'Account 12' })).toBeVisible();
    expect(screen.getByRole('columnheader', { name: 'When' })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    expect(screen.getByText('Showing 1-2 of 2')).toBeVisible();
  });

  it('sorts and filters through the API, keeping both in the address', async () => {
    const api = fakeFetch({
      [FIRST]: page([PAYMENT]),
      'GET /api/v1/payments?sort=-amountCents&page=1&pageSize=20': page([PAYMENT]),
      'GET /api/v1/payments?status=failed&sort=-amountCents&page=1&pageSize=20': page([]),
    });
    const user = userEvent.setup();
    render(<PaymentsList />);
    await screen.findByRole('link', { name: 'ada@example.com' });

    await user.click(screen.getByRole('button', { name: 'Amount' }));
    expect(await screen.findByRole('link', { name: 'ada@example.com' })).toBeVisible();
    expect(window.location.search).toBe('?sort=-amountCents');

    await user.selectOptions(screen.getByLabelText('Status'), 'failed');
    expect(await screen.findByText('No payments match this status.')).toBeVisible();
    expect(window.location.search).toBe('?status=failed&sort=-amountCents');
    expect(
      api.calls('GET /api/v1/payments?status=failed&sort=-amountCents&page=1&pageSize=20'),
    ).toHaveLength(1);
  });

  it('pages, and takes the page size the reader picks from the first page', async () => {
    window.history.replaceState(null, '', '/admin/plans/payments?page=2');
    fakeFetch({
      'GET /api/v1/payments?page=2&pageSize=20': page([PAYMENT], 2, 3, 41),
      'GET /api/v1/payments?page=1&pageSize=50': page([PAYMENT], 1, 1, 41),
    });
    const user = userEvent.setup();
    render(<PaymentsList />);
    expect(await screen.findByText('Page 2 of 3')).toBeVisible();
    expect(screen.getByText('Showing 21-21 of 41')).toBeVisible();

    await user.selectOptions(screen.getByLabelText('Per page'), '50');

    expect(await screen.findByText('Showing 1-1 of 41')).toBeVisible();
    expect(window.location.search).toBe('?pageSize=50');
  });

  it('goes to the last page when the one asked for is past the end', async () => {
    window.history.replaceState(null, '', '/admin/plans/payments?page=9');
    fakeFetch({
      'GET /api/v1/payments?page=9&pageSize=20': page([], 9, 2, 21),
      'GET /api/v1/payments?page=2&pageSize=20': page([PAYMENT], 2, 2, 21),
    });
    render(<PaymentsList />);

    expect(await screen.findByRole('link', { name: 'ada@example.com' })).toBeVisible();
    expect(window.location.search).toBe('?page=2');
  });

  it('says what went wrong, and no longer once a later load works', async () => {
    fakeFetch({
      [FIRST]: problem(503, 'unavailable', { detail: 'The database is not answering.' }),
      'GET /api/v1/payments?status=paid&page=1&pageSize=20': page([PAYMENT]),
    });
    const user = userEvent.setup();
    render(<PaymentsList />);
    expect(await screen.findByRole('alert')).toHaveTextContent('The database is not answering.');
    expect(screen.queryByRole('table')).toBeNull();

    await user.selectOptions(screen.getByLabelText('Status'), 'paid');

    expect(await screen.findByRole('link', { name: 'ada@example.com' })).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

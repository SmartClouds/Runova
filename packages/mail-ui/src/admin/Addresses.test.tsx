import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { MailRequest } from '../api/client';
import { FakeMail, Refusal, show } from '../testing/mail';
import { aDomain, anAddress, aPerson } from '../testing/samples';
import { Addresses } from './Addresses';

const PEOPLE = {
  items: [aPerson(), aPerson({ id: 'robin', displayName: 'Robin', email: 'robin@example.com' })],
  next: null,
  total: 2,
};
const answers = {
  'GET /admin/domains': {
    domains: [aDomain(), aDomain({ id: 'd2', name: 'other.org' })],
    available: [],
    problem: null,
  },
  'GET /admin/people': PEOPLE,
  'GET /admin/addresses': { items: [anAddress()], next: null, total: 1 },
};

describe('the addresses', () => {
  it('makes one for a team', async () => {
    const mail = new FakeMail({ ...answers, 'POST /admin/addresses': anAddress() });
    const { user } = show(<Addresses />, mail);

    await screen.findByRole('button', { name: 'hello@example.com' });
    await user.click(screen.getByRole('button', { name: 'Add an address' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(screen.getByLabelText('Address'), 'team');
    await user.click(await screen.findByRole('button', { name: /Kim/ }));
    await user.click(screen.getByRole('button', { name: /Robin/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mail.sent('POST /admin/addresses')).toEqual([
        { address: 'team@example.com', personIds: ['kim', 'robin'] },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('says which field is wrong', async () => {
    const mail = new FakeMail({
      ...answers,
      'POST /admin/addresses': new Refusal(400, 'validation-failed', 'No.', {
        errors: { address: ['An address cannot have a plus sign.'] },
      }),
    });
    const { user } = show(<Addresses />, mail);

    await screen.findByRole('button', { name: 'hello@example.com' });
    await user.click(screen.getByRole('button', { name: 'Add an address' }));
    await user.type(screen.getByLabelText('Address'), 'a+b');
    await user.click(await screen.findByRole('button', { name: /Kim/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('An address cannot have a plus sign.')).toBeVisible();
    expect(screen.getByLabelText('Address')).toHaveAttribute('aria-invalid', 'true');
  });

  it('takes somebody out of one, and removes it', async () => {
    const both = anAddress({
      people: PEOPLE.items.map(({ id, email, displayName }) => ({ id, email, displayName })),
    });
    const mail = new FakeMail({
      ...answers,
      'GET /admin/addresses': { items: [both], next: null, total: 1 },
      'PUT /admin/addresses/a1': anAddress(),
      'DELETE /admin/addresses/a1': undefined,
    });
    const { user } = show(<Addresses />, mail);

    expect(await screen.findByText('2 people')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'hello@example.com' }));
    await user.click(screen.getByRole('button', { name: 'Take out Robin' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(mail.sent('PUT /admin/addresses/a1')).toEqual([{ personIds: ['kim'] }]),
    );

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'hello@example.com' }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(await screen.findByRole('button', { name: 'Remove it' }));
    expect(await screen.findByText('hello@example.com is removed.')).toBeInTheDocument();
  });

  it('filters by domain, from the address bar too', async () => {
    const mail = new FakeMail(answers);
    const { user, place } = show(<Addresses />, mail, { at: '/admin/addresses?search=hel' });

    expect(screen.getByLabelText('Find an address')).toHaveValue('hel');
    await user.click(await screen.findByLabelText('Domain'));
    await user.click(await screen.findByRole('option', { name: 'other.org' }));

    await waitFor(() =>
      expect(mail.requests.map((r: MailRequest) => r.path).at(-1)).toMatch(
        /search=hel&domainId=d2/,
      ),
    );
    expect(place.current).toBe('/admin/addresses?search=hel&domain=d2');
  });
});

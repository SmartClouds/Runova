import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DomainListDto } from '../api/types';
import { FakeMail, person, Refusal, show } from '../testing/mail';
import { aDomain, aPerson, someProviders } from '../testing/samples';
import { Domain, Domains } from './Domains';

const list = (change: Partial<DomainListDto> = {}): DomainListDto => ({
  domains: [],
  available: [],
  problem: null,
  ...change,
});

describe('the domains', () => {
  it('adds one with one press', async () => {
    let now = list({ available: [{ name: 'new.org', active: true }] });
    const mail = new FakeMail({
      'GET /admin/domains': () => now,
      'POST /admin/domains': () => {
        now = list({ domains: [aDomain({ name: 'new.org', receiving: 'settingUp' })] });
        return now.domains[0];
      },
    });
    const { user } = show(<Domains />, mail);

    await user.click(await screen.findByRole('button', { name: 'Add new.org' }));

    expect(await screen.findByRole('button', { name: 'new.org' })).toBeVisible();
    expect(screen.getByText('Setting up')).toBeVisible();
    expect(mail.sent('POST /admin/domains')).toEqual([{ name: 'new.org', replace: [] }]);
  });

  it('asks before the mail of another service stops', async () => {
    const mail = new FakeMail({
      'GET /admin/domains': list({ available: [{ name: 'new.org', active: true }] }),
      'POST /admin/domains': ({ json }: { json?: unknown }) =>
        (json as { replace: string[] }).replace.length > 0
          ? aDomain()
          : new Refusal(409, 'in-use', 'No.', {
              conflicts: [{ kind: 'mx', details: ['aspmx.l.google.com'] }],
            }),
    });
    const { user } = show(<Domains />, mail);

    await user.click(await screen.findByRole('button', { name: 'Add new.org' }));
    const question = await screen.findByRole('dialog');
    expect(within(question).getByText('aspmx.l.google.com')).toBeVisible();
    await user.click(within(question).getByRole('button', { name: 'Replace it' }));

    expect(await screen.findByText('new.org is being set up.')).toBeInTheDocument();
  });

  it('says what is wrong with one, and that Cloudflare is not there', async () => {
    show(
      <Domains />,
      new FakeMail({
        'GET /admin/domains': list({
          domains: [aDomain({ receiving: 'broken', problem: 'The MX records are gone.' })],
          problem: 'Cloudflare is not connected.',
        }),
      }),
    );

    expect(await screen.findByText('The MX records are gone.')).toBeVisible();
    expect(screen.getByText('Does not receive')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open Connection' })).toHaveAttribute(
      'href',
      '/admin/connection',
    );
  });

  it('can be tried again when the list did not load', async () => {
    let answer: unknown = new Refusal(400, 'validation-failed', 'The server is upset.');
    const { user } = show(<Domains />, new FakeMail({ 'GET /admin/domains': () => answer }));

    expect(await screen.findByText('The server is upset.')).toBeVisible();
    answer = list();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('No domain yet')).toBeVisible();
  });

  it('filters a long list', async () => {
    const domains = ['a.com', 'b.com', 'c.com', 'd.com', 'e.com', 'f.org'].map((name) =>
      aDomain({ id: name, name }),
    );
    const { user } = show(<Domains />, new FakeMail({ 'GET /admin/domains': list({ domains }) }));

    await user.type(await screen.findByLabelText('Filter domains'), 'ORG');

    expect(screen.getByRole('button', { name: 'f.org' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'a.com' })).not.toBeInTheDocument();
  });
});

describe('one domain', () => {
  const answers = (domain = aDomain()) => ({
    'GET /admin/domains': list({ domains: [domain] }),
    'GET /admin/providers': someProviders(),
    'GET /admin/people': { items: [aPerson()], next: null, total: 1 },
  });

  it('is tested with a message to itself', async () => {
    const mail = new FakeMail({
      ...answers(),
      'POST /admin/doctor/round-trip/d1': {
        id: 'receiving',
        domain: 'example.com',
        state: 'ok',
        detail: 'A test message went through Cloudflare and arrived.',
        canRepair: false,
      },
    });
    const { user } = show(<Domain id="d1" />, mail);

    await user.click(await screen.findByRole('button', { name: 'Test it' }));

    expect(await screen.findByText(/A test message went through/)).toBeVisible();
  });

  it('gives what nobody has to somebody, and takes it back', async () => {
    let domain = aDomain();
    const mail = new FakeMail({
      ...answers(),
      'GET /admin/domains': () => list({ domains: [domain] }),
      'GET /admin/people/kim': aPerson(),
      'PUT /admin/domains/d1/catch-all': ({ json }: { json?: unknown }) => {
        domain = aDomain({ catchAllPersonId: (json as { personId: string | null }).personId });
        return domain;
      },
    });
    const { user } = show(<Domain id="d1" />, mail);

    await user.click(await screen.findByRole('button', { name: 'Give it to somebody' }));
    await user.click(await screen.findByRole('button', { name: /Kim/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Mail to an address nobody has goes to Kim.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Refuse it' }));

    expect(await screen.findByText(/is refused, and its sender is told/)).toBeVisible();
    expect(mail.sent('PUT /admin/domains/d1/catch-all')).toEqual([
      { personId: 'kim' },
      { personId: null },
    ]);
  });

  it('sends with another service', async () => {
    const both = someProviders();
    both.providers.push({ ...both.providers[0]!, id: 'p2', kind: 'brevo', isDefault: false });
    const mail = new FakeMail({
      ...answers(),
      'GET /admin/providers': both,
      'POST /admin/domains/d1/sending': aDomain({ providerId: 'p2' }),
    });
    const { user } = show(<Domain id="d1" />, mail);

    await user.click(await screen.findByLabelText('Sends with'));
    await user.click(await screen.findByRole('option', { name: 'Brevo' }));

    await waitFor(() =>
      expect(mail.sent('POST /admin/domains/d1/sending')).toEqual([
        { providerId: 'p2', replace: [] },
      ]),
    );
  });

  it('is removed after its name was typed', async () => {
    const mail = new FakeMail({ ...answers(), 'DELETE /admin/domains/d1': undefined });
    const { user, place } = show(<Domain id="d1" />, mail, { at: '/admin/domains/d1' });

    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    const yes = await screen.findByRole('button', { name: 'Remove the domain' });
    expect(yes).toBeDisabled();
    await user.type(screen.getByRole('textbox'), 'example.com');
    await user.click(yes);

    await waitFor(() => expect(place.current).toBe('/admin/domains'));
  });

  it('can go only here when Cloudflare does not let it', async () => {
    const mail = new FakeMail({
      ...answers(),
      'DELETE /admin/domains/d1': ({ path }: { path: string }) =>
        path.endsWith('?onlyHere=true')
          ? undefined
          : new Refusal(409, 'cloudflare-not-connected', 'Cloudflare is not connected.'),
    });
    const { user, place } = show(<Domain id="d1" />, mail, { at: '/admin/domains/d1' });

    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    await user.type(await screen.findByRole('textbox'), 'example.com');
    await user.click(screen.getByRole('button', { name: 'Remove the domain' }));
    await user.click(await screen.findByRole('button', { name: 'Remove it only here' }));

    await waitFor(() => expect(place.current).toBe('/admin/domains'));
  });

  it('shows somebody who runs only this domain what they may do', async () => {
    const mail = new FakeMail(answers());
    show(<Domain id="d1" />, mail, { me: person({ role: 'domainAdmin' }) });

    expect(await screen.findByRole('button', { name: 'Give it to somebody' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Test it' })).not.toBeInTheDocument();
    expect(mail.requests.map(({ path }) => path)).not.toContain('/api/v1/admin/providers');
  });

  it('says so when it is gone', async () => {
    show(<Domain id="other" />, new FakeMail(answers()));
    expect(await screen.findByText('This domain is not here')).toBeVisible();
  });
});

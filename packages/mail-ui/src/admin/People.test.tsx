import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { MailRequest } from '../api/client';
import type { PersonDto } from '../api/types';
import { FakeMail, person as me, Refusal, show } from '../testing/mail';
import { aDomain, aPerson } from '../testing/samples';
import { People, Person } from './People';

const DOMAINS = { domains: [aDomain()], available: [], problem: null };
const page = (items: PersonDto[], next: string | null = null) => ({
  items,
  next,
  total: next ? items.length + 1 : items.length,
});

describe('the people', () => {
  it('gives somebody a mailbox, and shows their first password once', async () => {
    const mail = new FakeMail({
      'GET /admin/people': page([]),
      'GET /admin/domains': DOMAINS,
      'POST /admin/people': { person: aPerson(), password: 'aaaaa-bbbbb-ccccc-ddddd' },
    });
    const { user } = show(<People />, mail);

    await user.click(screen.getByRole('button', { name: 'Add somebody' }));
    await user.type(screen.getByLabelText('Name'), 'Kim');
    await user.type(screen.getByLabelText('Email address'), 'kim@example.com');
    await user.clear(screen.getByLabelText('Room for mail, in GB'));
    await user.type(screen.getByLabelText('Room for mail, in GB'), '2');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByText('aaaaa-bbbbb-ccccc-ddddd')).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.getByText('aaaaa-bbbbb-ccccc-ddddd')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'I saved it' }));
    expect(screen.queryByText('aaaaa-bbbbb-ccccc-ddddd')).not.toBeInTheDocument();
    expect(mail.sent('POST /admin/people')).toEqual([
      {
        email: 'kim@example.com',
        displayName: 'Kim',
        role: 'user',
        quotaBytes: 2 * 1024 ** 3,
        domainIds: [],
      },
    ]);
  });

  it('asks which domains a domain admin runs', async () => {
    const mail = new FakeMail({
      'GET /admin/people': page([]),
      'GET /admin/domains': DOMAINS,
      'POST /admin/people': ({ json }: MailRequest) =>
        (json as { domainIds: string[] }).domainIds.length
          ? { person: aPerson(), password: 'secret' }
          : new Refusal(400, 'validation-failed', 'No.', {
              errors: { domainIds: ['Choose the domains they run.'] },
            }),
    });
    const { user } = show(<People />, mail);

    await user.click(screen.getByRole('button', { name: 'Add somebody' }));
    await user.type(screen.getByLabelText('Email address'), 'kim@example.com');
    await user.click(screen.getByLabelText('Role'));
    await user.click(await screen.findByRole('option', { name: 'Domain admin' }));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Choose the domains they run.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'example.com' }));
    await user.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByText('secret')).toBeVisible();
    expect(mail.sent('POST /admin/people').at(-1)).toMatchObject({
      role: 'domainAdmin',
      domainIds: ['d1'],
    });
  });

  it.each([
    ['admin', ['Person', 'Domain admin']],
    ['owner', ['Person', 'Domain admin', 'Admin', 'Owner']],
  ])('offers an %s only the roles they may give', async (role, offered) => {
    const mail = new FakeMail({ 'GET /admin/people': page([]), 'GET /admin/domains': DOMAINS });
    const { user } = show(<People />, mail, { me: me({ role }) });

    await user.click(screen.getByRole('button', { name: 'Add somebody' }));
    await user.click(screen.getByLabelText('Role'));

    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(offered);
  });

  it('finds people, keeps the search in the address, and reads on', async () => {
    const mail = new FakeMail({
      'GET /admin/people': ({ path }: MailRequest) =>
        path.includes('after=x')
          ? page([aPerson({ id: 'b', displayName: 'Robin' })])
          : page([aPerson()], 'x'),
    });
    const { user, place } = show(<People />, mail, { at: '/admin/people' });

    await user.type(screen.getByLabelText('Find people'), 'o');
    await user.click(await screen.findByRole('button', { name: 'Show more' }));

    expect(await screen.findByRole('button', { name: 'Robin' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Kim' })).toBeVisible();
    expect(screen.getByText('2 people')).toBeVisible();
    expect(place.current).toBe('/admin/people?search=o');
    expect(mail.requests.at(-1)?.path).toMatch(/search=o/);
  });
});

describe('a person', () => {
  const answers = (change: Partial<PersonDto> = {}) => ({
    'GET /admin/people/kim': aPerson(change),
    'GET /admin/domains': DOMAINS,
  });

  it('gets a new password after a question', async () => {
    const mail = new FakeMail({
      ...answers(),
      'POST /admin/people/kim/password': { password: 'fresh-one' },
    });
    const { user } = show(<Person id="kim" />, mail);

    await user.click(await screen.findByRole('button', { name: 'New password' }));
    expect(mail.sent('POST /admin/people/kim/password')).toHaveLength(0);
    await user.click(await screen.findByRole('button', { name: 'Make a new one' }));

    expect(await screen.findByText('fresh-one')).toBeVisible();
  });

  it('is turned off and on again, with everything else as it was', async () => {
    let disabledAt: number | null = null;
    const mail = new FakeMail({
      ...answers(),
      'GET /admin/people/kim': () => aPerson({ disabledAt }),
      'PUT /admin/people/kim': ({ json }: MailRequest) => {
        disabledAt = (json as { disabled: boolean }).disabled ? 1 : null;
        return aPerson({ disabledAt });
      },
    });
    const { user } = show(<Person id="kim" />, mail);

    await user.click(await screen.findByRole('button', { name: 'Turn it off' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Turn it off' }),
    );
    expect(await screen.findByText('This account is turned off')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Turn it on' }));
    expect(await screen.findByText('When they leave')).toBeVisible();

    const same = {
      email: 'kim@example.com',
      displayName: 'Kim',
      role: 'user',
      quotaBytes: 5 * 1024 ** 3,
      domainIds: [],
    };
    expect(mail.sent('PUT /admin/people/kim')).toEqual([
      { ...same, disabled: true },
      { ...same, disabled: false },
    ]);
  });

  it('is deleted only after their address was typed', async () => {
    const mail = new FakeMail({ ...answers(), 'DELETE /admin/people/kim': undefined });
    const { user, place } = show(<Person id="kim" />, mail, { at: '/admin/people/kim' });

    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('button', { name: 'Delete everything' })).toBeDisabled();
    await user.type(screen.getByRole('textbox'), 'kim@example.com');
    await user.click(screen.getByRole('button', { name: 'Delete everything' }));

    await waitFor(() => expect(place.current).toBe('/admin/people'));
  });

  it('is signed out, and loses the second step', async () => {
    const mail = new FakeMail({
      ...answers({ twoFactorEnabled: true }),
      'DELETE /admin/people/kim/sessions': undefined,
      'DELETE /admin/people/kim/two-factor': undefined,
    });
    const { user } = show(<Person id="kim" />, mail);

    await user.click(await screen.findByRole('button', { name: 'Sign them out' }));
    expect(await screen.findByText('They are signed out everywhere.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Turn off two-factor' }));
    await user.click(await screen.findByRole('button', { name: 'Turn it off' }));
    expect(await screen.findByText('Two-factor sign-in is off.')).toBeInTheDocument();
  });

  it('keeps its account while its name changes', async () => {
    const mail = new FakeMail({
      ...answers(),
      'PUT /admin/people/kim': aPerson({ displayName: 'Kim B' }),
    });
    const { user } = show(<Person id="kim" />, mail);

    await user.click(await screen.findByRole('button', { name: 'Change' }));
    await user.type(screen.getByLabelText('Name'), ' B');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mail.sent('PUT /admin/people/kim')).toEqual([
        {
          email: 'kim@example.com',
          displayName: 'Kim B',
          role: 'user',
          quotaBytes: 5 * 1024 ** 3,
          domainIds: [],
          disabled: false,
        },
      ]),
    );
  });

  it.each([
    ['somebody above', { canChange: false }, 'kim'],
    ['oneself', {}, 'me'],
  ])('offers nothing dangerous for %s', async (_, change, id) => {
    const mail = new FakeMail({ [`GET /admin/people/${id}`]: aPerson({ id, ...change }) });
    show(<Person id={id} />, mail);

    expect(await screen.findByText('Who they are')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New password' })).not.toBeInTheDocument();
  });
});

import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { FakeMail, person, show } from '../testing/mail';
import { AdminScreens } from './AdminScreens';

const start = (role: string, at: string) => {
  const mail = new FakeMail({
    'GET /admin/domains': { domains: [], available: [], problem: null },
    'GET /admin/people': { items: [], next: null, total: 0 },
    'GET /admin/log': { items: [], next: null },
    'GET /audit': { items: [], next: null },
  });
  return show(
    <Routes>
      <Route path="/admin/*" element={<AdminScreens />} />
    </Routes>,
    mail,
    { at, me: person({ role }) },
  );
};
const menu = () => screen.getAllByRole('button').map((button) => button.textContent);

describe('the panel', () => {
  it('shows an owner everything', () => {
    start('owner', '/admin/log');
    expect(menu()).toEqual(
      expect.arrayContaining([
        'Overview',
        'Domains',
        'People',
        'Addresses',
        'Sending',
        'Log',
        'Activity',
        'Connection',
        'Backups',
        'Notifications and updates',
      ]),
    );
  });

  it('opens a screen and says where one is', async () => {
    const { user, place } = start('owner', '/admin/log');

    expect(screen.getByRole('button', { name: 'Log' })).toHaveAttribute('aria-current', 'true');
    await user.click(screen.getByRole('button', { name: 'Activity' }));

    expect(place.current).toBe('/admin/activity');
    expect(await screen.findByText('Nothing happened yet')).toBeVisible();
    expect(document.title).toBe('Activity - Runova Mail');
  });

  it.each([
    ['domainAdmin', '/admin', '/admin/domains'],
    ['domainAdmin', '/admin/connection', '/admin/domains'],
    ['domainAdmin', '/admin/setup', '/admin/domains'],
  ])('brings a %s at %s to %s', async (role, at, to) => {
    const { place } = start(role, at);
    await waitFor(() => expect(place.current).toBe(to));
  });

  it('shows a domain admin no screen of the server', () => {
    start('domainAdmin', '/admin/domains');
    expect(menu()).not.toEqual(expect.arrayContaining(['Backups']));
    expect(menu()).not.toEqual(expect.arrayContaining(['Overview']));
    expect(screen.queryByRole('heading', { name: 'Server' })).not.toBeInTheDocument();
  });
});

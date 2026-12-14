import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FakeMail, show } from '../testing/mail';
import { aDomain, someProviders } from '../testing/samples';
import { Guide } from './Guide';

describe('the guide', () => {
  it('leads from nothing to a server that receives and sends', async () => {
    let cloudflare = {
      connected: false,
      tokenPage: 'https://dash.cloudflare.com/x',
      rights: [],
      address: null as null | object,
    };
    let domains = {
      domains: [] as ReturnType<typeof aDomain>[],
      available: [] as { name: string; active: boolean }[],
      problem: 'Cloudflare is not connected.' as string | null,
    };
    let providers = someProviders({ providers: [] });
    const mail = new FakeMail({
      'GET /admin/cloudflare': () => cloudflare,
      // Slower than the rest, so a form is gone before everything it changed is read again.
      'GET /admin/domains': () => new Promise((answer) => setTimeout(() => answer(domains), 40)),
      'GET /admin/providers': () => providers,
      'PUT /admin/cloudflare/token': () => {
        cloudflare = { ...cloudflare, connected: true };
        domains = {
          domains: [],
          available: [
            { name: 'example.com', active: true },
            { name: 'second.org', active: true },
          ],
          problem: null,
        };
        return cloudflare;
      },
      'PUT /admin/address': () => {
        const hostname = 'mail.example.com';
        cloudflare = {
          ...cloudflare,
          address: { hostname, url: `https://${hostname}`, state: 'connected', problem: null },
        };
        return cloudflare;
      },
      'POST /admin/domains': () => {
        domains = {
          domains: [aDomain({ receiving: 'ready' })],
          available: [{ name: 'second.org', active: true }],
          problem: null,
        };
        return domains.domains[0];
      },
      'PUT /admin/providers': () => {
        providers = someProviders();
        return providers.providers[0];
      },
    });
    const { user, place, openExternal } = show(<Guide />, mail, {
      at: '/admin/setup',
      hostname: 'quick-words.trycloudflare.com',
    });

    // It says nothing about where somebody is while it does not know.
    expect(screen.getByRole('button', { name: /Done/ })).not.toHaveAttribute('aria-current');
    const token = await screen.findByLabelText('Cloudflare token');
    const steps = within(screen.getByRole('list', { name: 'Steps' }));
    expect(steps.getByRole('button', { name: /Cloudflare/ })).toHaveAttribute('aria-current');
    await user.type(token, 'tok{Enter}');
    expect(await screen.findByDisplayValue('mail.example.com')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Use this address' }));
    await user.click(await screen.findByRole('button', { name: 'Add example.com' }));
    expect(await screen.findByText('Receives')).toBeVisible();
    // It stays there for the next one.
    expect(screen.getByRole('button', { name: 'Add second.org' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Go on' }));
    await user.type(screen.getByLabelText('2. Paste it here'), 'key{Enter}');

    expect(await screen.findByText('That is all')).toBeVisible();
    expect(within(screen.getByLabelText('Steps')).getAllByLabelText('Done')).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: /Open it/ }));
    expect(openExternal).toHaveBeenCalledWith('https://mail.example.com');
    await user.click(screen.getByRole('button', { name: 'Go to the overview' }));
    expect(place.current).toBe('/admin');
  });

  it('goes on where something is missing, and lets one wait', async () => {
    const mail = new FakeMail({
      'GET /admin/cloudflare': {
        connected: true,
        tokenPage: '',
        rights: [],
        address: { hostname: 'm.a.com', url: 'https://m.a.com', state: 'connected', problem: null },
      },
      'GET /admin/domains': { domains: [aDomain()], available: [], problem: null },
      'GET /admin/providers': someProviders({ providers: [] }),
    });
    const { user } = show(<Guide />, mail, { hostname: 'm.a.com' });

    expect(await screen.findByText('Connect a sending service')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Do this later' }));

    expect(screen.getByText('That is all')).toBeVisible();
    expect(screen.queryByText(/From now on/)).not.toBeInTheDocument();
  });
});

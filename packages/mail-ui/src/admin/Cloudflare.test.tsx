import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { MailRequest } from '../api/client';
import type { CloudflareStatusDto } from '../api/types';
import { FakeMail, person, Refusal, show } from '../testing/mail';
import { Connection } from './Connection';

const status = (change: Partial<CloudflareStatusDto> = {}): CloudflareStatusDto => ({
  connected: false,
  tokenPage: 'https://dash.cloudflare.com/profile/api-tokens?x',
  rights: [{ id: 'dns', label: 'Zone > DNS > Edit', purpose: 'change DNS records', group: 'DNS' }],
  address: null,
  ...change,
});
const ADDRESS = {
  hostname: 'mail.example.com',
  url: 'https://mail.example.com',
  state: 'connected',
  problem: null,
};

describe('the connection', () => {
  it('takes a token, then an address', async () => {
    let now = status();
    const mail = new FakeMail({
      'GET /admin/cloudflare': () => now,
      'PUT /admin/cloudflare/token': () => {
        now = status({ connected: true });
        return now;
      },
      'PUT /admin/address': ({ json }: MailRequest) => {
        if ((json as { hostname: string }).hostname === 'mail.nowhere.com') {
          return new Refusal(400, 'validation-failed', 'No.', {
            errors: { hostname: ['No domain of your account fits.'] },
          });
        }
        now = status({ connected: true, address: { ...ADDRESS, state: 'starting' } });
        return now;
      },
    });
    const { user, openExternal } = show(<Connection />, mail);

    expect(await screen.findByText('Connect Cloudflare first.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: /Open Cloudflare/ }));
    expect(openExternal).toHaveBeenCalledWith(now.tokenPage);
    await user.type(screen.getByLabelText('Cloudflare token'), ' secret-token {Enter}');

    await user.type(await screen.findByLabelText('Address'), 'mail.nowhere.com{Enter}');
    expect(await screen.findByText('No domain of your account fits.')).toBeVisible();
    await user.clear(screen.getByLabelText('Address'));
    await user.type(screen.getByLabelText('Address'), 'mail.example.com{Enter}');

    expect(await screen.findByText('https://mail.example.com')).toBeVisible();
    expect(screen.getByText('Connecting')).toBeVisible();
    expect(mail.sent('PUT /admin/cloudflare/token')).toEqual([{ token: 'secret-token' }]);
    expect(screen.queryByDisplayValue('secret-token')).not.toBeInTheDocument();
  });

  it('forgets the token and the address after a question', async () => {
    const mail = new FakeMail({
      'GET /admin/cloudflare': status({ connected: true, address: ADDRESS }),
      'DELETE /admin/cloudflare/token': undefined,
      'DELETE /admin/address': undefined,
    });
    const { user } = show(<Connection />, mail);

    await user.click(await screen.findByRole('button', { name: 'Forget it' }));
    await user.click((await screen.findAllByRole('button', { name: 'Forget it' })).at(-1)!);
    expect(await screen.findByText('The token is forgotten.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove the address' }));
    expect(await screen.findByRole('button', { name: 'Remove it' })).toBeDisabled();
    await user.type(screen.getByRole('textbox'), 'mail.example.com');
    await user.click(screen.getByRole('button', { name: 'Remove it' }));
    expect(await screen.findByText('The address is removed.')).toBeInTheDocument();
  });

  it('says what is wrong with the address, and lets only an owner change it', async () => {
    show(
      <Connection />,
      new FakeMail({
        'GET /admin/cloudflare': status({
          connected: true,
          address: { ...ADDRESS, state: 'failed', problem: 'The tunnel was deleted.' },
        }),
      }),
      { me: person({ role: 'admin' }) },
    );

    expect(await screen.findByText('The tunnel was deleted.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
  });
});

import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { MailRequest } from '../api/client';
import { FakeMail, person, Refusal, show } from '../testing/mail';
import { someProviders } from '../testing/samples';
import { SendingServices } from './SendingServices';

describe('the sending services', () => {
  it('connects one with its key, which is not kept on the page', async () => {
    let list = someProviders({ providers: [] });
    const mail = new FakeMail({
      'GET /admin/providers': () => list,
      'PUT /admin/providers': ({ json }: MailRequest) => {
        if ((json as { key: string }).key === 'bad') {
          return new Refusal(400, 'validation-failed', 'No.', {
            errors: { key: ['Resend does not know this key.'] },
          });
        }
        list = someProviders();
        return list.providers[0];
      },
    });
    const { user, openExternal } = show(<SendingServices />, mail);

    await user.click(await screen.findByRole('button', { name: 'Connect one' }));
    await user.click(screen.getByRole('button', { name: /Open Resend/ }));
    expect(openExternal).toHaveBeenCalledWith('https://resend.com/api-keys');
    await user.type(screen.getByLabelText('2. Paste it here'), 'bad{Enter}');
    expect(await screen.findByText('Resend does not know this key.')).toBeVisible();
    await user.clear(screen.getByLabelText('2. Paste it here'));
    await user.type(screen.getByLabelText('2. Paste it here'), 're_good{Enter}');

    expect(await screen.findByText('Resend is connected.')).toBeInTheDocument();
    expect(await screen.findByText('Usual one')).toBeVisible();
    expect(screen.queryByDisplayValue('re_good')).not.toBeInTheDocument();
  });

  it('forgets a key that was typed for another service', async () => {
    const { user } = show(
      <SendingServices />,
      new FakeMail({ 'GET /admin/providers': someProviders({ providers: [] }) }),
    );

    await user.click(await screen.findByRole('button', { name: 'Connect one' }));
    await user.type(screen.getByLabelText('2. Paste it here'), 're_mine');
    await user.click(screen.getByRole('button', { name: 'Brevo' }));

    expect(screen.getByLabelText('2. Paste it here')).toHaveValue('');
  });

  it('makes another one the usual, and says what does not work', async () => {
    const list = someProviders();
    list.providers.push({
      id: 'p2',
      kind: 'brevo',
      isDefault: false,
      createdAt: 0,
      problem: 'Brevo says the account is on hold.',
      hookProblem: null,
    });
    const mail = new FakeMail({
      'GET /admin/providers': list,
      'POST /admin/providers/p2/default': undefined,
    });
    const { user } = show(<SendingServices />, mail);

    expect(await screen.findByText('Brevo says the account is on hold.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Make it the usual one' }));
    expect(await screen.findByText('New domains send with Brevo.')).toBeInTheDocument();
  });

  it('can be removed when Cloudflare does not answer', async () => {
    const mail = new FakeMail({
      'GET /admin/providers': someProviders(),
      'DELETE /admin/providers/p1': ({ path }: MailRequest) =>
        path.includes('onlyHere') ? undefined : new Refusal(424, 'cloudflare-failed', 'No answer.'),
    });
    const { user } = show(<SendingServices />, mail);

    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    await user.click(await screen.findByRole('button', { name: 'Remove it' }));
    await user.click(await screen.findByRole('button', { name: 'Remove it only here' }));

    expect(await screen.findByText('Resend is removed.')).toBeInTheDocument();
    await waitFor(() =>
      expect(
        mail.requests.filter(({ method }) => method === 'DELETE').map(({ path }) => path),
      ).toEqual(['/api/v1/admin/providers/p1', '/api/v1/admin/providers/p1?onlyHere=true']),
    );
  });

  it('lets an admin look, and an owner change', async () => {
    show(<SendingServices />, new FakeMail({ 'GET /admin/providers': someProviders() }), {
      me: person({ role: 'admin' }),
    });

    expect(await screen.findByText('Resend')).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

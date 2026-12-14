import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FakeMail, person, Refusal, show } from '../testing/mail';
import { Account } from './Account';

const session = (id: string, change = {}) => ({
  id,
  client: 'web',
  name: `Chrome ${id}`,
  createdAt: 0,
  lastSeenAt: 0,
  current: false,
  ...change,
});

describe('the own account', () => {
  it('takes another name', async () => {
    const mail = new FakeMail({
      'GET /me/sessions': [],
      'PATCH /me': person({ displayName: 'Sam B' }),
    });
    const onChanged = vi.fn();
    const { user } = show(<Account onChanged={onChanged} />, mail);

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(screen.getByLabelText('Your name'), ' B{Enter}');

    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(person({ displayName: 'Sam B' })));
    expect(mail.sent('PATCH /me')).toEqual([{ displayName: 'Sam B' }]);
  });

  it('turns the second step on, and shows the recovery codes once', async () => {
    const mail = new FakeMail({
      'GET /me/sessions': [],
      'POST /me/two-factor': { key: 'JBSW Y3DP', uri: 'otpauth://totp/x?secret=JBSWY3DP' },
      'PUT /me/two-factor': ({ json }: { json?: unknown }) =>
        (json as { code: string }).code === '123456'
          ? { recoveryCodes: ['aaaa-1111', 'bbbb-2222'] }
          : new Refusal(400, 'validation-failed', 'No.', {
              errors: { code: ['That code is not right.'] },
            }),
    });
    const onChanged = vi.fn();
    const { user } = show(<Account onChanged={onChanged} />, mail);

    await user.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(await screen.findByRole('img', { name: 'The key as a QR code' })).toHaveAttribute(
      'src',
      expect.stringMatching(/^data:image\/png/),
    );
    expect(screen.getByText('JBSW Y3DP')).toBeVisible();
    await user.type(screen.getByLabelText('Code'), '000000{Enter}');
    expect(await screen.findByText('That code is not right.')).toBeVisible();
    await user.clear(screen.getByLabelText('Code'));
    await user.type(screen.getByLabelText('Code'), '123456{Enter}');

    expect(await screen.findByText(/aaaa-1111\s+bbbb-2222/)).toBeVisible();
    expect(onChanged).toHaveBeenCalledWith(person({ twoFactorEnabled: true }));
  });

  it('turns it off after a question', async () => {
    const mail = new FakeMail({ 'GET /me/sessions': [], 'DELETE /me/two-factor': undefined });
    const onChanged = vi.fn();
    const { user } = show(<Account onChanged={onChanged} />, mail, {
      me: person({ twoFactorEnabled: true }),
    });

    await user.click(screen.getByRole('button', { name: 'Turn off' }));
    await user.click(await screen.findByRole('button', { name: 'Turn it off' }));

    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(person()));
  });

  it('signs other places out', async () => {
    let list = [session('1', { current: true }), session('2'), session('3', { client: 'ios' })];
    const mail = new FakeMail({
      'GET /me/sessions': () => list,
      'DELETE /me/sessions/2': () => {
        list = list.filter(({ id }) => id !== '2');
      },
      'DELETE /me/sessions': () => {
        list = list.slice(0, 1);
      },
    });
    const { user } = show(<Account onChanged={vi.fn()} />, mail);

    expect(await screen.findByText('This one')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Sign out Chrome 1' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign out Chrome 2' }));
    await waitFor(() => expect(screen.queryByText('Chrome 2')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Sign all others out' }));
    await waitFor(() => expect(screen.queryByText('Chrome 3')).not.toBeInTheDocument());
  });
});

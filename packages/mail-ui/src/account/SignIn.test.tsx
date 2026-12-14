import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FakeMail, person, Refusal } from '../testing/mail';
import { SignIn } from './SignIn';

function start(answer: (body: Record<string, unknown>) => unknown) {
  const mail = new FakeMail({
    'POST /auth/sign-in': ({ json }: { json?: unknown }) => answer(json as Record<string, unknown>),
  });
  const onSignedIn = vi.fn();
  render(<SignIn client={mail.client} onSignedIn={onSignedIn} />);
  return { mail, onSignedIn, user: userEvent.setup() };
}

async function enter(user: ReturnType<typeof userEvent.setup>, password = 'right') {
  await user.type(screen.getByLabelText('Email address'), ' sam@example.com');
  await user.type(screen.getByLabelText('Password'), `${password}{Enter}`);
}

describe('signing in', () => {
  it('lets somebody in, and remembers them unless they say no', async () => {
    const { mail, onSignedIn, user } = start(() => person());

    await user.click(screen.getByLabelText('Stay signed in on this computer'));
    await enter(user);

    expect(onSignedIn).toHaveBeenCalledWith(person());
    expect(mail.sent('POST /auth/sign-in')).toEqual([
      { email: 'sam@example.com', password: 'right', remember: false },
    ]);
  });

  it('says what is wrong and keeps the address', async () => {
    const { onSignedIn, user } = start(
      () => new Refusal(401, 'invalid-credentials', 'Check the email address and password.'),
    );

    await enter(user, 'wrong');

    expect(await screen.findByRole('alert')).toHaveTextContent('Check the email address');
    expect(screen.getByLabelText('Email address')).toHaveValue('sam@example.com');
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it('says until when nobody may try', async () => {
    const { user } = start(
      () =>
        new Refusal(423, 'sign-in-blocked', 'Wait.', {
          retryAt: new Date(2026, 11, 14, 15, 30).getTime(),
        }),
    );

    await enter(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(/Try again at 3:30.PM/);
  });

  it('asks for the code of an authenticator app', async () => {
    const { mail, onSignedIn, user } = start(({ code }) =>
      code === '123456' ? person() : new Refusal(401, 'two-factor-required'),
    );

    await enter(user);
    await user.type(await screen.findByLabelText('Code'), '000000{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not right.');
    await user.clear(screen.getByLabelText('Code'));
    await user.type(screen.getByLabelText('Code'), '123456{Enter}');

    expect(onSignedIn).toHaveBeenCalled();
    expect(mail.sent('POST /auth/sign-in').at(-1)).toMatchObject({
      password: 'right',
      code: '123456',
    });
  });

  it('takes a recovery code in its place', async () => {
    const { mail, user } = start(({ recoveryCode }) =>
      recoveryCode ? person() : new Refusal(401, 'two-factor-required'),
    );

    await enter(user);
    await user.click(await screen.findByRole('button', { name: 'Use a recovery code' }));
    await user.type(screen.getByLabelText('Recovery code'), 'abcd-efgh{Enter}');

    expect(mail.sent('POST /auth/sign-in').at(-1)).toMatchObject({ recoveryCode: 'abcd-efgh' });
    expect(mail.sent('POST /auth/sign-in').at(-1)).not.toHaveProperty('code');
  });
});

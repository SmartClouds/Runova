import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { FakeMail, person, Refusal } from '../testing/mail';
import { NewPassword } from './NewPassword';

it('takes a new password, and says what is wrong with one', async () => {
  let refusal: Refusal | null = new Refusal(400, 'validation-failed', 'No.', {
    errors: { newPassword: ['Passwords must be at least 12 characters.'] },
  });
  const mail = new FakeMail({ 'PUT /me/password': () => refusal ?? person() });
  const onChanged = vi.fn();
  const user = userEvent.setup();
  render(<NewPassword client={mail.client} onChanged={onChanged} onSignOut={vi.fn()} />);

  await user.type(screen.getByLabelText('Password you were given'), 'given');
  await user.type(screen.getByLabelText('New password'), 'short');
  await user.click(screen.getByRole('button', { name: 'Save and go on' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('at least 12 characters');
  expect(screen.getByLabelText('New password')).toHaveAttribute('aria-invalid', 'true');

  refusal = null;
  await user.type(screen.getByLabelText('New password'), ' but longer now{Enter}');
  await vi.waitFor(() => expect(onChanged).toHaveBeenCalledWith(person()));
  expect(mail.sent('PUT /me/password').at(-1)).toEqual({
    currentPassword: 'given',
    newPassword: 'short but longer now',
  });
  expect(screen.getByLabelText('New password')).toHaveValue('');
});

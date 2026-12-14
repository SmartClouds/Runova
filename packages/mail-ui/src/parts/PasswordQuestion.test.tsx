import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FakeMail, Refusal, show } from '../testing/mail';
import { useChange } from './mail';

function Remove() {
  const remove = useChange((client) => client.delete('/thing'), { done: 'It is gone.' });
  return (
    <button type="button" onClick={() => remove.mutate()}>
      Remove
    </button>
  );
}

/** A server that wants the password before it removes the thing. */
function guarded(stepUp: (body: { password?: string; code?: string }) => unknown) {
  let known = false;
  return new FakeMail({
    'DELETE /thing': () => (known ? undefined : new Refusal(403, 'step-up-required')),
    'POST /auth/step-up': ({ json }: { json?: unknown }) => {
      const answer = stepUp(json as { password?: string });
      known = answer === undefined;
      return answer;
    },
  });
}

describe('the password question', () => {
  it('is asked once, and then the thing is done', async () => {
    const mail = guarded(({ password }) =>
      password === 'right' ? undefined : new Refusal(401, 'invalid-credentials', 'That is not it.'),
    );
    const { user } = show(<Remove />, mail);

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.type(await screen.findByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('That is not it.')).toBeVisible();
    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), 'right{Enter}');

    expect(await screen.findByText('It is gone.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('asks for the code when there is one', async () => {
    const mail = guarded(({ code }) =>
      code === '123456' ? undefined : new Refusal(401, 'two-factor-required'),
    );
    const { user } = show(<Remove />, mail);

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.type(await screen.findByLabelText('Password'), 'right{Enter}');
    await user.type(await screen.findByLabelText('Code'), '123456{Enter}');

    expect(await screen.findByText('It is gone.')).toBeInTheDocument();
    expect(mail.sent('POST /auth/step-up')).toEqual([
      { password: 'right' },
      { password: 'right', code: '123456' },
    ]);
  });

  it('closed, it does nothing and says nothing', async () => {
    const mail = guarded(() => undefined);
    const { user } = show(<Remove />, mail);

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await screen.findByLabelText('Password');
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByLabelText('Password')).not.toBeInTheDocument());
    expect(mail.sent('DELETE /thing')).toHaveLength(1);
    expect(screen.queryByText('What went wrong.')).not.toBeInTheDocument();
  });
});

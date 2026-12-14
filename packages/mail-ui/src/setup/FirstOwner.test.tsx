import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { MailRequest } from '../api/client';
import type { RestoreStateDto } from '../api/types';
import { newQueryClient } from '../parts/mail';
import { FakeMail, person, Refusal } from '../testing/mail';
import { FirstOwner } from './FirstOwner';

function start(answers: ConstructorParameters<typeof FakeMail>[0]) {
  const mail = new FakeMail(answers);
  const [onSignedIn, onRestored] = [vi.fn(), vi.fn()];
  render(
    <QueryClientProvider client={newQueryClient()}>
      <TooltipProvider>
        <FirstOwner client={mail.client} onSignedIn={onSignedIn} onRestored={onRestored} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { mail, onSignedIn, onRestored, user: userEvent.setup() };
}
type User = ReturnType<typeof userEvent.setup>;

describe('an empty server', () => {
  it('gets its owner, who is signed in at once', async () => {
    let right = false;
    const { mail, onSignedIn, user } = start({
      'POST /setup': () =>
        right
          ? person()
          : new Refusal(400, 'validation-failed', 'No.', {
              errors: { code: ['That setup code is not right.'] },
            }),
      'POST /auth/sign-in': person(),
    });

    await user.type(screen.getByLabelText('Setup code'), 'ABCD-EFGH');
    await user.type(screen.getByLabelText('Your name'), 'Sam');
    await user.type(screen.getByLabelText('Email address'), 'sam@example.com');
    await user.type(screen.getByLabelText('Password'), 'a long password{Enter}');
    expect(await screen.findByText('That setup code is not right.')).toBeVisible();
    right = true;
    await user.click(screen.getByRole('button', { name: 'Make my account' }));

    await vi.waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(person()));
    expect(mail.sent('POST /setup').at(-1)).toEqual({
      code: 'ABCD-EFGH',
      displayName: 'Sam',
      email: 'sam@example.com',
      password: 'a long password',
    });
    expect(mail.sent('POST /auth/sign-in')).toEqual([
      { email: 'sam@example.com', password: 'a long password', remember: true },
    ]);
  });
});

describe('restoring a backup', () => {
  const BACKUP = { name: 'b1', at: 0, size: 5000, here: false, there: true };
  const toKey = async (user: User) => {
    await user.click(screen.getByRole('button', { name: 'Restore a backup instead' }));
    await user.type(screen.getByLabelText('Setup code'), 'ABCD');
    await user.type(screen.getByLabelText('Address of the store'), 'https://s3.example.net');
    await user.type(screen.getByLabelText('Bucket'), 'mail');
    await user.type(screen.getByLabelText('Access key'), 'AK');
    await user.type(screen.getByLabelText('Secret key'), 'SK{Enter}');
  };
  const state = (change: Partial<RestoreStateDto>): RestoreStateDto => ({
    step: 'files',
    done: 0,
    total: 0,
    missing: 0,
    problem: null,
    isReady: false,
    ...change,
  });

  it('goes on until the server is back', async () => {
    const looks: unknown[] = [
      state({ done: 1, total: 4 }),
      state({ isReady: true }),
      new Refusal(404, 'not-found'),
    ];
    let back = false;
    const { mail, onRestored, user } = start({
      'POST /setup/backups': [BACKUP],
      'POST /setup/restore': undefined,
      'GET /setup/restore': () => {
        if (looks.length > 1) return looks.shift();
        back = true;
        return looks[0];
      },
      'GET /health': () => ({ status: 'ok', version: '1', setupRequired: !back }),
    });

    await toKey(user);
    await user.type(await screen.findByLabelText('Recovery key'), ' KEY {Enter}');

    expect(await screen.findByText('Bringing the mail files back: 1 of 4')).toBeVisible();
    await vi.waitFor(() => expect(onRestored).toHaveBeenCalled(), { timeout: 5000 });
    expect(mail.sent('POST /setup/restore')).toEqual([
      expect.objectContaining({ code: 'ABCD', key: 'KEY', name: 'b1', allowMissing: false }),
    ]);
  });

  it('shows what is wrong with the place at its field, and an empty one', async () => {
    let answer: unknown = new Refusal(400, 'validation-failed', 'No.', {
      errors: { 'place.bucket': ['The store has no bucket with this name.'] },
    });
    const { user } = start({ 'POST /setup/backups': () => answer });

    await toKey(user);
    expect(await screen.findByText('The store has no bucket with this name.')).toBeVisible();
    expect(screen.getByLabelText('Bucket')).toHaveAttribute('aria-invalid', 'true');
    answer = [];
    await user.click(screen.getByRole('button', { name: 'Find my backups' }));

    expect(await screen.findByText('There is no backup at this place.')).toBeVisible();
  });

  it('can go on without files that are gone', async () => {
    let allowed = false;
    const { mail, user } = start({
      'POST /setup/backups': [BACKUP],
      'POST /setup/restore': ({ json }: MailRequest) => {
        allowed = (json as { allowMissing: boolean }).allowMissing;
      },
      'GET /setup/restore': () =>
        allowed
          ? state({ done: 1, total: 2 })
          : state({ problem: 'Two mail files are missing.', missing: 2 }),
    });

    await toKey(user);
    await user.type(await screen.findByLabelText('Recovery key'), 'KEY{Enter}');
    expect(await screen.findByText('Two mail files are missing.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Go on without them' }));

    expect(await screen.findByText('Bringing the mail files back: 1 of 2')).toBeVisible();
    expect(mail.sent('POST /setup/restore')).toHaveLength(2);
  });
});

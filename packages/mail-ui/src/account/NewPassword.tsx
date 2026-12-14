import { type SubmitEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { SecretInput } from '@/components/ui/secret-input';
import type { MailClient } from '../api/client';
import type { AccountDto } from '../api/types';
import { Field } from '../parts/Field';
import { fieldErrors } from '../parts/mail';
import { AuthCard } from './AuthCard';

export const PASSWORD_HINT =
  'At least 12 characters. A few words in a row are easy to keep in mind.';

/** The two fields of a new password, for the page that asks for one and for the account. */
export function PasswordForm({
  client,
  currentLabel = 'Current password',
  submitLabel = 'Change password',
  onChanged,
}: {
  client: MailClient;
  currentLabel?: string;
  submitLabel?: string;
  onChanged: (me: AccountDto) => void;
}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const wrong = fieldErrors(error, ['currentPassword', 'newPassword']);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const me = await client.put<AccountDto>('/me/password', {
        currentPassword: current,
        newPassword: next,
      });
      setCurrent('');
      setNext('');
      onChanged(me);
    } catch (caught) {
      setError(caught);
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label={currentLabel} error={wrong.currentPassword}>
        {(control) => (
          <SecretInput
            {...control}
            value={current}
            onChange={setCurrent}
            autoComplete="current-password"
            required
          />
        )}
      </Field>
      <Field label="New password" hint={PASSWORD_HINT} error={wrong.newPassword ?? wrong.rest}>
        {(control) => (
          <SecretInput
            {...control}
            value={next}
            onChange={setNext}
            autoComplete="new-password"
            required
          />
        )}
      </Field>
      <Button type="submit" disabled={busy || !current || !next}>
        {busy ? 'Saving' : submitLabel}
      </Button>
    </form>
  );
}

/** Somebody signed in with a password that was made for them. */
export function NewPassword({
  client,
  onChanged,
  onSignOut,
}: {
  client: MailClient;
  onChanged: (me: AccountDto) => void;
  onSignOut: () => void;
}) {
  return (
    <AuthCard
      title="Choose your own password"
      description="The one you signed in with was made for you, and only works once."
      footer={
        <Button variant="ghost" size="sm" onClick={onSignOut}>
          Sign out
        </Button>
      }
    >
      <PasswordForm
        client={client}
        currentLabel="Password you were given"
        submitLabel="Save and go on"
        onChanged={onChanged}
      />
    </AuthCard>
  );
}

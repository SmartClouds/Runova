import { type SubmitEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
import { AuthCard } from '../account/AuthCard';
import { PASSWORD_HINT } from '../account/NewPassword';
import type { MailClient } from '../api/client';
import type { AccountDto } from '../api/types';
import { Field } from '../parts/Field';
import { fieldErrors } from '../parts/mail';
import { Restore } from './Restore';

export const CODE_HINT = 'The installer printed it. It is in the log of the server, too.';

/** A server that has nobody yet. The first person makes themselves the owner, or brings a backup. */
export function FirstOwner({
  client,
  onSignedIn,
  onRestored,
}: {
  client: MailClient;
  onSignedIn: (me: AccountDto) => void;
  onRestored: () => void;
}) {
  const [restoring, setRestoring] = useState(false);
  const [form, setForm] = useState({ code: '', displayName: '', email: '', password: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const wrong = fieldErrors(error, ['code', 'email', 'password']);

  if (restoring) {
    return <Restore client={client} onBack={() => setRestoring(false)} onDone={onRestored} />;
  }

  const set = (name: keyof typeof form) => (value: string) => setForm({ ...form, [name]: value });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { email, password } = form;
      await client.post<AccountDto>('/setup', form);
      onSignedIn(
        await client.post<AccountDto>('/auth/sign-in', { email, password, remember: true }),
      );
    } catch (caught) {
      setError(caught);
      setBusy(false);
    }
  }

  return (
    <AuthCard
      title="Welcome to Runova Mail"
      description="Make your account first. It is the owner of this server."
      footer={
        <Button variant="ghost" size="sm" onClick={() => setRestoring(true)}>
          Restore a backup instead
        </Button>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Setup code" hint={CODE_HINT} error={wrong.code}>
          {(control) => (
            <Input
              {...control}
              value={form.code}
              onChange={(event) => set('code')(event.target.value)}
              placeholder="XXXX-XXXX-XXXX-XXXX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="font-mono"
              autoFocus
              required
            />
          )}
        </Field>
        <Field label="Your name">
          {(control) => (
            <Input
              {...control}
              value={form.displayName}
              onChange={(event) => set('displayName')(event.target.value)}
              autoComplete="name"
              required
            />
          )}
        </Field>
        <Field
          label="Email address"
          hint="At a domain you want to use here, or any other."
          error={wrong.email}
        >
          {(control) => (
            <Input
              {...control}
              type="email"
              value={form.email}
              onChange={(event) => set('email')(event.target.value)}
              autoComplete="username"
              required
            />
          )}
        </Field>
        <Field label="Password" hint={PASSWORD_HINT} error={wrong.password ?? wrong.rest}>
          {(control) => (
            <SecretInput
              {...control}
              value={form.password}
              onChange={set('password')}
              autoComplete="new-password"
              required
            />
          )}
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          {busy ? 'Setting up' : 'Make my account'}
        </Button>
      </form>
    </AuthCard>
  );
}

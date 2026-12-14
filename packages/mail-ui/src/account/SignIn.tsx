import { type SubmitEvent, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SecretInput } from '@/components/ui/secret-input';
import { type MailClient, MailProblem, wordsOf } from '../api/client';
import type { AccountDto, SignInRequest } from '../api/types';
import { Field } from '../parts/Field';
import { AuthCard } from './AuthCard';

/** What to say when nobody may try for a while. */
const blocked = (until: number): string =>
  `Too many wrong tries. Try again at ${new Date(until).toLocaleTimeString('en', { timeStyle: 'short' })}.`;

/** Signing in to the mail server in a browser. */
export function SignIn({
  client,
  onSignedIn,
}: {
  client: MailClient;
  onSignedIn: (me: AccountDto) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [step, setStep] = useState<'password' | 'code' | 'recovery'>('password');
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rememberId = useId();

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    const request: SignInRequest = {
      email: email.trim(),
      password,
      remember,
      ...(step === 'code' && { code: code.trim() }),
      ...(step === 'recovery' && { recoveryCode: code.trim() }),
    };
    try {
      onSignedIn(await client.post<AccountDto>('/auth/sign-in', request));
    } catch (error) {
      if (error instanceof MailProblem && error.slug === 'two-factor-required') {
        if (step === 'password') setStep('code');
        else setProblem('That code is not right.');
      } else if (error instanceof MailProblem && error.retryAt) {
        setProblem(blocked(error.retryAt));
      } else {
        setProblem(wordsOf(error));
      }
      setBusy(false);
    }
  }

  const other = (next: typeof step) => {
    setStep(next);
    setCode('');
    setProblem(null);
  };

  if (step !== 'password') {
    const recovery = step === 'recovery';
    return (
      <AuthCard
        title="One more step"
        description={
          recovery
            ? 'Enter one of the recovery codes you saved. Each works once.'
            : 'Enter the code from your authenticator app.'
        }
      >
        <form key={step} onSubmit={submit} className="space-y-4">
          <Field label={recovery ? 'Recovery code' : 'Code'} error={problem ?? undefined}>
            {(control) => (
              <Input
                {...control}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="one-time-code"
                inputMode={recovery ? 'text' : 'numeric'}
                className="text-center font-mono tracking-widest"
                autoFocus
                required
              />
            )}
          </Field>
          <Button type="submit" size="lg" className="w-full" disabled={busy || !code.trim()}>
            {busy ? 'Checking' : 'Sign in'}
          </Button>
          <div className="flex justify-between gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => other('password')}>
              Back
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => other(recovery ? 'code' : 'recovery')}
            >
              {recovery ? 'Use the app instead' : 'Use a recovery code'}
            </Button>
          </div>
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Sign in to Runova Mail" description="With your address on this server.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email address">
          {(control) => (
            <Input
              {...control}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="username"
              autoFocus
              required
            />
          )}
        </Field>
        <Field label="Password" error={problem ?? undefined}>
          {(control) => (
            <SecretInput
              {...control}
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
              required
            />
          )}
        </Field>
        <div className="flex items-center gap-2.5">
          <Checkbox
            id={rememberId}
            checked={remember}
            onCheckedChange={(checked) => setRemember(checked === true)}
          />
          <Label htmlFor={rememberId} className="font-normal text-muted-foreground">
            Stay signed in on this computer
          </Label>
        </div>
        <Button type="submit" size="lg" className="w-full" disabled={busy || !email || !password}>
          {busy ? 'Signing in' : 'Sign in'}
        </Button>
      </form>
    </AuthCard>
  );
}

import { AuthCard, Field } from '@runova/mail-ui';
import type { MailServerView, MailSignInResult } from '@shared/mail/bridge';
import { type SubmitEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';

type Refusal = Extract<MailSignInResult, { ok: false }>;

/** Signs this computer in to a mail server: one that is new here, or one that asks for it again. */
export function ConnectMail({
  server = null,
  onConnected,
  onBack,
}: {
  server?: MailServerView | null;
  onConnected: (server: MailServerView) => void;
  onBack?: { label: string; go: () => void };
}): React.JSX.Element {
  const [form, setForm] = useState({ url: '', email: server?.email ?? '', password: '' });
  const [step, setStep] = useState<'password' | 'code' | 'recovery'>('password');
  const [code, setCode] = useState('');
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (name: keyof typeof form) => (value: string) => {
    setForm((now) => ({ ...now, [name]: value }));
  };
  const said = (field: Refusal['field']) =>
    refusal?.field === field ? refusal?.message : undefined;

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setRefusal(null);
    try {
      const result = await window.runova.mail.signIn({
        server: server?.id ?? null,
        ...form,
        ...(step === 'code' && { code: code.trim() }),
        ...(step === 'recovery' && { recoveryCode: code.trim() }),
      });
      if (result.ok) return onConnected(result.server);
      if (result.needsCode && step === 'password') setStep('code');
      else setRefusal(result.needsCode ? { ...result, field: 'code' } : result);
    } catch (error) {
      setRefusal({
        ok: false,
        field: server ? 'password' : 'url',
        message: error instanceof Error ? error.message : 'It did not work. Try again.',
      });
    }
    setBusy(false);
  }

  const turn = (next: typeof step) => {
    setStep(next);
    setCode('');
    setRefusal(null);
  };

  if (step !== 'password') {
    const isRecovery = step === 'recovery';
    return (
      <AuthCard
        glow={false}
        title="One more step"
        description={
          isRecovery
            ? 'Enter one of the recovery codes you saved. Each works once.'
            : 'Enter the code from your authenticator app.'
        }
      >
        <form key={step} onSubmit={submit} className="space-y-4">
          <Field label={isRecovery ? 'Recovery code' : 'Code'} error={refusal?.message}>
            {(control) => (
              <Input
                {...control}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="one-time-code"
                inputMode={isRecovery ? 'text' : 'numeric'}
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
            <Button type="button" variant="ghost" size="sm" onClick={() => turn('password')}>
              Back
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => turn(isRecovery ? 'code' : 'recovery')}
            >
              {isRecovery ? 'Use the app instead' : 'Use a recovery code'}
            </Button>
          </div>
        </form>
      </AuthCard>
    );
  }

  const isReady = Boolean(form.email && form.password && (server || form.url));
  return (
    <AuthCard
      glow={false}
      title={server ? `Sign in to ${server.name}` : 'Connect to a mail server'}
      description={
        server
          ? 'This computer was signed out.'
          : 'One that runs Runova Mail already, with the account you have on it.'
      }
      footer={
        onBack ? (
          <Button variant="ghost" size="sm" onClick={onBack.go}>
            {onBack.label}
          </Button>
        ) : undefined
      }
    >
      <form onSubmit={submit} className="space-y-4">
        {server ? null : (
          <Field
            label="Address of the mail server"
            hint="Where you open your mail in a browser."
            error={said('url')}
          >
            {(control) => (
              <Input
                {...control}
                value={form.url}
                onChange={(event) => set('url')(event.target.value)}
                placeholder="mail.example.com"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                required
              />
            )}
          </Field>
        )}
        <Field label="Email address" error={said('email')}>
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
        <Field label="Password" error={said('password')}>
          {(control) => (
            <SecretInput
              {...control}
              value={form.password}
              onChange={set('password')}
              autoComplete="current-password"
              required
            />
          )}
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={busy || !isReady}>
          {busy ? 'Connecting' : server ? 'Sign in' : 'Connect'}
        </Button>
      </form>
    </AuthCard>
  );
}

import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
import { type MailClient, MailProblem } from '../api/client';
import { Field } from './Field';
import { fieldErrors } from './mail';

/**
 * Asks for the password when the server wants to know that it is still the same person (E160). Draw it
 * once. Requests that need it wait, and go on when it was right.
 */
export function PasswordQuestion({ client }: { client: MailClient }) {
  const [open, setOpen] = useState(false);
  const answer = useRef<((right: boolean) => void) | null>(null);

  useEffect(() => {
    client.onPasswordNeeded = () =>
      new Promise((resolve) => {
        answer.current = resolve;
        setOpen(true);
      });
    return () => {
      client.onPasswordNeeded = async () => false;
      answer.current?.(false);
    };
  }, [client]);

  const close = (right: boolean) => {
    answer.current?.(right);
    answer.current = null;
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close(false)}>
      <DialogContent className="max-w-sm">
        {open ? <Question client={client} close={close} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Question({ client, close }: { client: MailClient; close: (right: boolean) => void }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await client.post('/auth/step-up', { password, ...(needsCode && { code }) });
      close(true);
    } catch (caught) {
      if (caught instanceof MailProblem && caught.slug === 'two-factor-required')
        setNeedsCode(true);
      else setError(caught);
      setBusy(false);
    }
  }

  const wrong = fieldErrors(error, []).rest;
  return (
    <form onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle>Enter your password</DialogTitle>
        <DialogDescription>
          This changes something important, so it has to be you.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <Field label="Password" error={needsCode ? undefined : wrong}>
          {(control) => (
            <SecretInput
              {...control}
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
              autoFocus
              required
            />
          )}
        </Field>
        {needsCode ? (
          <Field label="Code" hint="From your authenticator app." error={wrong}>
            {(control) => (
              <Input
                {...control}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                required
              />
            )}
          </Field>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="soft" onClick={() => close(false)}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !password}>
          {busy ? 'Checking' : 'Continue'}
        </Button>
      </DialogFooter>
    </form>
  );
}

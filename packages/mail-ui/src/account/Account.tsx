import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { type SubmitEvent, useState } from 'react';
import { toast } from 'sonner';
import { Key, Monitor, Shield, Smartphone, UserRound } from '@/components/icons';
import { Chip, SectionCard } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { confirmDialog } from '@/stores/confirmStore';
import type { AccountDto, RecoveryCodesDto, SessionDto, TwoFactorSetupDto } from '../api/types';
import { Field } from '../parts/Field';
import { ago } from '../parts/format';
import { fieldErrors, useChange, useMail, useRead } from '../parts/mail';
import { Loaded, Page } from '../parts/Page';
import { ShownOnce } from '../parts/ShownOnce';
import { PasswordForm } from './NewPassword';

/** Somebody's own account. `onChanged` hears about a new name or a second step. */
export function Account({ onChanged }: { onChanged: (me: AccountDto) => void }) {
  const { me, client } = useMail();
  return (
    <Page title="Account" description={me.email}>
      <Name onChanged={onChanged} />
      <SectionCard
        headingLevel={2}
        icon={<Key />}
        title="Password"
        description="Changing it signs every other computer and phone out."
      >
        <div className="max-w-sm">
          <PasswordForm
            client={client}
            onChanged={(now) => {
              onChanged(now);
              toast.success('Your password is changed.');
            }}
          />
        </div>
      </SectionCard>
      <TwoFactor onChanged={onChanged} />
      <Sessions />
    </Page>
  );
}

function Name({ onChanged }: { onChanged: (me: AccountDto) => void }) {
  const { me } = useMail();
  const [displayName, setDisplayName] = useState(me.displayName);
  const save = useChange(
    (client) => client.patch<AccountDto>('/me', { displayName: displayName.trim() }),
    { done: 'Saved.', quiet: true },
  );
  const wrong = fieldErrors(save.error, ['displayName']);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    save.mutate(undefined, { onSuccess: (now) => onChanged(now) });
  }

  return (
    <SectionCard
      headingLevel={2}
      icon={<UserRound />}
      title="Name"
      description="Others see it next to your address."
    >
      <form onSubmit={submit} className="flex max-w-md items-start gap-2">
        <Field label="Your name" className="flex-1" error={wrong.displayName ?? wrong.rest}>
          {(control) => (
            <Input
              {...control}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              autoComplete="name"
              required
            />
          )}
        </Field>
        <Button
          type="submit"
          className="mt-6.5"
          disabled={save.isPending || !displayName.trim() || displayName.trim() === me.displayName}
        >
          Save
        </Button>
      </form>
    </SectionCard>
  );
}

function TwoFactor({ onChanged }: { onChanged: (me: AccountDto) => void }) {
  const { me } = useMail();
  const [setup, setSetup] = useState<TwoFactorSetupDto | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const begin = useChange((client) => client.post<TwoFactorSetupDto>('/me/two-factor'));
  const turnOff = useChange((client) => client.delete('/me/two-factor'), {
    done: 'Two-factor sign-in is off.',
  });

  async function askToTurnOff() {
    const yes = await confirmDialog({
      title: 'Turn two-factor sign-in off?',
      description: 'Only your password protects your mail then.',
      confirmLabel: 'Turn it off',
      variant: 'destructive',
    });
    if (yes) {
      turnOff.mutate(undefined, { onSuccess: () => onChanged({ ...me, twoFactorEnabled: false }) });
    }
  }

  return (
    <SectionCard
      headingLevel={2}
      icon={<Shield />}
      title="Two-factor sign-in"
      description="A code from an app on your phone, next to your password. Somebody who finds out your password still cannot get in."
      extra={
        <Chip tone={me.twoFactorEnabled ? 'success' : 'neutral'} dot>
          {me.twoFactorEnabled ? 'On' : 'Off'}
        </Chip>
      }
      actions={
        me.twoFactorEnabled ? (
          <Button size="sm" variant="danger" disabled={turnOff.isPending} onClick={askToTurnOff}>
            Turn off
          </Button>
        ) : (
          <Button
            size="sm"
            disabled={begin.isPending}
            onClick={() => begin.mutate(undefined, { onSuccess: setSetup })}
          >
            Turn on
          </Button>
        )
      }
    >
      <Dialog open={setup !== null} onOpenChange={(open) => !open && setSetup(null)}>
        <DialogContent className="max-w-sm">
          {setup ? (
            <TwoFactorSetup
              setup={setup}
              onCancel={() => setSetup(null)}
              onDone={(made) => {
                setSetup(null);
                setCodes(made);
                onChanged({ ...me, twoFactorEnabled: true });
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <ShownOnce
        title="Two-factor sign-in is on"
        description="Save these recovery codes. Each lets you in once when you do not have your phone."
        name="recovery codes"
        secret={codes?.join('\n') ?? null}
        onDone={() => setCodes(null)}
      />
    </SectionCard>
  );
}

function TwoFactorSetup({
  setup,
  onDone,
  onCancel,
}: {
  setup: TwoFactorSetupDto;
  onDone: (codes: string[]) => void;
  onCancel: () => void;
}) {
  const [code, setCode] = useState('');
  const picture = useQuery({
    // The key is a secret, so it is kept no longer than the dialog is open.
    queryKey: ['two-factor-picture', setup.uri],
    queryFn: () => QRCode.toDataURL(setup.uri, { margin: 2, width: 360 }),
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const confirm = useChange(
    (client) => client.put<RecoveryCodesDto>('/me/two-factor', { code: code.trim() }),
    { quiet: true },
  );
  const wrong = fieldErrors(confirm.error, ['code']);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    confirm.mutate(undefined, { onSuccess: ({ recoveryCodes }) => onDone(recoveryCodes) });
  }

  return (
    <form onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle>Scan this with your authenticator app</DialogTitle>
        <DialogDescription>Then enter the code that it shows.</DialogDescription>
      </DialogHeader>
      <div className="space-y-4 overflow-y-auto">
        <div className="mx-auto flex size-45 items-center justify-center overflow-hidden rounded-xl bg-white">
          {picture.data ? <img src={picture.data} alt="The key as a QR code" /> : null}
        </div>
        <div className="flex items-center gap-1 rounded-xl bg-foreground/[0.04] py-1.5 pl-3 pr-1.5">
          <code className="min-w-0 flex-1 select-all break-all font-mono text-xs">{setup.key}</code>
          <CopyButton text={setup.key} label="Copy the key" alwaysVisible />
        </div>
        <Field label="Code" error={wrong.code ?? wrong.rest}>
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
      </div>
      <DialogFooter>
        <Button type="button" variant="soft" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={confirm.isPending || !code.trim()}>
          Turn on
        </Button>
      </DialogFooter>
    </form>
  );
}

const SESSIONS = '/me/sessions';

function Sessions() {
  const sessions = useRead<SessionDto[]>(SESSIONS);
  const end = useChange((client, id: string) => client.delete(`${SESSIONS}/${id}`), {
    refresh: [SESSIONS],
  });
  const endOthers = useChange((client) => client.delete(SESSIONS), {
    refresh: [SESSIONS],
    done: 'Every other one is signed out.',
  });
  return (
    <SectionCard
      headingLevel={2}
      icon={<Monitor />}
      title="Where you are signed in"
      actions={
        (sessions.data?.length ?? 0) > 1 ? (
          <Button
            size="sm"
            variant="soft"
            disabled={endOthers.isPending}
            onClick={() => endOthers.mutate()}
          >
            Sign all others out
          </Button>
        ) : undefined
      }
    >
      <Loaded of={sessions} rows={2}>
        {(items) => (
          <ul className="divide-y divide-foreground/[0.06]">
            {items.map(({ id, client, name, lastSeenAt, current }) => (
              <li key={id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                <span className="text-muted-foreground [&_svg]:size-4">
                  {client === 'android' || client === 'ios' ? <Smartphone /> : <Monitor />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{name}</p>
                  <p className="text-xs text-muted-foreground">
                    {current ? 'This one' : `Last seen ${ago(lastSeenAt)}`}
                  </p>
                </div>
                {current ? null : (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Sign out ${name}`}
                    disabled={end.isPending}
                    onClick={() => end.mutate(id)}
                  >
                    Sign out
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </SectionCard>
  );
}

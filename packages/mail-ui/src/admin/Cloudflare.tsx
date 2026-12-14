import { type SubmitEvent, useState } from 'react';
import { toast } from 'sonner';
import { Cloud, ExternalLink, Globe, Trash2 } from '@/components/icons';
import { Chip, type ChipTone, SectionCard } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
import { confirmDialog } from '@/stores/confirmStore';
import type { AddressDto, CloudflareStatusDto } from '../api/types';
import { useReplacing } from '../parts/Conflicts';
import { Field } from '../parts/Field';
import { fieldErrors, isOwner, useChange, useMail, useRead } from '../parts/mail';

const STATUS = '/admin/cloudflare';
/** What a new token or address changes: itself, the domains there are, and the checks. */
const REFRESH = [STATUS, '/admin/domains', '/admin/doctor'];

/** The connection, read again every few seconds while the tunnel is starting. */
export const useCloudflare = () =>
  useRead<CloudflareStatusDto>(STATUS, undefined, {
    every: (status) => (status?.address?.state === 'starting' ? 2000 : false),
  });

/** One token with the listed rights. The page at Cloudflare opens with them chosen. */
export function TokenForm({
  status,
  onConnected,
}: {
  status: CloudflareStatusDto;
  onConnected?: () => void;
}) {
  const { openExternal } = useMail();
  const [token, setToken] = useState('');
  const connect = useChange(
    (client, value: string) =>
      client.put<CloudflareStatusDto>('/admin/cloudflare/token', { token: value }),
    { refresh: REFRESH, done: 'Cloudflare is connected.', quiet: true },
  );
  const wrong = fieldErrors(connect.error, ['token']);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    connect.mutate(token.trim(), {
      onSuccess: () => {
        setToken('');
        onConnected?.();
      },
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <ol className="space-y-4 text-sm">
        <li className="space-y-2">
          <p>
            <b className="font-semibold">1. Make a token.</b> Cloudflare opens with the rights
            already chosen. Press Continue, then Create.
          </p>
          <Button type="button" variant="tint" onClick={() => openExternal(status.tokenPage)}>
            Open Cloudflare <ExternalLink />
          </Button>
          <details className="text-xs text-muted-foreground">
            <summary className="w-fit cursor-pointer rounded-md outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              What the token may do
            </summary>
            <ul className="mt-2 space-y-1.5 pl-1">
              {status.rights.map((right) => (
                <li key={right.id}>
                  <span className="font-medium text-foreground/85">{right.label}</span>: lets this
                  server {right.purpose}
                </li>
              ))}
            </ul>
          </details>
        </li>
        <li className="space-y-2">
          <p>
            <b className="font-semibold">2. Paste it here.</b> It stays on this server, encrypted.
          </p>
          <Field label="Cloudflare token" error={wrong.token ?? wrong.rest}>
            {(control) => <SecretInput {...control} value={token} onChange={setToken} required />}
          </Field>
        </li>
      </ol>
      <Button type="submit" disabled={connect.isPending || !token.trim()}>
        {connect.isPending ? 'Checking the token' : 'Connect'}
      </Button>
    </form>
  );
}

const STATES: Record<string, { tone: ChipTone; label: string; pulse?: boolean }> = {
  connected: { tone: 'success', label: 'Online' },
  starting: { tone: 'warning', label: 'Connecting', pulse: true },
  failed: { tone: 'destructive', label: 'Not connected' },
  off: { tone: 'neutral', label: 'Off' },
};

export function AddressState({ address }: { address: AddressDto }) {
  const state = STATES[address.state] ?? { tone: 'neutral' as const, label: address.state };
  return (
    <Chip tone={state.tone} dot pulse={state.pulse}>
      {state.label}
    </Chip>
  );
}

/** Where people open their mail. The server makes the tunnel and the DNS name by itself. */
export function AddressForm({
  suggestion = '',
  onSet,
}: {
  suggestion?: string;
  onSet?: () => void;
}) {
  const [hostname, setHostname] = useState(suggestion);
  const { replacing, dialog } = useReplacing();
  const set = useChange(
    (client, name: string) =>
      replacing((replace) =>
        client.put<CloudflareStatusDto>('/admin/address', { hostname: name, replace }),
      ),
    { refresh: REFRESH, quiet: true },
  );
  const wrong = fieldErrors(set.error, ['hostname']);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    set.mutate(hostname.trim(), { onSuccess: () => onSet?.() });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field
        label="Address"
        hint="A name at a domain of your Cloudflare account, such as mail.example.com."
        error={wrong.hostname ?? wrong.rest}
      >
        {(control) => (
          <Input
            {...control}
            value={hostname}
            onChange={(event) => setHostname(event.target.value)}
            placeholder="mail.example.com"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
        )}
      </Field>
      <Button type="submit" disabled={set.isPending || !hostname.trim()}>
        {set.isPending ? 'Setting it up' : 'Use this address'}
      </Button>
      {dialog}
    </form>
  );
}

/** Both connections on the settings screen. */
export function CloudflareCards({ status }: { status: CloudflareStatusDto }) {
  const { me } = useMail();
  const [changing, setChanging] = useState<'token' | 'address' | null>(null);
  const owner = isOwner(me);
  const disconnect = useChange((client) => client.delete('/admin/cloudflare/token'), {
    refresh: REFRESH,
    done: 'The token is forgotten.',
  });
  const remove = useChange((client) => client.delete('/admin/address'), {
    refresh: REFRESH,
    done: 'The address is removed.',
  });

  async function askToDisconnect() {
    const yes = await confirmDialog({
      title: 'Forget the Cloudflare token?',
      description:
        'Mail goes on arriving. Adding, removing and repairing domains needs a token again.',
      confirmLabel: 'Forget it',
      variant: 'destructive',
    });
    if (yes) disconnect.mutate();
  }

  async function askToRemove(address: AddressDto) {
    const yes = await confirmDialog({
      title: 'Remove the address?',
      description:
        'No mail arrives and nobody can reach their mail until there is an address again.',
      confirmLabel: 'Remove it',
      variant: 'destructive',
      typeToConfirm: address.hostname,
    });
    if (yes) remove.mutate();
  }

  const { address } = status;
  return (
    <>
      <SectionCard
        headingLevel={2}
        icon={<Cloud />}
        title="Cloudflare"
        description="Brings mail here and carries every connection, so this server needs no open port."
        extra={
          <Chip tone={status.connected ? 'success' : 'warning'} dot>
            {status.connected ? 'Connected' : 'Not connected'}
          </Chip>
        }
        actions={
          owner && status.connected ? (
            <>
              <Button
                variant="soft"
                size="sm"
                onClick={() => setChanging(changing === 'token' ? null : 'token')}
              >
                Change token
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={disconnect.isPending}
                onClick={askToDisconnect}
              >
                Forget it
              </Button>
            </>
          ) : undefined
        }
      >
        {owner && (!status.connected || changing === 'token') ? (
          <TokenForm status={status} onConnected={() => setChanging(null)} />
        ) : null}
      </SectionCard>
      <SectionCard
        headingLevel={2}
        icon={<Globe />}
        title="Address"
        description="Where everybody opens their mail, in the browser and in the app."
        extra={address ? <AddressState address={address} /> : undefined}
        actions={
          owner && address ? (
            <>
              <Button
                variant="soft"
                size="sm"
                onClick={() => setChanging(changing === 'address' ? null : 'address')}
              >
                Change
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Remove the address"
                disabled={remove.isPending}
                onClick={() => askToRemove(address)}
              >
                <Trash2 />
              </Button>
            </>
          ) : undefined
        }
      >
        {address ? (
          <div className="space-y-4">
            <p className="flex items-center gap-1 font-mono text-sm">
              {address.url}
              <CopyButton text={address.url} label="Copy the address" alwaysVisible />
            </p>
            {address.problem ? (
              <p role="alert" className="text-sm text-destructive">
                {address.problem}
              </p>
            ) : null}
          </div>
        ) : null}
        {owner && (!address || changing === 'address') ? (
          status.connected ? (
            <AddressForm
              suggestion={address?.hostname}
              onSet={() => {
                setChanging(null);
                toast.success('The address is set. It can take a minute to work.');
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Connect Cloudflare first.</p>
          )
        ) : null}
      </SectionCard>
    </>
  );
}

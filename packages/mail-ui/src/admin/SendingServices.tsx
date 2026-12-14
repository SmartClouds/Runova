import { type SubmitEvent, useState } from 'react';
import { toast } from 'sonner';
import { ExternalLink, Plus, Send } from '@/components/icons';
import { Chip, EmptyState, Notice, PillTabs } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SecretInput } from '@/components/ui/secret-input';
import { confirmDialog } from '@/stores/confirmStore';
import { MailProblem, wordsOf } from '../api/client';
import type { ProviderDto, ProviderKindDto, ProviderListDto } from '../api/types';
import { Field } from '../parts/Field';
import { ago } from '../parts/format';
import { fieldErrors, isCancelled, isOwner, useChange, useMail, useRead } from '../parts/mail';
import { Loaded, Page } from '../parts/Page';
import { Row, Rows } from '../parts/Rows';

const PROVIDERS = '/admin/providers';
const REFRESH = [PROVIDERS, '/admin/domains', '/admin/doctor'];

export const useProviders = () => useRead<ProviderListDto>(PROVIDERS);

/** The key of a sending service. Entered once, it serves every domain. */
export function ProviderForm({
  kinds,
  kind: only,
  onConnected,
  onCancel,
}: {
  kinds: ProviderKindDto[];
  /** For a new key of one that is there. */
  kind?: string;
  onConnected?: () => void;
  onCancel?: () => void;
}) {
  const { openExternal } = useMail();
  const [chosen, setChosen] = useState(only ?? kinds[0]?.kind ?? '');
  const [key, setKey] = useState('');
  const connect = useChange(
    (client) => client.put<ProviderDto>(PROVIDERS, { kind: chosen, key: key.trim() }),
    { refresh: REFRESH, quiet: true, done: () => `${about?.name} is connected.` },
  );
  const about = kinds.find(({ kind }) => kind === chosen);
  const wrong = fieldErrors(connect.error, ['key']);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    connect.mutate(undefined, { onSuccess: () => onConnected?.() });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {only ? null : (
        <PillTabs
          id="provider"
          kind="toggle"
          label="Sending service"
          value={chosen}
          onChange={(next) => {
            setChosen(next);
            setKey('');
            connect.reset();
          }}
          items={kinds.map(({ kind, name }) => ({ value: kind, label: name }))}
        />
      )}
      {about ? (
        <>
          <div className="space-y-2 text-sm">
            <p>
              <b className="font-semibold">1. Make a key at {about.name}.</b> It needs:{' '}
              {about.rights}.
            </p>
            <Button type="button" variant="tint" onClick={() => openExternal(about.keyPage)}>
              Open {about.name} <ExternalLink />
            </Button>
          </div>
          <Field
            label="2. Paste it here"
            hint="It stays on this server, encrypted, and serves all your domains."
            error={wrong.key ?? wrong.rest}
          >
            {(control) => (
              <SecretInput key={chosen} {...control} value={key} onChange={setKey} required />
            )}
          </Field>
        </>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={connect.isPending || !key.trim()}>
          {connect.isPending ? 'Checking the key' : 'Connect'}
        </Button>
        {onCancel ? (
          <Button type="button" variant="soft" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** The services that carry mail out. One is the usual one, and a domain can have another. */
export function SendingServices() {
  const { me } = useMail();
  const owner = isOwner(me);
  const list = useProviders();
  const [open, setOpen] = useState<{ kind?: string } | null>(null);
  const makeDefault = useChange(
    (client, { id }: { id: string; name: string }) => client.post(`${PROVIDERS}/${id}/default`),
    { refresh: REFRESH, done: (_, { name }) => `New domains send with ${name}.` },
  );
  const remove = useChange(
    (client, { id, onlyHere }: { id: string; onlyHere: boolean }) =>
      client.delete(`${PROVIDERS}/${id}`, onlyHere ? { onlyHere } : undefined),
    { refresh: REFRESH, quiet: true },
  );

  async function askToRemove(id: string, name: string) {
    const yes = await confirmDialog({
      title: `Remove ${name}?`,
      description:
        'Domains that send with it cannot send until you choose another. Its DNS records are taken out again.',
      confirmLabel: 'Remove it',
      variant: 'destructive',
    });
    if (!yes) return;
    try {
      await remove.mutateAsync({ id, onlyHere: false });
    } catch (error) {
      if (isCancelled(error)) return;
      const anyway =
        error instanceof MailProblem &&
        /^(cloudflare|provider)-/.test(error.slug) &&
        (await confirmDialog({
          title: 'Remove it only here?',
          description: `${wordsOf(error)} The DNS records can stay, and you clean them up at Cloudflare.`,
          confirmLabel: 'Remove it only here',
          variant: 'destructive',
        }));
      if (!anyway) {
        toast.error(wordsOf(error));
        return;
      }
      try {
        await remove.mutateAsync({ id, onlyHere: true });
      } catch (again) {
        toast.error(wordsOf(again));
        return;
      }
    }
    toast.success(`${name} is removed.`);
  }

  return (
    <Page
      title="Sending"
      description="Mail goes out through a sending service, which keeps it out of spam folders. Connect one once, and every domain can use it."
      actions={
        owner && list.data && list.data.providers.length > 0 ? (
          <Button size="sm" onClick={() => setOpen({})}>
            <Plus /> Connect another
          </Button>
        ) : undefined
      }
    >
      <Loaded of={list} rows={2}>
        {({ providers, kinds }) => {
          const nameOf = (kind: string) => kinds.find((one) => one.kind === kind)?.name ?? kind;
          const left = kinds.filter(({ kind }) => providers.every((one) => one.kind !== kind));
          return (
            <>
              {providers.length === 0 ? (
                <EmptyState
                  card
                  icon={Send}
                  title="No sending service yet"
                  description="People can read their mail, but nothing goes out to other servers."
                  action={
                    owner ? <Button onClick={() => setOpen({})}>Connect one</Button> : undefined
                  }
                />
              ) : (
                <Rows label="Sending services">
                  {providers.map(({ id, kind, isDefault, createdAt, problem, hookProblem }) => (
                    <Row
                      key={id}
                      icon={<Send />}
                      title={nameOf(kind)}
                      badges={
                        <>
                          {isDefault ? <Chip tone="primary">Usual one</Chip> : null}
                          {problem ? <Chip tone="destructive">Does not send</Chip> : null}
                        </>
                      }
                      detail={`Connected ${ago(createdAt)}`}
                      end={
                        owner ? (
                          <>
                            {isDefault ? null : (
                              <Button
                                size="sm"
                                variant="soft"
                                disabled={makeDefault.isPending}
                                onClick={() => makeDefault.mutate({ id, name: nameOf(kind) })}
                              >
                                Make it the usual one
                              </Button>
                            )}
                            <Button size="sm" variant="soft" onClick={() => setOpen({ kind })}>
                              New key
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={remove.isPending}
                              onClick={() => askToRemove(id, nameOf(kind))}
                            >
                              Remove
                            </Button>
                          </>
                        ) : undefined
                      }
                    >
                      {problem ? (
                        <Notice size="sm" tone="destructive" className="mt-3">
                          {problem}
                        </Notice>
                      ) : null}
                      {hookProblem ? (
                        <Notice size="sm" tone="warning" className="mt-3">
                          Mail goes out, but nobody hears when some of it comes back. {hookProblem}
                        </Notice>
                      ) : null}
                    </Row>
                  ))}
                </Rows>
              )}
              <Dialog open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>
                      {open?.kind
                        ? `A new key for ${nameOf(open.kind)}`
                        : 'Connect a sending service'}
                    </DialogTitle>
                    <DialogDescription>
                      {open?.kind
                        ? 'It takes the place of the one that is here.'
                        : 'All of them have a free plan to start with.'}
                    </DialogDescription>
                  </DialogHeader>
                  {open ? (
                    open.kind || left.length > 0 ? (
                      <ProviderForm
                        kinds={open.kind ? kinds : left}
                        kind={open.kind}
                        onConnected={() => setOpen(null)}
                        onCancel={() => setOpen(null)}
                      />
                    ) : (
                      <>
                        <p className="text-sm text-muted-foreground">Every one is connected.</p>
                        <DialogFooter>
                          <Button onClick={() => setOpen(null)}>Close</Button>
                        </DialogFooter>
                      </>
                    )
                  ) : null}
                </DialogContent>
              </Dialog>
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}

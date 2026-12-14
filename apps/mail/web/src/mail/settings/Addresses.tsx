import { Field, fieldErrors, type IdentityDto, Loaded, Page, useChange } from '@runova/mail-ui';
import { lazy, type SubmitEvent, Suspense, useRef, useState } from 'react';
import { AtSign } from '@/components/icons';
import { Chip, EmptyState, SectionCard } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { isBlank } from '../answer';
import { useIdentities } from '../data';
import type { TextHandle } from '../Editor';

const Editor = lazy(() => import('../Editor').then((part) => ({ default: part.Editor })));

/** The name and the signature each of somebody's addresses writes with. */
export function Addresses() {
  return (
    <Page
      title="Names and signatures"
      description="An admin gives you addresses. What others read next to them is yours to choose."
    >
      <Loaded of={useIdentities()}>
        {(identities) =>
          identities.length === 0 ? (
            <EmptyState
              card
              icon={AtSign}
              title="You have no address yet"
              description="An admin can give you one."
            />
          ) : (
            identities.map((identity) => <Identity key={identity.addressId} identity={identity} />)
          )
        }
      </Loaded>
    </Page>
  );
}

function Identity({ identity }: { identity: IdentityDto }) {
  const [name, setName] = useState(identity.name);
  const [signature, setSignature] = useState(identity.signature);
  const handle = useRef<TextHandle>(null);
  const save = useChange(
    (client, change: { isDefault: boolean }) =>
      client.put<IdentityDto>(`/mail/identities/${identity.addressId}`, {
        name: name.trim(),
        signature: isBlank(signature) ? '' : signature,
        ...change,
      }),
    { refresh: ['/mail/identities'], done: 'Saved.', quiet: true },
  );
  const wrong = fieldErrors(save.error, ['name', 'signature']);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    save.mutate({ isDefault: identity.isDefault });
  }

  return (
    <SectionCard
      headingLevel={2}
      icon={<AtSign />}
      title={identity.address}
      extra={identity.isDefault ? <Chip tone="primary">Used for new letters</Chip> : null}
      actions={
        identity.isDefault ? null : (
          <Button
            variant="soft"
            size="sm"
            disabled={save.isPending}
            onClick={() => save.mutate({ isDefault: true })}
          >
            Use for new letters
          </Button>
        )
      }
    >
      <form onSubmit={submit} aria-label={identity.address} className="space-y-4">
        <Field
          label="Name"
          hint="Others see it next to the address."
          error={wrong.name}
          className="max-w-md"
        >
          {(control) => (
            <Input {...control} value={name} onChange={(event) => setName(event.target.value)} />
          )}
        </Field>
        <div className="space-y-1.5">
          <p className="text-sm font-medium">Signature</p>
          <div className="field-surface flex min-h-44 flex-col overflow-hidden rounded-xl">
            <Suspense fallback={<Skeleton className="m-4 h-4 w-2/5" />}>
              <Editor
                html={identity.signature}
                label={`Signature of ${identity.address}`}
                handle={handle}
                hasFocus={false}
                hasPictures={false}
                onChange={setSignature}
                onFiles={() => undefined}
              />
            </Suspense>
          </div>
          {(wrong.signature ?? wrong.rest) ? (
            <p role="alert" className="px-1 text-xs text-destructive">
              {wrong.signature ?? wrong.rest}
            </p>
          ) : null}
        </div>
        <Button type="submit" disabled={save.isPending}>
          Save
        </Button>
      </form>
    </SectionCard>
  );
}

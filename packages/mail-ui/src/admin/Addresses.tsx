import { type SubmitEvent, useState } from 'react';
import { toast } from 'sonner';
import { AtSign, Plus } from '@/components/icons';
import { Chip, EmptyState, SearchPill } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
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
import type {
  AddressPersonDto,
  DomainDto,
  DomainListDto,
  MailAddressDto,
  MailAddressPageDto,
} from '../api/types';
import { Field } from '../parts/Field';
import { count } from '../parts/format';
import { fieldErrors, useChange, usePages, useRead } from '../parts/mail';
import { Loaded, Page } from '../parts/Page';
import { PeopleField } from '../parts/PeopleField';
import { More, Row, Rows } from '../parts/Rows';
import { useAddressBar } from '../parts/useAddressBar';

const ADDRESSES = '/admin/addresses';
const REFRESH = [ADDRESSES, '/admin/people', '/admin/status'];

/** Every address, and who gets its mail. One with several people is a group. */
export function Addresses() {
  const [asked, ask] = useAddressBar();
  const [search, domainId] = [asked('search'), asked('domain')];
  const addresses = usePages<MailAddressDto, MailAddressPageDto>(ADDRESSES, {
    search: search.trim() || undefined,
    domainId: domainId || undefined,
    limit: 50,
  });
  const domains = useRead<DomainListDto>('/admin/domains');
  const [open, setOpen] = useState<MailAddressDto | 'new' | null>(null);
  const filtered = Boolean(search || domainId);

  return (
    <Page
      title="Addresses"
      description="Mail for an address goes to everybody you choose, so one address can be a whole team."
      actions={
        <>
          {(domains.data?.domains.length ?? 0) > 1 ? (
            <Combobox
              ariaLabel="Domain"
              className="w-44"
              clearable
              value={domainId}
              onChange={(value) => ask({ domain: value })}
              placeholder="Every domain"
              options={(domains.data?.domains ?? []).map(({ id, name }) => ({
                value: id,
                label: name,
              }))}
            />
          ) : null}
          <SearchPill
            value={search}
            onValueChange={(value) => ask({ search: value })}
            label="Find an address"
            placeholder="Address"
            className="min-w-36 flex-1 sm:w-44 sm:flex-none"
          />
          <Button size="sm" disabled={!domains.data?.domains.length} onClick={() => setOpen('new')}>
            <Plus /> Add an address
          </Button>
        </>
      }
    >
      <Loaded of={addresses}>
        {(items) =>
          items.length === 0 ? (
            <EmptyState
              card
              icon={AtSign}
              title={filtered ? 'No address matches' : 'No address yet'}
              description={
                filtered
                  ? 'Try another part of it.'
                  : domains.data?.domains.length
                    ? 'Add one, and choose who gets its mail.'
                    : 'Add a domain first.'
              }
            />
          ) : (
            <>
              <p className="px-1 text-xs text-muted-foreground" role="status">
                {count(addresses.first?.total ?? items.length, 'address', 'addresses')}
              </p>
              <Rows label="Addresses">
                {items.map((address) => (
                  <Row
                    key={address.id}
                    title={address.address}
                    badges={
                      address.people.length > 1 ? (
                        <Chip tone="primary">
                          {count(address.people.length, 'person', 'people')}
                        </Chip>
                      ) : null
                    }
                    detail={address.people.map(({ displayName }) => displayName).join(', ')}
                    onOpen={() => setOpen(address)}
                  />
                ))}
              </Rows>
              {addresses.more ? (
                <More onClick={addresses.more} busy={addresses.isLoadingMore} />
              ) : null}
            </>
          )
        }
      </Loaded>
      <Dialog open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent>
          {open ? (
            <AddressForm
              address={open === 'new' ? undefined : open}
              domains={domains.data?.domains ?? []}
              domainId={domainId}
              onClose={() => setOpen(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </Page>
  );
}

function AddressForm({
  address,
  domains,
  domainId,
  onClose,
}: {
  address?: MailAddressDto;
  domains: DomainDto[];
  domainId: string;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [domain, setDomain] = useState(
    (domains.find(({ id }) => id === domainId) ?? domains[0])?.name ?? '',
  );
  const [people, setPeople] = useState<AddressPersonDto[]>(address?.people ?? []);
  const save = useChange(
    (client) => {
      const personIds = people.map(({ id }) => id);
      return address
        ? client.put<MailAddressDto>(`${ADDRESSES}/${address.id}`, { personIds })
        : client.post<MailAddressDto>(ADDRESSES, {
            address: `${name.trim()}@${domain}`,
            personIds,
          });
    },
    { refresh: REFRESH, done: 'Saved.', quiet: true },
  );
  const remove = useChange((client, id: string) => client.delete(`${ADDRESSES}/${id}`), {
    refresh: REFRESH,
  });
  const wrong = fieldErrors(save.error, ['address', 'personIds']);
  const peopleProblem = wrong.personIds ?? (address ? wrong.rest : undefined);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    save.mutate(undefined, { onSuccess: onClose });
  }

  async function askToRemove({ id, address: text }: MailAddressDto) {
    const yes = await confirmDialog({
      title: `Remove ${text}?`,
      description: 'New mail for it is refused. Mail that arrived stays where it is.',
      confirmLabel: 'Remove it',
      variant: 'destructive',
    });
    if (!yes) return;
    remove.mutate(id, {
      onSuccess: () => {
        toast.success(`${text} is removed.`);
        onClose();
      },
    });
  }

  return (
    <form onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle>{address ? address.address : 'Add an address'}</DialogTitle>
        <DialogDescription>
          Mail for it goes to everybody you choose. Each of them can also send from it.
        </DialogDescription>
      </DialogHeader>
      <div className="-mx-1 space-y-4 overflow-y-auto px-1">
        {address ? null : (
          <div className="flex items-start gap-2">
            <Field label="Address" className="min-w-0 flex-1" error={wrong.address ?? wrong.rest}>
              {(control) => (
                <Input
                  {...control}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="hello"
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                  required
                />
              )}
            </Field>
            <Field label="Domain" className="w-48">
              {(control) => (
                <Combobox
                  id={control.id}
                  value={domain}
                  onChange={setDomain}
                  options={domains.map((one) => ({ value: one.name, label: `@${one.name}` }))}
                />
              )}
            </Field>
          </div>
        )}
        <PeopleField label="Who gets its mail" value={people} onChange={setPeople} />
        {peopleProblem ? (
          <p role="alert" className="px-1 text-xs text-destructive">
            {peopleProblem}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        {address ? (
          <Button
            type="button"
            variant="danger"
            className="sm:mr-auto"
            disabled={remove.isPending}
            onClick={() => askToRemove(address)}
          >
            Remove
          </Button>
        ) : null}
        <Button type="button" variant="soft" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={save.isPending || people.length === 0 || (!address && !name.trim())}
        >
          {save.isPending ? 'Saving' : 'Save'}
        </Button>
      </DialogFooter>
    </form>
  );
}

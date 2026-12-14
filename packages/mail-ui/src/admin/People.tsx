import { type SubmitEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Key, LogOut, Pencil, Plus, Shield, Trash2, UserRound, Users } from '@/components/icons';
import { Chip, EmptyState, FilterChip, SearchPill, SectionCard } from '@/components/pageKit';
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
import { ProgressBar } from '@/components/ui/progress-bar';
import { confirmDialog } from '@/stores/confirmStore';
import type {
  DomainListDto,
  NewPasswordDto,
  NewPersonDto,
  PeoplePageDto,
  PersonDto,
} from '../api/types';
import { Field } from '../parts/Field';
import { ago, bytes, count } from '../parts/format';
import {
  fieldErrors,
  isAdmin,
  isOwner,
  useAdminPath,
  useChange,
  useMail,
  usePages,
  useRead,
} from '../parts/mail';
import { Loaded, Page } from '../parts/Page';
import { Initial, More, Row, Rows } from '../parts/Rows';
import { ShownOnce } from '../parts/ShownOnce';
import { useAddressBar } from '../parts/useAddressBar';

const PEOPLE = '/admin/people';
const REFRESH = [PEOPLE, '/admin/addresses', '/admin/status'];
const GB = 1024 ** 3;

export const ROLES: Record<string, { label: string; about: string }> = {
  user: { label: 'Person', about: 'Reads and writes their own mail.' },
  domainAdmin: {
    label: 'Domain admin',
    about: 'Also looks after the people and addresses of the domains you choose.',
  },
  admin: {
    label: 'Admin',
    about: 'Looks after every domain and everybody who is not an admin or an owner.',
  },
  owner: {
    label: 'Owner',
    about: 'Does everything, also the connections, the backups and other owners.',
  },
};

function Badges({ person }: { person: PersonDto }) {
  return (
    <>
      {person.role === 'user' ? null : (
        <Chip tone="primary">{ROLES[person.role]?.label ?? person.role}</Chip>
      )}
      {person.disabledAt ? <Chip tone="destructive">Turned off</Chip> : null}
      {person.mustChangePassword && !person.disabledAt ? (
        <Chip tone="warning">Has to choose a password</Chip>
      ) : null}
    </>
  );
}

/** Everybody with a mailbox here. */
export function People() {
  const navigate = useNavigate();
  const to = useAdminPath();
  const [asked, ask] = useAddressBar();
  const search = asked('search');
  const people = usePages<PersonDto, PeoplePageDto>(PEOPLE, {
    search: search.trim() || undefined,
    limit: 50,
  });
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<NewPersonDto | null>(null);

  return (
    <Page
      title="People"
      description="Everybody who has mail here. Nobody can read the mail of somebody else, and neither can you."
      actions={
        <>
          <SearchPill
            value={search}
            onValueChange={(value) => ask({ search: value })}
            label="Find people"
            placeholder="Name or address"
            className="min-w-36 flex-1 sm:w-52 sm:flex-none"
          />
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus /> Add somebody
          </Button>
        </>
      }
    >
      <Loaded of={people}>
        {(items) =>
          items.length === 0 ? (
            <EmptyState
              card
              icon={Users}
              title={search ? 'Nobody matches' : 'Nobody is here yet'}
              description={
                search ? 'Try another name or address.' : 'Add somebody to give them a mailbox.'
              }
            />
          ) : (
            <>
              <p className="px-1 text-xs text-muted-foreground" role="status">
                {count(people.first?.total ?? items.length, 'person', 'people')}
              </p>
              <Rows label="People">
                {items.map((person) => (
                  <Row
                    key={person.id}
                    icon={<Initial of={person.displayName} />}
                    title={person.displayName}
                    badges={<Badges person={person} />}
                    detail={person.email}
                    end={
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {bytes(person.usedBytes)}
                      </span>
                    }
                    onOpen={() => navigate(to(`people/${person.id}`))}
                  />
                ))}
              </Rows>
              {people.more ? <More onClick={people.more} busy={people.isLoadingMore} /> : null}
            </>
          )
        }
      </Loaded>
      <PersonDialog
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={(result) => {
          setAdding(false);
          setAdded(result);
        }}
      />
      <ShownOnce
        title={`${added?.person.displayName ?? 'Somebody'} is here`}
        description={`Give them this password. They sign in with ${added?.person.email ?? 'their address'} and choose their own.`}
        name="password"
        secret={added?.password ?? null}
        onDone={() => setAdded(null)}
      />
    </Page>
  );
}

/** The roles somebody may give: those below their own, and an owner every one. */
function useRoles(): string[] {
  const { me } = useMail();
  return isOwner(me)
    ? ['user', 'domainAdmin', 'admin', 'owner']
    : isAdmin(me)
      ? ['user', 'domainAdmin']
      : ['user'];
}

/** Adding somebody, and changing who they are. */
function PersonDialog({
  open,
  person,
  onClose,
  onAdded,
}: {
  open: boolean;
  person?: PersonDto;
  onClose: () => void;
  onAdded?: (added: NewPersonDto) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        {open ? <PersonForm person={person} onClose={onClose} onAdded={onAdded} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function PersonForm({
  person,
  onClose,
  onAdded,
}: {
  person?: PersonDto;
  onClose: () => void;
  onAdded?: (added: NewPersonDto) => void;
}) {
  const roles = useRoles();
  const domains = useRead<DomainListDto>('/admin/domains');
  const [displayName, setDisplayName] = useState(person?.displayName ?? '');
  const [email, setEmail] = useState(person?.email ?? '');
  const [role, setRole] = useState(person?.role ?? 'user');
  const [domainIds, setDomainIds] = useState<string[]>(person?.domainIds ?? []);
  const [room, setRoom] = useState(person?.quotaBytes ? String(person.quotaBytes / GB) : '5');
  const save = useChange<void, NewPersonDto | PersonDto>(
    (client) => {
      const body = {
        email: email.trim(),
        displayName: displayName.trim(),
        role,
        quotaBytes: Math.round(Number(room) * GB),
        domainIds: role === 'domainAdmin' ? domainIds : [],
      };
      return person
        ? client.put<PersonDto>(`${PEOPLE}/${person.id}`, {
            ...body,
            disabled: person.disabledAt !== null,
          })
        : client.post<NewPersonDto>(PEOPLE, body);
    },
    { refresh: REFRESH, quiet: true },
  );
  const wrong = fieldErrors(save.error, ['email', 'role', 'quotaBytes', 'domainIds']);
  const first = domains.data?.domains[0]?.name;

  function submit(event: SubmitEvent) {
    event.preventDefault();
    save.mutate(undefined, {
      onSuccess: (result) => {
        if ('password' in result) onAdded?.(result);
        else {
          toast.success('Saved.');
          onClose();
        }
      },
    });
  }

  return (
    <form onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle>{person ? `Change ${person.displayName}` : 'Add somebody'}</DialogTitle>
        <DialogDescription>
          {person
            ? 'A new sign-in address does not take the old one away. It stays one of theirs.'
            : 'They get a mailbox, this address and a password for the first time.'}
        </DialogDescription>
      </DialogHeader>
      <div className="-mx-1 space-y-4 overflow-y-auto px-1">
        <Field label="Name">
          {(control) => (
            <Input
              {...control}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              autoComplete="off"
              autoFocus
            />
          )}
        </Field>
        <Field label="Email address" error={wrong.email ?? wrong.rest}>
          {(control) => (
            <Input
              {...control}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={first ? `name@${first}` : 'name@example.com'}
              autoComplete="off"
              required
            />
          )}
        </Field>
        {roles.length > 1 ? (
          <Field label="Role" hint={ROLES[role]?.about} error={wrong.role}>
            {(control) => (
              <Combobox
                id={control.id}
                ariaDescribedBy={control['aria-describedby']}
                value={role}
                onChange={setRole}
                options={roles.map((value) => ({ value, label: ROLES[value]?.label ?? value }))}
              />
            )}
          </Field>
        ) : null}
        {role === 'domainAdmin' ? (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Domains they look after</legend>
            <div className="flex flex-wrap gap-1.5">
              {domains.data?.domains.map(({ id, name }) => (
                <FilterChip
                  key={id}
                  active={domainIds.includes(id)}
                  onClick={() =>
                    setDomainIds(
                      domainIds.includes(id)
                        ? domainIds.filter((one) => one !== id)
                        : [...domainIds, id],
                    )
                  }
                >
                  {name}
                </FilterChip>
              ))}
            </div>
            {wrong.domainIds ? (
              <p role="alert" className="px-1 text-xs text-destructive">
                {wrong.domainIds}
              </p>
            ) : null}
          </fieldset>
        ) : null}
        <Field
          label="Room for mail, in GB"
          hint="When it is full, new mail is refused until they delete some."
          error={wrong.quotaBytes}
          className="max-w-xs"
        >
          {(control) => (
            <Input
              {...control}
              type="number"
              min={0.1}
              step="any"
              value={room}
              onChange={(event) => setRoom(event.target.value)}
              required
            />
          )}
        </Field>
      </div>
      <DialogFooter>
        <Button type="button" variant="soft" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending || !email.trim()}>
          {save.isPending ? 'Saving' : person ? 'Save' : 'Add'}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** One person, and what an admin can do for them. */
export function Person({ id }: { id: string }) {
  const { me } = useMail();
  const navigate = useNavigate();
  const to = useAdminPath();
  const read = useRead<PersonDto>(`${PEOPLE}/${id}`);
  const [changing, setChanging] = useState(false);
  const [password, setPassword] = useState<string | null>(null);
  const reset = useChange((client) => client.post<NewPasswordDto>(`${PEOPLE}/${id}/password`), {
    refresh: [PEOPLE],
  });
  const signOut = useChange((client) => client.delete(`${PEOPLE}/${id}/sessions`), {
    refresh: [PEOPLE],
    done: 'They are signed out everywhere.',
  });
  const turnOff = useChange((client) => client.delete(`${PEOPLE}/${id}/two-factor`), {
    refresh: [PEOPLE],
    done: 'Two-factor sign-in is off.',
  });
  const disable = useChange(
    (client, { person, disabled }: { person: PersonDto; disabled: boolean }) =>
      client.put<PersonDto>(`${PEOPLE}/${id}`, {
        email: person.email,
        displayName: person.displayName,
        role: person.role,
        quotaBytes: person.quotaBytes,
        domainIds: person.domainIds,
        disabled,
      }),
    { refresh: REFRESH },
  );
  const remove = useChange((client) => client.delete(`${PEOPLE}/${id}`), { refresh: REFRESH });

  async function askToReset(person: PersonDto) {
    const yes = await confirmDialog({
      title: `A new password for ${person.displayName}?`,
      description:
        'The old one stops working and they are signed out everywhere. They get a message about it, and choose their own when they sign in.',
      confirmLabel: 'Make a new one',
    });
    if (yes) reset.mutate(undefined, { onSuccess: (made) => setPassword(made.password) });
  }

  async function askToTurnOff(person: PersonDto) {
    const yes = await confirmDialog({
      title: `Turn off two-factor sign-in for ${person.displayName}?`,
      description: 'Only their password protects their mail then. They get a message about it.',
      confirmLabel: 'Turn it off',
      variant: 'destructive',
    });
    if (yes) turnOff.mutate();
  }

  async function askToDisable(person: PersonDto) {
    const yes = await confirmDialog({
      title: `Turn off the account of ${person.displayName}?`,
      description:
        'They are signed out and cannot sign in. New mail for them is refused. What they have stays, and you can turn the account on again.',
      confirmLabel: 'Turn it off',
      variant: 'destructive',
    });
    if (yes) disable.mutate({ person, disabled: true });
  }

  async function askToRemove(person: PersonDto) {
    const yes = await confirmDialog({
      title: `Delete ${person.displayName}?`,
      description: 'Their mailbox and all their mail are deleted. Nobody can bring that back.',
      items: person.addresses.map((name) => ({ name })),
      confirmLabel: 'Delete everything',
      variant: 'destructive',
      typeToConfirm: person.email,
    });
    if (!yes) return;
    remove.mutate(undefined, {
      onSuccess: () => {
        toast.success(`${person.displayName} is deleted.`);
        navigate(to('people'));
      },
    });
  }

  return (
    <Loaded of={read}>
      {(person) => {
        const free = person.canChange;
        const self = person.id === me.id;
        return (
          <Page title={person.displayName} actions={<Badges person={person} />}>
            <SectionCard
              headingLevel={2}
              icon={<UserRound />}
              title="Who they are"
              actions={
                free ? (
                  <Button size="sm" variant="soft" onClick={() => setChanging(true)}>
                    <Pencil /> Change
                  </Button>
                ) : undefined
              }
              description={free ? undefined : 'Somebody above you looks after this account.'}
            >
              <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <Fact name="Signs in with">{person.email}</Fact>
                <Fact name="Role">{ROLES[person.role]?.label ?? person.role}</Fact>
                <Fact name="Addresses">
                  {person.addresses.length > 0
                    ? person.addresses.join(', ')
                    : 'None on this server'}
                </Fact>
                <Fact name="Last seen">
                  {person.lastSeenAt ? ago(person.lastSeenAt) : 'Not signed in anywhere'}
                </Fact>
                <div className="space-y-1.5 sm:col-span-2">
                  <Fact name="Mail">
                    {bytes(person.usedBytes)}
                    {person.quotaBytes ? ` of ${bytes(person.quotaBytes)}` : ''}
                  </Fact>
                  {person.quotaBytes ? (
                    <ProgressBar
                      label="Room used"
                      value={(person.usedBytes / person.quotaBytes) * 100}
                      tone={person.usedBytes > person.quotaBytes * 0.9 ? 'danger' : 'primary'}
                    />
                  ) : null}
                </div>
              </dl>
            </SectionCard>
            {free && !self ? (
              <>
                <SectionCard
                  headingLevel={2}
                  icon={<Shield />}
                  title="Signing in"
                  description={
                    person.twoFactorEnabled
                      ? 'They sign in with a password and a code.'
                      : 'They sign in with a password.'
                  }
                >
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="soft"
                      disabled={reset.isPending}
                      onClick={() => askToReset(person)}
                    >
                      <Key /> New password
                    </Button>
                    <Button
                      size="sm"
                      variant="soft"
                      disabled={signOut.isPending}
                      onClick={() => signOut.mutate()}
                    >
                      <LogOut /> Sign them out
                    </Button>
                    {person.twoFactorEnabled ? (
                      <Button
                        size="sm"
                        variant="soft"
                        disabled={turnOff.isPending}
                        onClick={() => askToTurnOff(person)}
                      >
                        Turn off two-factor
                      </Button>
                    ) : null}
                  </div>
                </SectionCard>
                <SectionCard
                  headingLevel={2}
                  tone="neutral"
                  icon={<Trash2 />}
                  title={person.disabledAt ? 'This account is turned off' : 'When they leave'}
                  description={
                    person.disabledAt
                      ? 'They cannot sign in, and new mail for them is refused.'
                      : 'Turn the account off to keep the mail, or delete it with everything in it.'
                  }
                  actions={
                    <>
                      <Button
                        size="sm"
                        variant="soft"
                        disabled={disable.isPending}
                        onClick={() =>
                          person.disabledAt
                            ? disable.mutate({ person, disabled: false })
                            : askToDisable(person)
                        }
                      >
                        {person.disabledAt ? 'Turn it on' : 'Turn it off'}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={remove.isPending}
                        onClick={() => askToRemove(person)}
                      >
                        Delete
                      </Button>
                    </>
                  }
                />
              </>
            ) : null}
            <PersonDialog open={changing} person={person} onClose={() => setChanging(false)} />
            <ShownOnce
              title={`The new password of ${person.displayName}`}
              description="Give it to them. They choose their own when they sign in."
              name="password"
              secret={password}
              onDone={() => setPassword(null)}
            />
          </Page>
        );
      }}
    </Loaded>
  );
}

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

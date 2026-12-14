import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Globe, Inbox, Plus, Send, Trash2, Users } from '@/components/icons';
import {
  Chip,
  type ChipTone,
  EmptyState,
  Notice,
  SECTION_HEADING,
  SearchPill,
  SectionCard,
} from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { confirmDialog } from '@/stores/confirmStore';
import { MailProblem, wordsOf } from '../api/client';
import type {
  AddressPersonDto,
  AvailableDomainDto,
  CheckDto,
  DomainDto,
  DomainListDto,
  PersonDto,
  ProviderListDto,
} from '../api/types';
import { useReplacing } from '../parts/Conflicts';
import { Field } from '../parts/Field';
import { ago } from '../parts/format';
import { isAdmin, isCancelled, useAdminPath, useChange, useMail, useRead } from '../parts/mail';
import { Loaded, Page } from '../parts/Page';
import { PeopleField } from '../parts/PeopleField';
import { Row, Rows } from '../parts/Rows';

const DOMAINS = '/admin/domains';
/** What another domain changes. */
const REFRESH = [DOMAINS, '/admin/doctor', '/admin/status'];

interface Words {
  tone: ChipTone;
  label: string;
  /** It finishes by itself, so the list is read again until it has. */
  moving?: boolean;
}

const RECEIVING: Record<string, Words> = {
  ready: { tone: 'success', label: 'Receives' },
  settingUp: { tone: 'warning', label: 'Setting up', moving: true },
  waitingForNameservers: { tone: 'warning', label: 'Waiting for Cloudflare', moving: true },
  notSetUp: { tone: 'neutral', label: 'Does not receive' },
  broken: { tone: 'destructive', label: 'Does not receive' },
};

const SENDING: Record<string, Words> = {
  ready: { tone: 'success', label: 'Sends' },
  settingUp: { tone: 'warning', label: 'Setting up sending', moving: true },
  checking: { tone: 'warning', label: 'Waiting for DNS', moving: true },
  notSetUp: { tone: 'neutral', label: 'Does not send' },
  broken: { tone: 'destructive', label: 'Does not send' },
};

export const isMoving = (domain: DomainDto): boolean =>
  Boolean(RECEIVING[domain.receiving]?.moving || SENDING[domain.sending]?.moving);

/** The domains, read again every few seconds while one of them is on its way. */
export const useDomains = () =>
  useRead<DomainListDto>(DOMAINS, undefined, {
    every: (list) => (list?.domains.some(isMoving) ? 4000 : false),
  });

function State({ of, words }: { of: string; words: Record<string, Words> }) {
  const state = words[of] ?? { tone: 'neutral' as const, label: of };
  return (
    <Chip tone={state.tone} dot pulse={state.moving}>
      {state.label}
    </Chip>
  );
}

export const DomainState = ({ domain }: { domain: DomainDto }) => (
  <>
    <State of={domain.receiving} words={RECEIVING} />
    <State of={domain.sending} words={SENDING} />
  </>
);

/** Adds a domain with one press. It asks only when something would be replaced. */
export function useAddDomain() {
  const { replacing, dialog } = useReplacing();
  const add = useChange(
    (client, name: string) =>
      replacing((replace) => client.post<DomainDto>(DOMAINS, { name, replace })),
    { refresh: REFRESH, done: (_, name) => `${name} is being set up.` },
  );
  return { add, dialog };
}

/** The domains of the Cloudflare account that are not here yet. */
export function AvailableDomains({ available }: { available: AvailableDomainDto[] }) {
  const { add, dialog } = useAddDomain();
  return (
    <>
      <Rows label="Domains to add">
        {available.map(({ name, active }) => (
          <Row
            key={name}
            icon={<Globe />}
            title={name}
            detail={
              active
                ? undefined
                : 'Cloudflare waits for its nameservers. Add it now and it starts by itself.'
            }
            end={
              <Button
                size="sm"
                variant="tint"
                aria-label={`Add ${name}`}
                disabled={add.isPending}
                onClick={() => add.mutate(name)}
              >
                <Plus /> {add.isPending && add.variables === name ? 'Adding' : 'Add'}
              </Button>
            }
          />
        ))}
      </Rows>
      {dialog}
    </>
  );
}

/** Every domain, and the ones that can be one after a press. */
export function Domains() {
  const { me } = useMail();
  const navigate = useNavigate();
  const to = useAdminPath();
  const list = useDomains();
  const [search, setSearch] = useState('');
  const wanted = search.trim().toLowerCase();
  const matches = ({ name }: { name: string }) => name.includes(wanted);

  return (
    <Page
      title="Domains"
      description="Add a domain of your Cloudflare account with one press. Runova Mail changes its DNS records, brings its mail here and prepares it for sending."
      actions={
        (list.data?.domains.length ?? 0) + (list.data?.available.length ?? 0) > 5 ? (
          <SearchPill
            value={search}
            onValueChange={setSearch}
            label="Filter domains"
            placeholder="Filter"
            className="w-52"
          />
        ) : undefined
      }
    >
      <Loaded of={list}>
        {({ domains, available, problem }) => {
          const here = domains.filter(matches);
          const there = available.filter(matches);
          return (
            <>
              {domains.length === 0 && isAdmin(me) && available.length > 0 ? (
                <Notice tone="primary">Press Add next to the domain you want mail for.</Notice>
              ) : null}
              {here.length > 0 ? (
                <Rows label="Domains">
                  {here.map((domain) => (
                    <Row
                      key={domain.id}
                      icon={<Globe />}
                      title={domain.name}
                      badges={<DomainState domain={domain} />}
                      detail={domain.problem ?? domain.sendingProblem}
                      onOpen={() => navigate(to(`domains/${domain.id}`))}
                    />
                  ))}
                </Rows>
              ) : null}
              {problem ? (
                <Notice
                  tone="warning"
                  action={
                    <Button asChild size="sm" variant="soft">
                      <Link to={to('connection')}>Open Connection</Link>
                    </Button>
                  }
                >
                  {problem}
                </Notice>
              ) : null}
              {there.length > 0 ? (
                <section className="space-y-2">
                  <h2 className={SECTION_HEADING}>In your Cloudflare account</h2>
                  <AvailableDomains available={there} />
                </section>
              ) : null}
              {here.length + there.length === 0 && !problem ? (
                <EmptyState
                  card
                  icon={Globe}
                  title={wanted ? 'No domain matches' : 'No domain yet'}
                  description={
                    wanted
                      ? 'Try another part of its name.'
                      : 'Add a domain to your Cloudflare account, and it shows up here.'
                  }
                />
              ) : null}
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}

/** One domain: how it does, who gets what nobody has, what it sends with, and taking it out. */
export function Domain({ id }: { id: string }) {
  const { me } = useMail();
  const list = useDomains();
  const admin = isAdmin(me);
  return (
    <Loaded of={list}>
      {({ domains }) => {
        const domain = domains.find((one) => one.id === id);
        if (!domain) {
          return (
            <Page title="Domain">
              <EmptyState
                card
                icon={Globe}
                title="This domain is not here"
                description="Somebody may have removed it."
              />
            </Page>
          );
        }
        return (
          <Page title={domain.name} actions={<DomainState domain={domain} />}>
            <Receiving domain={domain} canTest={admin} />
            {admin ? <Sending domain={domain} /> : null}
            <CatchAll key={domain.catchAllPersonId} domain={domain} />
            {admin ? <Remove domain={domain} /> : null}
          </Page>
        );
      }}
    </Loaded>
  );
}

const RECEIVING_WORDS: Record<string, string> = {
  ready: 'Mail for this domain arrives here.',
  settingUp: 'Cloudflare is turning it on. This takes a minute or two.',
  waitingForNameservers:
    'Set the nameservers that Cloudflare gave you at the company you bought the domain from. The rest happens by itself.',
  notSetUp: 'Mail for this domain does not come here.',
  broken: 'Mail for this domain does not arrive.',
};

function Receiving({ domain, canTest }: { domain: DomainDto; canTest: boolean }) {
  const { add, dialog } = useAddDomain();
  const test = useChange((client) =>
    client.post<CheckDto>(`/admin/doctor/round-trip/${domain.id}`),
  );
  return (
    <SectionCard
      headingLevel={2}
      icon={<Inbox />}
      title="Receiving"
      tone={domain.receiving === 'broken' ? 'destructive' : 'primary'}
      description={RECEIVING_WORDS[domain.receiving]}
      extra={<State of={domain.receiving} words={RECEIVING} />}
      actions={
        canTest ? (
          domain.receiving === 'broken' ? (
            <Button
              size="sm"
              variant="tint"
              disabled={add.isPending}
              onClick={() => add.mutate(domain.name)}
            >
              {add.isPending ? 'Repairing' : 'Repair'}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="soft"
              disabled={test.isPending || domain.receiving !== 'ready'}
              onClick={() => test.mutate()}
            >
              {test.isPending ? 'Testing' : 'Test it'}
            </Button>
          )
        ) : undefined
      }
    >
      {domain.problem || test.data || domain.checkedAt ? (
        <div className="space-y-2">
          {domain.problem ? <Notice tone="destructive">{domain.problem}</Notice> : null}
          {test.data ? (
            <Notice role="status" tone={test.data.state === 'ok' ? 'success' : 'destructive'}>
              {test.data.detail}
            </Notice>
          ) : null}
          {domain.checkedAt ? (
            <p className="text-xs text-muted-foreground">Checked {ago(domain.checkedAt)}</p>
          ) : null}
        </div>
      ) : null}
      {dialog}
    </SectionCard>
  );
}

const SENDING_WORDS: Record<string, string> = {
  ready: 'People can send from this domain. Others see that it is signed.',
  settingUp: 'The sending service is adding the domain.',
  checking: 'The DNS records are there. The sending service still has to see them.',
  notSetUp: 'Nobody can send from this domain.',
  broken: 'Mail from this domain does not go out.',
};

function Sending({ domain }: { domain: DomainDto }) {
  const providers = useRead<ProviderListDto>('/admin/providers');
  const { replacing, dialog } = useReplacing();
  const set = useChange(
    (client, providerId: string | null) =>
      replacing((replace) =>
        client.post<DomainDto>(`${DOMAINS}/${domain.id}/sending`, { providerId, replace }),
      ),
    { refresh: REFRESH },
  );
  const to = useAdminPath();
  const names = new Map(providers.data?.kinds.map(({ kind, name }) => [kind, name]));
  const broken = domain.sending === 'broken';
  return (
    <SectionCard
      headingLevel={2}
      icon={<Send />}
      title="Sending"
      tone={broken ? 'destructive' : 'primary'}
      description={SENDING_WORDS[domain.sending]}
      extra={<State of={domain.sending} words={SENDING} />}
      actions={
        providers.data && providers.data.providers.length > 0 && domain.sending !== 'ready' ? (
          <Button
            size="sm"
            variant="tint"
            disabled={set.isPending}
            onClick={() => set.mutate(domain.providerId)}
          >
            {set.isPending ? 'Setting up' : domain.sending === 'notSetUp' ? 'Set up' : 'Try again'}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {domain.sendingProblem ? (
          <Notice tone={broken ? 'destructive' : 'warning'}>{domain.sendingProblem}</Notice>
        ) : null}
        {providers.data?.providers.length === 0 ? (
          <Notice
            action={
              <Button asChild size="sm" variant="soft">
                <Link to={to('sending')}>Connect one</Link>
              </Button>
            }
          >
            There is no sending service yet.
          </Notice>
        ) : null}
        {providers.data && providers.data.providers.length > 0 ? (
          <Field label="Sends with" className="max-w-xs">
            {(control) => (
              <Combobox
                id={control.id}
                value={domain.providerId ?? ''}
                disabled={set.isPending}
                placeholder="Choose a service"
                options={providers.data.providers.map(({ id, kind }) => ({
                  value: id,
                  label: names.get(kind) ?? kind,
                }))}
                onChange={(providerId) => {
                  if (providerId && providerId !== domain.providerId) set.mutate(providerId);
                }}
              />
            )}
          </Field>
        ) : null}
        {domain.sendingCheckedAt ? (
          <p className="text-xs text-muted-foreground">Checked {ago(domain.sendingCheckedAt)}</p>
        ) : null}
      </div>
      {dialog}
    </SectionCard>
  );
}

function CatchAll({ domain }: { domain: DomainDto }) {
  const now = domain.catchAllPersonId;
  const person = useRead<PersonDto>(`/admin/people/${now}`, undefined, { enabled: now !== null });
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState<AddressPersonDto[]>([]);
  const save = useChange(
    (client, personId: string | null) =>
      client.put<DomainDto>(`${DOMAINS}/${domain.id}/catch-all`, { personId }),
    { refresh: [DOMAINS], done: 'Saved.' },
  );
  return (
    <SectionCard
      headingLevel={2}
      icon={<Users />}
      title="Everything else"
      description={
        now
          ? `Mail to an address nobody has goes to ${person.data?.displayName ?? 'somebody who was chosen'}.`
          : 'Mail to an address nobody has is refused, and its sender is told.'
      }
      actions={
        <>
          {now ? (
            <Button
              size="sm"
              variant="soft"
              disabled={save.isPending}
              onClick={() => save.mutate(null)}
            >
              Refuse it
            </Button>
          ) : null}
          <Button size="sm" variant="soft" onClick={() => setChoosing(!choosing)}>
            {choosing ? 'Cancel' : now ? 'Change' : 'Give it to somebody'}
          </Button>
        </>
      }
    >
      {choosing ? (
        <div className="space-y-3">
          <PeopleField single label="Who gets it" value={chosen} onChange={setChosen} />
          <Button
            size="sm"
            disabled={!chosen[0] || save.isPending}
            onClick={() => chosen[0] && save.mutate(chosen[0].id)}
          >
            Save
          </Button>
        </div>
      ) : null}
    </SectionCard>
  );
}

function Remove({ domain }: { domain: DomainDto }) {
  const navigate = useNavigate();
  const to = useAdminPath();
  const remove = useChange(
    (client, onlyHere: boolean) =>
      client.delete(`${DOMAINS}/${domain.id}`, onlyHere ? { onlyHere } : undefined),
    { refresh: [...REFRESH, '/admin/addresses', '/admin/people'], quiet: true },
  );

  async function ask() {
    const yes = await confirmDialog({
      title: `Remove ${domain.name}?`,
      description:
        'Its addresses go, and no mail for it arrives any more. Cloudflare and the sending service are put back as they were. Mail that arrived stays with the people who have it.',
      confirmLabel: 'Remove the domain',
      variant: 'destructive',
      typeToConfirm: domain.name,
    });
    if (!yes) return;
    try {
      await remove.mutateAsync(false);
    } catch (error) {
      if (isCancelled(error)) return;
      // The account may be gone, and then nothing can be put back there. That must not keep it here.
      const anyway =
        error instanceof MailProblem &&
        /^(cloudflare|provider)-/.test(error.slug) &&
        (await confirmDialog({
          title: 'Remove it only here?',
          description: `${wordsOf(error)} Its records at Cloudflare can stay as they are, and you clean them up there.`,
          confirmLabel: 'Remove it only here',
          variant: 'destructive',
        }));
      if (!anyway) {
        toast.error(wordsOf(error));
        return;
      }
      try {
        await remove.mutateAsync(true);
      } catch (again) {
        toast.error(wordsOf(again));
        return;
      }
    }
    toast.success(`${domain.name} is removed.`);
    navigate(to('domains'));
  }

  return (
    <SectionCard
      headingLevel={2}
      tone="neutral"
      icon={<Trash2 />}
      title="Remove this domain"
      description="Takes back what was changed at Cloudflare and at the sending service."
      actions={
        <Button size="sm" variant="danger" disabled={remove.isPending} onClick={ask}>
          {remove.isPending ? 'Removing' : 'Remove'}
        </Button>
      }
    />
  );
}

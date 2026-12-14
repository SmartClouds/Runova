import { type ReactNode, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ExternalLink, Globe } from '@/components/icons';
import { Chip, EmptyState, GLASS_CARD, Notice } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { AddressForm, AddressState, TokenForm, useCloudflare } from '../admin/Cloudflare';
import { AvailableDomains, DomainState, useDomains } from '../admin/Domains';
import { ProviderForm, useProviders } from '../admin/SendingServices';
import { useAdminPath, useMail } from '../parts/mail';
import { Loaded, Page } from '../parts/Page';

const STEPS = ['Cloudflare', 'Address', 'Domains', 'Sending', 'Done'] as const;

/** The step that is not over after one: there can be more domains to add. */
const DOMAINS = 2;

/** From a server with an owner to one that receives and sends, a step at a time. */
export function Guide() {
  const navigate = useNavigate();
  const to = useAdminPath();
  const cloudflare = useCloudflare();
  const domains = useDomains();
  const providers = useProviders();
  // `waits`: what the step is for was missing when it was opened.
  const [at, setAt] = useState<{ step: number; waits: boolean } | null>(null);

  const missing = [
    cloudflare.data?.connected === false,
    cloudflare.data?.address === null,
    domains.data?.domains.length === 0,
    providers.data?.providers.length === 0,
  ];
  const known = cloudflare.data && domains.data && providers.data;
  const first = missing.indexOf(true);
  // Somebody who comes back goes on where something is still missing.
  const step = at?.step ?? (known ? (first < 0 ? STEPS.length - 1 : first) : -1);

  const open = (index: number) => setAt({ step: index, waits: missing[index] === true });
  const next = () => open(step + 1);
  if (known && !at) open(step);
  else if (at?.waits && at.step !== DOMAINS && !missing[at.step]) next();

  const buttons = (done: boolean) => (
    <div className="mt-5 flex justify-end gap-2">
      {step > 0 ? (
        <Button variant="soft" onClick={() => open(step - 1)}>
          Back
        </Button>
      ) : null}
      <Button variant={done ? 'default' : 'soft'} onClick={next}>
        {done ? 'Go on' : 'Do this later'}
      </Button>
    </div>
  );

  return (
    <Page
      title="Set up your mail server"
      description="Four short steps. Each can wait, and the overview reminds you."
    >
      <ol className="flex flex-wrap gap-x-1 gap-y-2" aria-label="Steps">
        {STEPS.map((name, index) => {
          const done = index < missing.length && known !== undefined && !missing[index];
          return (
            <li key={name}>
              <button
                type="button"
                aria-current={index === step ? 'step' : undefined}
                onClick={() => open(index)}
                className={cn(
                  'flex h-8 cursor-pointer items-center gap-2 rounded-full pl-1.5 pr-3 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                  index === step
                    ? 'bg-primary/12 text-primary'
                    : 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground',
                )}
              >
                <span
                  className={cn(
                    'flex size-5 items-center justify-center rounded-full text-[11px]',
                    done ? 'bg-success/15 text-success' : 'bg-foreground/[0.08]',
                  )}
                >
                  {done ? <Check className="size-3" aria-label="Done" /> : index + 1}
                </span>
                {name}
              </button>
            </li>
          );
        })}
      </ol>
      <Loaded of={{ ...cloudflare, data: known && cloudflare.data }} rows={2}>
        {(status) => (
          <div className={cn(GLASS_CARD, 'p-5')}>
            {step === 0 ? (
              <Step
                title="Connect Cloudflare"
                about="It receives the mail for your domains and passes it on to this server. This server makes every setting there by itself."
              >
                {status.connected ? (
                  <Ok>Cloudflare is connected.</Ok>
                ) : (
                  <TokenForm status={status} />
                )}
                {buttons(status.connected)}
              </Step>
            ) : null}
            {step === 1 ? (
              <Step
                title="Choose the address"
                about="Where you and everybody else open their mail. No port of this server is opened for it."
              >
                {status.address ? (
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono">{status.address.url}</span>
                    <AddressState address={status.address} />
                  </p>
                ) : status.connected ? (
                  <AddressForm
                    key={domains.data?.available[0]?.name}
                    suggestion={suggestionFrom(
                      domains.data?.domains[0]?.name ?? domains.data?.available[0]?.name,
                    )}
                  />
                ) : (
                  <Notice>Connect Cloudflare first.</Notice>
                )}
                {buttons(status.address !== null)}
              </Step>
            ) : null}
            {step === 2 ? (
              <Step
                title="Add your domains"
                about="Press Add next to each domain you want mail for."
              >
                <div className="space-y-3">
                  {domains.data?.domains.map((domain) => (
                    <p key={domain.id} className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium">{domain.name}</span>
                      <DomainState domain={domain} />
                    </p>
                  ))}
                  {domains.data && domains.data.available.length > 0 ? (
                    <AvailableDomains available={domains.data.available} />
                  ) : null}
                  {domains.data?.problem ? (
                    <Notice tone="warning">{domains.data.problem}</Notice>
                  ) : domains.data?.domains.length === 0 && domains.data.available.length === 0 ? (
                    <EmptyState
                      size="sm"
                      icon={Globe}
                      title="Your Cloudflare account has no domain"
                      description="Add one there, and it shows up here."
                    />
                  ) : null}
                </div>
                {buttons((domains.data?.domains.length ?? 0) > 0)}
              </Step>
            ) : null}
            {step === 3 ? (
              <Step
                title="Connect a sending service"
                about="It carries your mail to other servers, and keeps it out of spam folders. One key serves every domain."
              >
                {providers.data && providers.data.providers.length > 0 ? (
                  <Ok>
                    {providers.data.kinds.find(
                      ({ kind }) => kind === providers.data.providers[0]?.kind,
                    )?.name ?? 'It'}{' '}
                    is connected.
                  </Ok>
                ) : (
                  <ProviderForm kinds={providers.data?.kinds ?? []} />
                )}
                {buttons((providers.data?.providers.length ?? 0) > 0)}
              </Step>
            ) : null}
            {step >= 4 ? (
              <Finished address={status.address?.url} onClose={() => navigate(to())} />
            ) : null}
          </div>
        )}
      </Loaded>
    </Page>
  );
}

const suggestionFrom = (domain: string | undefined): string => (domain ? `mail.${domain}` : '');

function Step({ title, about, children }: { title: string; about: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">{about}</p>
      </div>
      {children}
    </section>
  );
}

const Ok = ({ children }: { children: ReactNode }) => (
  <Chip tone="success" className="h-7 px-3 text-xs">
    <Check /> {children}
  </Chip>
);

function Finished({ address, onClose }: { address?: string; onClose: () => void }) {
  const { hostname, openExternal } = useMail();
  // The setup often runs on a temporary address, and that one stops.
  const elsewhere = address && hostname !== null && new URL(address).hostname !== hostname;
  return (
    <section className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold">That is all</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Domains finish by themselves in a minute or two. Give everybody else a mailbox under
          People, and save the recovery key under Backups.
        </p>
      </div>
      {elsewhere ? (
        <Notice tone="primary">
          From now on, your mail is at <span className="font-mono">{address}</span>. Sign in there
          with the same address and password.
        </Notice>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {elsewhere ? (
          <Button onClick={() => openExternal(address)}>
            Open it <ExternalLink />
          </Button>
        ) : null}
        <Button variant={elsewhere ? 'soft' : 'default'} onClick={onClose}>
          Go to the overview
        </Button>
      </div>
    </section>
  );
}

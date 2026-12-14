import { Link } from 'react-router-dom';
import {
  CircleAlert,
  Database,
  Globe,
  HardDrive,
  ListChecks,
  TriangleAlert,
  Users,
} from '@/components/icons';
import { Chip, MetricTile, Notice, SectionCard } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import type { BackupsDto, DayDto, PushStatusDto, StatusDto, WarningDto } from '../api/types';
import { ago, bytes, count } from '../parts/format';
import { isOwner, useAdminPath, useMail, useRead } from '../parts/mail';
import { Loaded, Page } from '../parts/Page';
import { Checks } from './Checks';
import { useCloudflare } from './Cloudflare';
import { DayBars } from './DayBars';
import { useDomains } from './Domains';
import { useProviders } from './SendingServices';

interface Step {
  done: boolean;
  title: string;
  why: string;
  screen: string;
}

/** What a new server still needs, in the order it makes sense. Undefined until all of it is known. */
function useSteps(): Step[] | undefined {
  const { me } = useMail();
  const owner = isOwner(me);
  const cloudflare = useCloudflare().data;
  const domains = useDomains().data;
  const providers = useProviders().data;
  const push = useRead<PushStatusDto>('/admin/push').data;
  const backups = useRead<BackupsDto>('/admin/backups', undefined, { enabled: owner }).data;
  if (!cloudflare || !domains || !providers || !push || (owner && !backups)) return undefined;
  return [
    {
      done: cloudflare.connected,
      title: 'Connect Cloudflare',
      why: 'It brings the mail here.',
      screen: 'connection',
    },
    {
      done: cloudflare.address !== null,
      title: 'Choose the address',
      why: 'Where everybody opens their mail.',
      screen: 'connection',
    },
    {
      done: domains.domains.length > 0,
      title: 'Add a domain',
      why: 'One press for each.',
      screen: 'domains',
    },
    {
      done: providers.providers.length > 0,
      title: 'Connect a sending service',
      why: 'So that people can write to other servers.',
      screen: 'sending',
    },
    ...(backups
      ? [
          {
            done: backups.keyShownAt !== null,
            title: 'Save the recovery key',
            why: 'No backup can be opened without it.',
            screen: 'backups',
          },
          {
            done: backups.place !== null,
            title: 'Keep backups somewhere else',
            why: 'For the day this server is gone.',
            screen: 'backups',
          },
        ]
      : []),
    {
      done: push.connected,
      title: 'Turn notifications on',
      why: 'So that phones hear about new mail.',
      screen: 'server',
    },
  ];
}

function WhatIsLeft() {
  const to = useAdminPath();
  const steps = useSteps();
  const left = steps?.filter(({ done }) => !done) ?? [];
  if (!steps || left.length === 0) return null;
  return (
    <SectionCard
      headingLevel={2}
      icon={<ListChecks />}
      title="What is left to set up"
      extra={<Chip>{`${steps.length - left.length} of ${steps.length} done`}</Chip>}
    >
      <ul className="divide-y divide-foreground/[0.06]">
        {left.map(({ title, why, screen }, index) => (
          <li
            key={title}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 first:pt-0 last:pb-0"
          >
            <div className="min-w-0 flex-1 basis-48">
              <p className="text-sm font-medium">{title}</p>
              <p className="text-xs text-muted-foreground">{why}</p>
            </div>
            <Button asChild size="sm" variant={index === 0 ? 'default' : 'soft'}>
              <Link to={to(screen)} aria-label={title}>
                {index === 0 ? 'Do it now' : 'Open'}
              </Link>
            </Button>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

const some = (value: number, name: string): string[] =>
  value > 0 ? [`${value.toLocaleString('en')} ${name}`] : [];
const sum = (days: DayDto[], name: 'spam' | 'refused' | 'bounced'): number =>
  days.reduce((total, day) => total + day[name], 0);

/** Below this the disk is about to be full, and a full disk loses no mail but takes none either. */
const LITTLE_ROOM = 2 * 1024 ** 3;

/** How the server does, at a glance. */
export function Overview() {
  const { me } = useMail();
  const status = useRead<StatusDto>('/admin/status', undefined, { every: 60_000 });
  return (
    <Page title="Overview">
      <WhatIsLeft />
      <Loaded of={status}>
        {({ people, domains, addresses, mailBytes, databaseBytes, freeBytes, waiting, days }) => (
          <>
            {freeBytes !== null && freeBytes < LITTLE_ROOM ? (
              <Notice tone="destructive">
                Only {bytes(freeBytes)} are free on this server. New mail waits at its senders once
                it is full.
              </Notice>
            ) : null}
            {waiting > 0 ? (
              <Notice tone="warning">
                {count(waiting, 'message waits', 'messages wait')} to go out. They are tried again
                by themselves.
              </Notice>
            ) : null}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <MetricTile icon={<Users />} label="People" value={people.toLocaleString('en')} />
              <MetricTile
                icon={<Globe />}
                label="Domains"
                value={
                  <>
                    {domains.toLocaleString('en')}{' '}
                    <span className="inline-block text-xs font-normal tracking-normal text-muted-foreground">
                      {count(addresses, 'address', 'addresses')}
                    </span>
                  </>
                }
              />
              <MetricTile
                icon={<Database />}
                label="Mail"
                value={
                  <>
                    {bytes(mailBytes)}{' '}
                    <span className="inline-block text-xs font-normal tracking-normal text-muted-foreground">
                      and {bytes(databaseBytes)} index
                    </span>
                  </>
                }
              />
              <MetricTile
                icon={<HardDrive />}
                label="Free space"
                value={freeBytes === null ? 'Not known' : bytes(freeBytes)}
              />
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              <DayBars
                title="Mail that came"
                unit="received"
                note={[
                  ...some(sum(days, 'spam'), 'spam'),
                  ...some(sum(days, 'refused'), 'refused'),
                ].join(', ')}
                days={days.map(({ day, received, spam, refused }) => ({
                  day,
                  value: received,
                  more: [...some(spam, 'spam'), ...some(refused, 'refused')].join(', '),
                }))}
              />
              <DayBars
                title="Mail that went out"
                unit="sent"
                note={some(sum(days, 'bounced'), 'came back').join('')}
                days={days.map(({ day, sent, bounced }) => ({
                  day,
                  value: sent,
                  more: some(bounced, 'came back').join(''),
                }))}
              />
            </div>
          </>
        )}
      </Loaded>
      <Checks />
      {isOwner(me) ? <Warnings /> : null}
    </Page>
  );
}

/** What the server wrote into its log since it started, newest first. */
function Warnings() {
  const warnings = useRead<WarningDto[]>('/admin/warnings').data;
  if (!warnings || warnings.length === 0) return null;
  return (
    <SectionCard
      headingLevel={2}
      tone="neutral"
      icon={<CircleAlert />}
      title="From the server's log"
      description="Warnings and faults since it started."
    >
      <ul className="max-h-96 divide-y divide-foreground/[0.06] overflow-y-auto">
        {warnings.map(({ at, level, source, message, error }, index) => (
          <li key={`${at}-${index}`} className="space-y-1 py-2.5 text-sm">
            <p className="flex items-start gap-2">
              <TriangleAlert
                aria-label={level}
                className={
                  level === 'warning'
                    ? 'mt-0.5 size-3.5 shrink-0 text-warning'
                    : 'mt-0.5 size-3.5 shrink-0 text-destructive'
                }
              />
              <span className="min-w-0 break-words">{message}</span>
            </p>
            <p className="pl-5.5 text-xs text-muted-foreground">
              {ago(at)} in {source.split('.').at(-1)}
            </p>
            {error ? (
              <details className="pl-5.5">
                <summary className="w-fit cursor-pointer rounded text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                  Details
                </summary>
                <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-foreground/[0.04] p-2 font-mono text-[11px]">
                  {error}
                </pre>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

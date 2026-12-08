import { coreErrorMessage } from '@shared/coreErrors';
import type {
  AttackDetails,
  AttackEventInfo,
  AttackKind,
  AttackRequestInfo,
  AttackTally,
  BlockedAddressInfo,
} from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { compactNumber, countryName } from '@shared/deploy/trafficFormat';
import { attackKindLabel } from '@shared/deploy/trafficValidation';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CountryFlag } from '@/components/CountryFlag';
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  LockOpen,
  Shield,
  Spinner,
} from '@/components/icons';
import { Chip, Notice } from '@/components/pageKit';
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
import { Skeleton } from '@/components/ui/skeleton';
import {
  type AnswerBand,
  answerBands,
  answeredProbes,
  attackLasted,
  attackPace,
  bandOf,
  isActive,
  strikes,
} from '@/lib/deploy/traffic/attackDetails';
import { shortAge } from '@/lib/time';
import { cn } from '@/lib/utils';
import { OffenceChip } from '../security/blocks/OffenceChip';
import { ago, dateTime, fromNow } from '../security/format';
import { useAttack } from './hooks';
import { ATTACK_DETAILS_TEXT as TEXT } from './messages';

/**
 * Everything known about one attack (E126), opened from a row of the Security card. The header
 * says who and where; a strip draws each kept request along its own time, coloured by how the
 * server answered, so a burst and a slow crawl look different at a glance; a probe the server
 * answered is called out above everything, and a web shell that answered (T030) in red with what
 * to do about it. Previous and Next (and the arrow keys) walk the table,
 * and an attack from the same address opens in place. The row is on screen at once; the requests
 * follow from the core.
 */

/** The answer colours: an answered probe is the worrying one, a refusal the quiet one. */
const BAND_COLOUR: Record<AnswerBand, string> = {
  answered: 'bg-warning',
  redirected: 'bg-primary',
  refused: 'bg-muted-foreground/45',
  failed: 'bg-destructive',
  other: 'bg-foreground/25',
};

const BAND_PILL: Record<AnswerBand, string> = {
  answered: 'bg-warning/15 text-warning',
  redirected: 'bg-primary/12 text-primary',
  refused: 'bg-foreground/[0.06] text-muted-foreground',
  failed: 'bg-destructive/12 text-destructive',
  other: 'bg-foreground/[0.06] text-muted-foreground',
};

const SECTION = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground';

function clock(unixMs: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZone,
    }).format(unixMs);
  } catch {
    return new Intl.DateTimeFormat([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(unixMs);
  }
}

export interface AttackDetailsDialogProps {
  serverId: string;
  /** The attacks of the table, in its order, for Previous and Next. */
  events: readonly AttackEventInfo[];
  /** The one the person opened. */
  initial: AttackEventInfo;
  admin: boolean;
  timeZone: string;
  /** Kind colours, by kind, as the card's chart draws them. */
  kindColour: (kind: AttackKind) => string;
  siteName: (siteId: string | undefined) => string;
  /** The site's first domain, for opening it; none for every site. */
  siteDomain: (siteId: string | undefined) => string | null;
  blocks: readonly BlockedAddressInfo[];
  busy: string | null;
  onBlock: (event: AttackEventInfo) => Promise<void>;
  onUnblock: (entry: BlockedAddressInfo) => Promise<void>;
  onClose: () => void;
}

export function AttackDetailsDialog(props: AttackDetailsDialogProps): React.JSX.Element {
  const { events, initial, onClose } = props;
  const [current, setCurrent] = useState<AttackEventInfo>(initial);
  const position = events.findIndex((event) => event.id === current.id);

  function step(by: number): void {
    const next = events[position + by];
    if (position >= 0 && next) setCurrent(next);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-w-2xl"
        // The dialog itself takes focus, so the arrow keys step at once and the first Escape
        // closes it rather than the copy button's tooltip.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') step(1);
          if (event.key === 'ArrowLeft') step(-1);
        }}
      >
        <AttackBody key={current.id} {...props} row={current} onOpen={setCurrent} />
        <DialogFooter className="items-center sm:justify-between">
          {position >= 0 ? (
            <div className="flex items-center gap-1">
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={TEXT.previous}
                disabled={position === 0}
                onClick={() => step(-1)}
              >
                <ChevronLeft />
              </Button>
              <span className="min-w-14 text-center text-xs tabular-nums text-muted-foreground">
                {TEXT.position(position + 1, events.length)}
              </span>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={TEXT.next}
                disabled={position === events.length - 1}
                onClick={() => step(1)}
              >
                <ChevronRight />
              </Button>
            </div>
          ) : (
            <span />
          )}
          <BlockAction {...props} event={current} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BlockAction({
  event,
  admin,
  blocks,
  busy,
  onBlock,
  onUnblock,
}: AttackDetailsDialogProps & { event: AttackEventInfo }): React.JSX.Element | null {
  if (!admin) return null;
  const entry = blocks.find((block) => block.network === event.address);
  const working = busy === event.address;
  if (entry) {
    return (
      <Button
        variant="soft"
        disabled={busy === entry.network}
        aria-label={TEXT.unblock(event.address)}
        onClick={() => void onUnblock(entry)}
      >
        {busy === entry.network ? <Spinner className="motion-safe:animate-spin" /> : <LockOpen />}
        Unblock
      </Button>
    );
  }
  if (event.blocked) return null;
  return (
    <Button
      variant="danger"
      disabled={working}
      aria-label={TEXT.block(event.address)}
      onClick={() => void onBlock(event)}
    >
      {working ? <Spinner className="motion-safe:animate-spin" /> : <Ban />}
      Block
    </Button>
  );
}

function AttackBody(
  props: AttackDetailsDialogProps & {
    row: AttackEventInfo;
    onOpen: (event: AttackEventInfo) => void;
  },
): React.JSX.Element {
  const { serverId, row, timeZone, kindColour, siteName, siteDomain, blocks, onOpen } = props;
  const query = useAttack(serverId, row.id);
  const details = query.data?.details ?? null;
  const event = details?.event ?? row;
  const entry = blocks.find((block) => block.network === event.address);
  const blocked = event.blocked || entry !== undefined;
  const colour = kindColour(event.kind);

  return (
    <>
      <DialogHeader className="pr-8">
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl [&_svg]:size-[18px]"
            style={{
              backgroundColor: `color-mix(in srgb, ${colour} 16%, transparent)`,
              color: colour,
            }}
          >
            <Shield />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <DialogTitle className="font-mono text-[17px] font-semibold tracking-tight">
                {event.address}
              </DialogTitle>
              <CopyButton text={event.address} label={`Copy ${event.address}`} alwaysVisible />
              <StateChip event={event} blocked={blocked} />
              {entry && <OffenceChip offence={entry.offence} earlier={entry.earlier} />}
            </div>
            <DialogDescription asChild>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                <span className="font-medium text-foreground">
                  {attackKindLabel(event.kind)} on {siteName(event.siteId)}
                </span>
                {event.country && (
                  <span className="flex items-center gap-1.5">
                    <span aria-hidden className="text-muted-foreground/50">
                      ·
                    </span>
                    <CountryFlag
                      countryCode={event.country}
                      className="h-2.5 w-[15px] shrink-0 rounded-[2px]"
                    />
                    <span>{countryName(event.country)}</span>
                  </span>
                )}
              </div>
            </DialogDescription>
            <p className="text-xs text-muted-foreground">{TEXT.explain[event.kind]}</p>
            {entry && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground [&_svg]:size-3">
                <Ban aria-hidden />
                {TEXT.blockedLine(
                  entry.automatic,
                  entry.createdBy,
                  ago(entry.createdAtUnixMs),
                  entry.expiresAtUnixMs ? fromNow(entry.expiresAtUnixMs) : null,
                )}
              </p>
            )}
          </div>
        </div>
      </DialogHeader>

      <div className="-mx-6 min-h-0 space-y-5 overflow-y-auto px-6 pb-1">
        {details &&
          (details.event.kind === 'shell' ? (
            <ShellAnswered {...props} details={details} blocked={blocked} />
          ) : (
            <AnsweredWarning details={details} />
          ))}
        <Glance event={event} siteName={siteName} siteDomain={siteDomain} />
        {query.isPending ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : query.isError ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {coreErrorMessage(query.error)}
          </p>
        ) : !details ? (
          <>
            <Notice size="sm">{TEXT.olderCore}</Notice>
            <Tried paths={row.samplePaths} />
          </>
        ) : details.requests.length === 0 ? (
          <>
            <Notice size="sm">{TEXT.noRequests}</Notice>
            <Tried paths={details.event.samplePaths} />
          </>
        ) : (
          <>
            <Strip details={details} timeZone={timeZone} />
            <Answers statuses={details.statuses} />
            <RequestLog requests={details.requests} timeZone={timeZone} />
            <Agents agents={details.agents} />
          </>
        )}
        {details && (
          <Others
            related={details.related}
            kindColour={kindColour}
            siteName={siteName}
            onOpen={onOpen}
          />
        )}
      </div>
    </>
  );
}

function StateChip({
  event,
  blocked,
}: {
  event: AttackEventInfo;
  blocked: boolean;
}): React.JSX.Element {
  if (blocked) {
    return (
      <Chip tone="neutral">
        <Ban /> Blocked
      </Chip>
    );
  }
  if (isActive(event.lastSeenAtUnixMs)) {
    return (
      <Chip tone="destructive" dot pulse>
        {TEXT.active}
      </Chip>
    );
  }
  return <Chip tone="neutral">{TEXT.quietFor(shortAge(event.lastSeenAtUnixMs))}</Chip>;
}

function AnsweredWarning({ details }: { details: AttackDetails }): React.JSX.Element | null {
  const answered = answeredProbes(details.event.kind, details.requests);
  if (answered.count === 0) return null;
  return (
    <div role="note" aria-label={TEXT.answeredProbes}>
      <Notice tone="warning" size="sm">
        <p>{TEXT.answeredBody(answered.count, answered.paths.length)}</p>
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {answered.paths.map((path) => (
            <li
              key={path}
              className="max-w-full break-all rounded bg-warning/10 px-1.5 py-0.5 font-mono text-[11px] text-foreground"
            >
              {path}
            </li>
          ))}
        </ul>
      </Notice>
    </div>
  );
}

/**
 * A web shell path that answered 2xx (T030): the site may be compromised, so this says so in red,
 * names the paths, and lists what to do now, with a way to each step the app can take.
 */
function ShellAnswered({
  serverId,
  details,
  blocked,
  admin,
  busy,
  siteName,
  onBlock,
}: AttackDetailsDialogProps & {
  details: AttackDetails;
  blocked: boolean;
}): React.JSX.Element | null {
  const navigate = useNavigate();
  const answered = answeredProbes(details.event.kind, details.requests);
  if (answered.count === 0) return null;
  const event = details.event;
  const server = encodeURIComponent(serverId);
  // The text wraps beside its button, so every button stays on the right.
  const step = 'grid grid-cols-[1fr_auto] items-center gap-x-3';
  return (
    <Notice tone="destructive" size="sm" role="alert" aria-label={TEXT.shellAnswered}>
      <p className="font-semibold text-destructive">{TEXT.shellAnswered}</p>
      <p className="mt-0.5">
        {TEXT.shellAnsweredBody(siteName(event.siteId), answered.paths.length)}
      </p>
      <ul className="mt-1.5 flex flex-wrap gap-1.5">
        {answered.paths.map((path) => (
          <li
            key={path}
            className="max-w-full break-all rounded bg-destructive/10 px-1.5 py-0.5 font-mono text-[11px] text-foreground"
          >
            {path}
          </li>
        ))}
      </ul>
      <p className="mt-3 font-semibold">{TEXT.shellSteps}</p>
      <ol aria-label={TEXT.shellSteps} className="mt-1 list-decimal space-y-1.5 pl-4">
        <li>
          <div className={step}>
            <span>{TEXT.shellStepBlock(event.address)}</span>
            {admin && !blocked && (
              <Button
                size="sm"
                variant="danger"
                disabled={busy === event.address}
                onClick={() => void onBlock(event)}
              >
                <Ban /> {TEXT.blockThis}
              </Button>
            )}
          </div>
        </li>
        <li>
          <div className={step}>
            <span>{TEXT.shellStepFiles}</span>
            <Button
              size="sm"
              variant="soft"
              onClick={() => navigate(`/deploy?server=${server}&view=files`)}
            >
              {TEXT.openFiles}
            </Button>
          </div>
        </li>
        <li>
          <div className={step}>
            <span>{TEXT.shellStepSwitch}</span>
            <Button
              size="sm"
              variant="soft"
              onClick={() => navigate(`/deploy?server=${server}&view=websites`)}
            >
              {TEXT.openWebsites}
            </Button>
          </div>
        </li>
        <li>
          <div className={step}>
            <span>{TEXT.shellStepCheck}</span>
            {event.siteId && (
              <Button
                size="sm"
                variant="soft"
                onClick={() =>
                  navigate(
                    `/deploy?server=${server}&view=websites&site=${encodeURIComponent(event.siteId ?? '')}&tab=files`,
                  )
                }
              >
                {TEXT.checkSiteFiles}
              </Button>
            )}
          </div>
        </li>
      </ol>
    </Notice>
  );
}

function Glance({
  event,
  siteName,
  siteDomain,
}: {
  event: AttackEventInfo;
  siteName: AttackDetailsDialogProps['siteName'];
  siteDomain: AttackDetailsDialogProps['siteDomain'];
}): React.JSX.Element {
  const domain = siteDomain(event.siteId);
  const tiles: { label: string; value: React.ReactNode; hint?: string }[] = [
    { label: TEXT.requests, value: compactNumber(event.count) },
    {
      label: TEXT.lasted,
      value: attackLasted(event.firstSeenAtUnixMs, event.lastSeenAtUnixMs),
      hint: `first ${ago(event.firstSeenAtUnixMs)}, last ${ago(event.lastSeenAtUnixMs)}`,
    },
    {
      label: TEXT.pace,
      value: attackPace(event.count, event.firstSeenAtUnixMs, event.lastSeenAtUnixMs),
    },
    {
      label: TEXT.site,
      value: domain ? (
        <button
          type="button"
          aria-label={TEXT.openSite(domain)}
          title={TEXT.openSite(domain)}
          onClick={() => void window.runova.shell.openExternal(`https://${domain}`)}
          className="group/site inline-flex max-w-full cursor-pointer items-center gap-1 rounded text-left font-semibold text-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate">{domain}</span>
          <ExternalLink className="size-3 shrink-0 opacity-50 group-hover/site:opacity-100" />
        </button>
      ) : (
        siteName(event.siteId)
      ),
    },
  ];
  return (
    <ul
      aria-label={TEXT.glance}
      className="grid grid-cols-2 overflow-hidden rounded-xl bg-foreground/[0.03] shadow-[inset_0_0_0_1px_hsl(var(--foreground)/0.06)] sm:grid-cols-[1fr_1fr_1fr_1.7fr]"
    >
      {tiles.map((tile, index) => (
        <li
          key={tile.label}
          className={cn(
            'min-w-0 px-3.5 py-2.5',
            index > 0 && 'sm:shadow-[inset_1px_0_0_hsl(var(--foreground)/0.06)]',
          )}
          title={tile.hint}
        >
          <span className="block text-[11px] text-muted-foreground">{tile.label}</span>
          <span className="block truncate text-sm font-semibold tabular-nums">{tile.value}</span>
        </li>
      ))}
    </ul>
  );
}

/** The signature of the dialog: each kept request as a strike along its own time. */
function Strip({
  details,
  timeZone,
}: {
  details: AttackDetails;
  timeZone: string;
}): React.JSX.Element {
  const ticks = useMemo(() => strikes(details.requests), [details.requests]);
  const from = clock(ticks.from, timeZone);
  const to = clock(ticks.to, timeZone);
  return (
    <figure className="space-y-1.5">
      <div
        role="img"
        aria-label={TEXT.strip(ticks.marks.length, from, to)}
        className="relative h-12 overflow-hidden rounded-lg bg-foreground/[0.035] shadow-[inset_0_0_0_1px_hsl(var(--foreground)/0.05)]"
      >
        <span aria-hidden className="absolute inset-x-2 bottom-2 h-px bg-foreground/10" />
        {ticks.marks.map((mark, index) => (
          <span
            // Requests can share a moment, and marks never reorder, so the index is the key.
            key={index}
            aria-hidden
            className={cn(
              'absolute bottom-2 w-[3px] origin-bottom -translate-x-1/2 rounded-full motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-50 motion-safe:fill-mode-both',
              BAND_COLOUR[mark.band],
              mark.band === 'answered' ? 'h-8' : 'h-5 opacity-80',
            )}
            style={{
              left: `calc(0.75rem + (100% - 1.5rem) * ${mark.at})`,
              animationDelay: `${index * 14}ms`,
              animationDuration: '260ms',
            }}
          />
        ))}
      </div>
      <figcaption className="flex items-center justify-between gap-3 font-mono text-[10.5px] tabular-nums text-muted-foreground">
        <span>{from}</span>
        <span className="font-sans">
          {TEXT.stripCaption(details.requests.length, details.event.count)}
        </span>
        <span>{to}</span>
      </figcaption>
    </figure>
  );
}

function Answers({ statuses }: { statuses: readonly AttackTally[] }): React.JSX.Element | null {
  const bands = answerBands(statuses);
  const total = bands.reduce((sum, band) => sum + band.count, 0);
  if (total === 0) return null;
  return (
    <section className="space-y-2">
      <h3 className={SECTION}>{TEXT.answers}</h3>
      <div aria-hidden className="flex h-2 gap-0.5 overflow-hidden rounded-full">
        {bands.map((band) => (
          <span
            key={band.band}
            className={cn(
              'h-full first:rounded-l-full last:rounded-r-full',
              BAND_COLOUR[band.band],
            )}
            style={{ flexGrow: band.count, flexBasis: 0 }}
          />
        ))}
      </div>
      <ul aria-label={TEXT.answers} className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {bands.map((band) => (
          <li key={band.band} className="flex items-center gap-1.5">
            <span aria-hidden className={cn('h-2 w-2 rounded-[2px]', BAND_COLOUR[band.band])} />
            <span className="text-muted-foreground">{band.label}</span>
            <span className="font-semibold tabular-nums">{band.count}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RequestLog({
  requests,
  timeZone,
}: {
  requests: readonly AttackRequestInfo[];
  timeZone: string;
}): React.JSX.Element {
  const head = 'px-2 py-1.5 text-left text-[10.5px] font-medium text-muted-foreground';
  return (
    <section className="space-y-2">
      <h3 className={SECTION}>{TEXT.log}</h3>
      <div className="overflow-hidden rounded-lg shadow-[inset_0_0_0_1px_hsl(var(--foreground)/0.06)]">
        <table aria-label={TEXT.log} className="w-full table-fixed text-xs">
          <colgroup>
            <col className="w-[5.25rem]" />
            <col className="w-[4.25rem]" />
            <col className="w-[3.75rem]" />
            <col />
          </colgroup>
          <thead className="bg-foreground/[0.03]">
            <tr>
              <th className={head}>{TEXT.logHeads.time}</th>
              <th className={head}>{TEXT.logHeads.method}</th>
              <th className={head}>{TEXT.logHeads.status}</th>
              <th className={head}>{TEXT.logHeads.path}</th>
            </tr>
          </thead>
          <tbody>
            {requests.map((request, index) => {
              const band = bandOf(request.status);
              return (
                <tr
                  key={index}
                  className="align-top [&>td]:shadow-[inset_0_1px_0_hsl(var(--foreground)/0.05)]"
                >
                  <td
                    className="px-2 py-1.5 font-mono text-[11px] tabular-nums text-muted-foreground"
                    title={dateTime(request.atUnixMs)}
                  >
                    {clock(request.atUnixMs, timeZone)}
                  </td>
                  <td className="px-2 py-1.5">
                    <span className="rounded bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide">
                      {request.method}
                    </span>
                  </td>
                  <td className="px-2 py-1.5">
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums',
                        BAND_PILL[band],
                      )}
                    >
                      {request.status || '-'}
                    </span>
                  </td>
                  <td className="min-w-0 px-2 py-1.5">
                    <span className="block break-all font-mono text-[11px] leading-snug">
                      {request.path}
                    </span>
                    {request.host && (
                      <span className="block truncate text-[10.5px] text-muted-foreground">
                        {request.host}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Agents({ agents }: { agents: readonly AttackTally[] }): React.JSX.Element {
  const total = agents.reduce((sum, agent) => sum + agent.count, 0);
  return (
    <section className="space-y-2">
      <h3 className={SECTION}>{TEXT.agents}</h3>
      {agents.length === 0 ? (
        <p className="text-xs text-muted-foreground">{TEXT.noAgent}</p>
      ) : (
        <ul aria-label={TEXT.agents} className="space-y-1.5">
          {agents.map((agent) => (
            <li key={agent.value} className="space-y-1">
              <div className="flex items-baseline justify-between gap-3 text-xs">
                <span className="min-w-0 truncate font-mono text-[11px]" title={agent.value}>
                  {agent.value}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{agent.count}</span>
              </div>
              <div aria-hidden className="h-1 overflow-hidden rounded-full bg-foreground/[0.06]">
                <div
                  className="h-full rounded-full bg-foreground/35"
                  style={{ width: `${(agent.count / Math.max(1, total)) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Tried({ paths }: { paths: readonly string[] }): React.JSX.Element {
  return (
    <section className="space-y-2">
      <h3 className={SECTION}>{TEXT.tried}</h3>
      <ul aria-label={TEXT.tried} className="space-y-1">
        {paths.map((path) => (
          <li
            key={path}
            className="break-all rounded-md bg-foreground/[0.04] px-2 py-1 font-mono text-[11px]"
          >
            {path}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Others({
  related,
  kindColour,
  siteName,
  onOpen,
}: {
  related: readonly AttackEventInfo[];
  kindColour: AttackDetailsDialogProps['kindColour'];
  siteName: AttackDetailsDialogProps['siteName'];
  onOpen: (event: AttackEventInfo) => void;
}): React.JSX.Element {
  return (
    <section className="space-y-2">
      <h3 className={SECTION}>{TEXT.others}</h3>
      {related.length === 0 ? (
        <p className="text-xs text-muted-foreground">{TEXT.noOthers}</p>
      ) : (
        <ul aria-label={TEXT.others} className="-mx-2">
          {related.map((other) => (
            <li key={other.id}>
              <button
                type="button"
                onClick={() => onOpen(other)}
                className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-foreground/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  aria-hidden
                  className="h-2 w-2 shrink-0 rounded-[2px]"
                  style={{ backgroundColor: kindColour(other.kind) }}
                />
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{attackKindLabel(other.kind)}</span>
                  <span className="text-muted-foreground"> on {siteName(other.siteId)}</span>
                </span>
                <span className="tabular-nums text-muted-foreground">
                  {compactNumber(other.count)}
                </span>
                <span className="w-16 shrink-0 text-right text-muted-foreground">
                  {ago(other.lastSeenAtUnixMs)}
                </span>
                <ChevronRight className="size-3 shrink-0 text-muted-foreground/60" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

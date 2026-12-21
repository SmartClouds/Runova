import {
  type AnywhereDirectoryEntry,
  type AnywhereIntent,
  type AnywhereState,
  type AnywhereTeammate,
  formatRemoteId,
  formatTypedRemoteId,
  parseRemoteId,
} from '@shared/anywhere';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Check,
  Folder,
  Globe,
  History,
  Key,
  Link,
  Lock,
  Monitor,
  Plus,
  Power,
  Route,
  Send,
  SettingsIcon,
  ShieldSolid,
  SignIn,
  Trash2,
  UserPlus,
  Users,
} from '@/components/icons';
import { Chip, FOOTER_HAIRLINE, Notice, SECTION_HEADING } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { relativeTime } from '@/hooks/useAccount';
import { cn } from '@/lib/utils';
import { useAnywhere } from '@/stores/anywhereStore';
import { useFileSendStore } from '@/stores/fileSendStore';
import { REMOTE_CARD, RemoteCardHeader } from '../remoteCard';
import { joinNames, NotSharedYet, PersonHeading } from '../teammates';
import { AccessSettingsDialog } from './AccessSettingsDialog';
import { ConnectionSheet } from './ConnectionSheet';
import { type Presence, RemoteIdDial } from './RemoteIdDial';
import { useDirectoryRefresh } from './useDirectoryRefresh';

const connect = (remoteId: string, intent: AnywhereIntent) =>
  void window.runova.anywhere.connect({ remoteId, intent });

/**
 * Runova Anywhere on the Remote page (E61): this computer's ID and who may use it, a field to
 * connect to any other computer by its ID, and the computers this account already knows.
 */
export function AnywherePanel(): React.JSX.Element {
  const state = useAnywhere();
  useDirectoryRefresh(state.status === 'online');
  if (state.status === 'signed-out') return <SignedOut />;
  return (
    <div className="flex flex-col gap-2">
      <ThisComputer state={state} />
      <Readiness state={state} />
      {state.passwordLockedUntil ? (
        <Notice tone="warning" icon={Lock}>
          Password access is locked until {new Date(state.passwordLockedUntil).toLocaleTimeString()}{' '}
          after too many wrong passwords. Teammates who ask can still connect.
        </Notice>
      ) : null}
      {state.hosted.length > 0 ? <HostedSessions state={state} /> : null}
      <ConnectCard state={state} />
      {state.outgoing ? <ConnectionSheet outgoing={state.outgoing} /> : null}
    </div>
  );
}

/** What this computer still needs before others can see and control it. */
function Readiness({ state }: { state: AnywhereState }): React.JSX.Element | null {
  const { controlUnavailable, needs } = state.readiness;
  if (!controlUnavailable && needs.length === 0) return null;
  const grant = (kind: 'accessibility' | 'screen') =>
    void window.runova.anywhere.grantPermission(kind);
  return (
    <div className="flex flex-col gap-2">
      {needs.length > 0 ? (
        <Notice
          tone="warning"
          action={
            <div className="flex flex-wrap gap-1.5">
              {needs.includes('accessibility') ? (
                <Button
                  size="sm"
                  variant="soft"
                  shape="pill"
                  onClick={() => grant('accessibility')}
                >
                  Allow control
                </Button>
              ) : null}
              {needs.includes('screen') ? (
                <Button size="sm" variant="soft" shape="pill" onClick={() => grant('screen')}>
                  Allow screen recording
                </Button>
              ) : null}
            </div>
          }
        >
          macOS needs your permission before others can{' '}
          {needs.includes('screen') ? 'see this screen' : ''}
          {needs.length === 2 ? ' or ' : ''}
          {needs.includes('accessibility') ? 'use the mouse and keyboard here' : ''}.
        </Notice>
      ) : null}
      {controlUnavailable ? <Notice tone="neutral">{controlUnavailable}</Notice> : null}
    </div>
  );
}

function SignedOut(): React.JSX.Element {
  const signIn = useMutation({ mutationFn: () => window.runova.account.signIn() });
  const ways = [
    {
      icon: Globe,
      title: 'By ID',
      text: 'Every computer gets a 9-digit Runova ID. Type it on another one to connect.',
    },
    {
      icon: Users,
      title: 'As a teammate',
      text: 'Ask to connect to a computer shown to your team. Someone there accepts.',
    },
    {
      icon: Key,
      title: 'With a password',
      text: 'Set a password for when no one is at the computer to accept.',
    },
  ];
  return (
    <section className={cn(REMOTE_CARD, 'px-6 py-8')}>
      <div className="mx-auto flex max-w-xl flex-col items-center gap-5 text-center">
        <RemoteIdDial remoteId={null} presence="offline" />
        <div className="space-y-2">
          <h2 className="text-lg font-semibold tracking-tight">
            Reach your computers from anywhere
          </h2>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            Control another computer over the internet, or let a teammate help on yours. Runova
            tries a direct connection first and uses its relay only when it has to. Everything is
            encrypted end to end.
          </p>
        </div>
        <ul className="grid w-full gap-2 text-left @2xl/remote:grid-cols-3">
          {ways.map((way) => (
            <li key={way.title} className="rounded-xl bg-foreground/[0.04] p-3">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold">
                <way.icon className="h-3.5 w-3.5 text-primary" />
                {way.title}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{way.text}</p>
            </li>
          ))}
        </ul>
        <div className="space-y-2">
          <Button
            shape="pill"
            size="lg"
            onClick={() => signIn.mutate()}
            disabled={signIn.isPending}
          >
            <SignIn />
            {signIn.isPending ? 'Waiting for the browser…' : 'Sign in to Runova'}
          </Button>
          <p className="text-xs text-muted-foreground">
            Both computers sign in. New to Runova? You can create an account on the same page.
          </p>
        </div>
      </div>
    </section>
  );
}

function presenceOf(state: AnywhereState): Presence {
  if (state.status === 'online') return 'online';
  return state.status === 'starting' ? 'starting' : 'offline';
}

function ThisComputer({ state }: { state: AnywhereState }): React.JSX.Element {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const s = state.settings;
  const shownToTeams = state.teams.some((t) => s.teamIds.includes(t.id));
  // The teams are not repeated here: the strip under this row shows and changes them.
  const ways: string[] = [];
  if (s.allowOwnDevices) ways.push('My computers');
  if (s.passwordSet) ways.push('Password set');
  return (
    <section className={REMOTE_CARD} aria-label="This computer">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4 px-5 py-5">
        <div className="space-y-2">
          <h2 className={SECTION_HEADING}>This computer</h2>
          <RemoteIdDial
            remoteId={state.device?.remoteId ?? null}
            presence={presenceOf(state)}
            copy
          />
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground/85">
              {state.device?.name ?? 'Registering…'}
            </span>
            {state.error ? <span className="text-warning"> · {state.error}</span> : null}
          </p>
        </div>
        <div className="ml-auto flex min-w-[min(100%,16rem)] flex-1 flex-col items-start gap-2.5 @3xl/remote:items-end">
          <div className="flex flex-wrap gap-1.5 @3xl/remote:justify-end">
            {!s.acceptConnections ? (
              <Chip tone="warning" dot>
                Not taking connections
              </Chip>
            ) : ways.length === 0 && !shownToTeams ? (
              <Chip tone="neutral" dot>
                Nobody can connect yet
              </Chip>
            ) : (
              ways.map((way) => (
                <Chip key={way} tone="success">
                  {way}
                </Chip>
              ))
            )}
            {s.alwaysRelay ? (
              <Chip tone="neutral">
                <Route />
                Relay only
              </Chip>
            ) : null}
          </div>
          <Button variant="soft" shape="pill" onClick={() => setSettingsOpen(true)}>
            <SettingsIcon />
            Access settings
          </Button>
        </div>
      </div>
      <TeamVisibility state={state} />
      <AccessSettingsDialog state={state} open={settingsOpen} onOpenChange={setSettingsOpen} />
    </section>
  );
}

/**
 * Which teams see this computer, changed in one click (E61). Teammates only find a computer its
 * owner showed to a team they share, so this is where a person who can not see a teammate's
 * computer, or whose teammate can not see theirs, finds out why. Showing only lets members ask:
 * someone here still accepts each request.
 */
function TeamVisibility({ state }: { state: AnywhereState }): React.JSX.Element {
  const navigate = useNavigate();
  const s = state.settings;
  const shown = state.teams.filter((t) => s.teamIds.includes(t.id));
  const off = !s.acceptConnections;
  const update = (teamIds: number[]) =>
    void window.runova.anywhere
      .updateSettings({ teamIds })
      .catch((error: unknown) => toast.error(String(error)));

  let title: string;
  let text: string;
  if (state.teams.length === 0) {
    title = 'Work with your team';
    text =
      'Make a team or accept an invitation, then show this computer to it. Teammates can then ask to connect or send you files.';
  } else if (off) {
    title = 'No team can see this computer';
    text =
      'Connections to this computer are off in Access settings, so it is hidden from every team.';
  } else if (shown.length === 0) {
    title = 'Your teammates can not see this computer yet';
    text =
      'Pick a team. Its members see this computer and can ask to connect or send you files. You accept each time.';
  } else {
    title = 'Teammates can find this computer';
    text = `${joinNames(shown.map((t) => t.name))} ${shown.length === 1 ? 'sees' : 'see'} this computer and can ask to connect or send you files. You accept each time.`;
  }
  const calling = state.teams.length > 0 && shown.length === 0 && !off;

  return (
    <div
      role="group"
      aria-label="Teams that see this computer"
      className={cn(
        'flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-3.5 transition-colors',
        FOOTER_HAIRLINE,
        calling && 'bg-primary/[0.045]',
      )}
    >
      <div className="flex min-w-[min(100%,18rem)] flex-1 items-start gap-3">
        <span
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
            shown.length > 0 && !off
              ? 'bg-primary/12 text-primary'
              : calling
                ? 'bg-primary/12 text-primary motion-safe:animate-[pulse_2.4s_ease-in-out_3]'
                : 'bg-foreground/[0.06] text-muted-foreground',
          )}
        >
          <Users className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 space-y-0.5">
          <div className="text-[13px] font-medium">{title}</div>
          <p className="text-xs leading-relaxed text-muted-foreground">{text}</p>
        </div>
      </div>
      {state.teams.length === 0 ? (
        <Button
          size="sm"
          variant="soft"
          shape="pill"
          onClick={() => navigate('/account?tab=teams')}
        >
          <UserPlus />
          Open Teams
        </Button>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {state.teams.map((team) => {
            const on = s.teamIds.includes(team.id);
            return (
              <TeamToggle
                key={team.id}
                name={team.name}
                on={on && !off}
                disabled={off}
                onToggle={() =>
                  update(on ? s.teamIds.filter((t) => t !== team.id) : [...s.teamIds, team.id])
                }
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

/** One team as an on/off pill: a check while this computer is shown to it, a plus while not. */
function TeamToggle({
  name,
  on,
  disabled,
  onToggle,
}: {
  name: string;
  on: boolean;
  disabled: boolean;
  onToggle: () => void;
}): React.JSX.Element {
  return (
    <SimpleTooltip
      label={
        disabled ? null : on ? `Hide this computer from ${name}` : `Show this computer to ${name}`
      }
    >
      <button
        type="button"
        aria-pressed={on}
        disabled={disabled}
        onClick={onToggle}
        className={cn(
          'flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium ring-1 ring-inset transition-[background-color,color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-3 [&_svg]:shrink-0',
          on
            ? 'bg-primary/12 text-primary ring-primary/35 shadow-[0_0_18px_-10px_hsl(var(--primary)/0.9)]'
            : 'bg-foreground/[0.05] text-muted-foreground ring-foreground/[0.08] hover:bg-primary/[0.08] hover:text-foreground hover:ring-primary/25',
        )}
      >
        {on ? <Check /> : <Plus />}
        {name}
      </button>
    </SimpleTooltip>
  );
}

function HostedSessions({ state }: { state: AnywhereState }): React.JSX.Element {
  return (
    <section
      className={cn(REMOTE_CARD, 'ring-1 ring-primary/25')}
      aria-label="Connected to this computer"
    >
      <ul className="settings-rows">
        {state.hosted.map((session) => (
          <li key={session.sessionId} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <span className="relative flex h-2 w-2" aria-hidden>
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/50 motion-reduce:animate-none" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium">
                {session.intent === 'files'
                  ? `${session.controllerName} is browsing files here`
                  : `${session.controllerName} is connected to this computer`}
              </div>
              <div className="text-xs text-muted-foreground">
                {[
                  session.deviceName,
                  session.transport === 'relay' ? 'through the relay' : 'direct',
                  session.permissions.control ? 'can control' : 'view only',
                  `safety code ${session.safetyCode.slice(0, 3)} ${session.safetyCode.slice(3)}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
            <Button
              size="sm"
              variant="danger"
              shape="pill"
              aria-label={`End session with ${session.controllerName}`}
              onClick={() => void window.runova.anywhere.endHosted(session.sessionId)}
            >
              <Power />
              End
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ConnectCard({ state }: { state: AnywhereState }): React.JSX.Element {
  const [typed, setTyped] = useState('');
  const remoteId = parseRemoteId(typed);
  const mine = state.directory.mine.filter((e) => e.remoteId !== state.device?.remoteId);
  const people = teammatesOf(state.directory.people, state.directory.teammates);
  const nothing = mine.length === 0 && people.length === 0 && state.recent.length === 0;

  return (
    <section className={REMOTE_CARD} aria-label="Connect to a computer">
      <RemoteCardHeader
        icon={Link}
        title="Connect to a computer"
        description="By its Runova ID, or pick one of yours or a teammate's below."
      />
      <form
        className="flex flex-wrap items-center gap-2 px-5 pb-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (remoteId) connect(remoteId, 'control');
        }}
      >
        <label className="sr-only" htmlFor="anywhere-remote-id">
          Runova ID
        </label>
        <input
          id="anywhere-remote-id"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          placeholder="123 456 789"
          value={typed}
          onChange={(event) => setTyped(formatTypedRemoteId(event.target.value))}
          className="field-surface h-11 min-w-[12rem] flex-1 rounded-xl px-4 font-mono text-lg tabular-nums tracking-[0.14em] placeholder:text-muted-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <Button type="submit" shape="pill" size="lg" disabled={!remoteId}>
          <Monitor />
          Connect
        </Button>
        <SimpleTooltip label="Files only, no screen">
          <Button
            type="button"
            variant="soft"
            shape="pill"
            size="lg"
            disabled={!remoteId}
            onClick={() => remoteId && connect(remoteId, 'files')}
          >
            <Folder />
            Files
          </Button>
        </SimpleTooltip>
      </form>

      {nothing ? (
        <p className="px-5 pb-5 text-xs text-muted-foreground">
          Type the ID shown in Runova on the other computer. Computers you sign in to, and the ones
          your teammates show to your team, appear here on their own.
        </p>
      ) : (
        <div className="space-y-4 px-2 pb-3">
          {mine.length > 0 ? <DeviceList title="My computers" entries={mine} /> : null}
          {people.length > 0 ? <TeammateList people={people} /> : null}
          {state.recent.length > 0 ? <RecentList state={state} /> : null}
        </div>
      )}
    </section>
  );
}

/** True while the drag carries files, so dragging text over a row does nothing. */
function carriesFiles(event: React.DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

function DeviceList({
  title,
  entries,
}: {
  title: string;
  entries: AnywhereDirectoryEntry[];
}): React.JSX.Element {
  return (
    <div>
      <h3 className={cn(SECTION_HEADING, 'px-3 pb-1')}>{title}</h3>
      <ul aria-label={title}>
        {entries.map((entry) => (
          <DeviceRow key={entry.id} entry={entry} />
        ))}
      </ul>
    </div>
  );
}

/** A teammate with the computers they show to a team both are in, which may be none yet. */
interface TeammateGroup {
  userId: number;
  displayName: string;
  teams: string[];
  devices: AnywhereDirectoryEntry[];
  live: boolean;
}

/**
 * Everyone this account shares a team with, each with their computers. A website too old to name
 * people still lists teammates' computers, so their owners are named from those.
 */
export function teammatesOf(
  people: AnywhereTeammate[],
  devices: AnywhereDirectoryEntry[],
): TeammateGroup[] {
  const groups = new Map<number, TeammateGroup>();
  const group = (userId: number, displayName: string): TeammateGroup => {
    const found = groups.get(userId);
    if (found) return found;
    const created = { userId, displayName, teams: [], devices: [], live: false };
    groups.set(userId, created);
    return created;
  };
  for (const person of people) {
    group(person.userId, person.displayName).teams = person.teams.map((t) => t.name);
  }
  for (const device of devices) {
    const g = group(device.owner.userId, device.owner.displayName);
    g.devices.push(device);
    for (const team of device.teams) if (!g.teams.includes(team.name)) g.teams.push(team.name);
  }
  const rank = (g: TeammateGroup) => (g.live ? 0 : g.devices.length > 0 ? 1 : 2);
  return [...groups.values()]
    .map((g) => ({
      ...g,
      teams: [...g.teams].sort((a, b) => a.localeCompare(b)),
      devices: [...g.devices].sort(
        (a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name),
      ),
      live: g.devices.some((d) => d.online),
    }))
    .sort((a, b) => rank(a) - rank(b) || a.displayName.localeCompare(b.displayName));
}

/**
 * Teammates, one group each: their name and shared teams over their computers, those with one
 * online first. A teammate with no computer shown yet is named too, with what they need to do,
 * so nobody is left wondering where a colleague went.
 */
function TeammateList({ people }: { people: TeammateGroup[] }): React.JSX.Element {
  const online = people.filter((p) => p.live).length;
  return (
    <div>
      <h3 className={cn(SECTION_HEADING, 'flex items-center gap-1.5 px-3 pb-1')}>
        <Users className="h-3 w-3" />
        Teammates
        {online > 0 ? (
          <span className="font-medium normal-case tracking-normal text-success/80">
            · {online} online
          </span>
        ) : null}
      </h3>
      <ul aria-label="Teammates" className="space-y-1">
        {people.map((person) => (
          <li key={person.userId} className="rounded-xl py-1">
            <div className="px-3 pb-0.5 pt-1">
              <PersonHeading name={person.displayName} teams={person.teams} live={person.live} />
            </div>
            <div className="ml-[1.6rem] pl-1 shadow-[inset_1px_0_0_hsl(var(--foreground)/0.08)]">
              {person.devices.length > 0 ? (
                <ul aria-label={`${person.displayName}'s computers`}>
                  {person.devices.map((entry) => (
                    <DeviceRow key={entry.id} entry={entry} />
                  ))}
                </ul>
              ) : (
                <NotSharedYet name={person.displayName} teams={person.teams} compact />
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One computer: drop files on it, send files, open its files, or connect. */
function DeviceRow({ entry }: { entry: AnywhereDirectoryEntry }): React.JSX.Element {
  const navigate = useNavigate();
  const [dropping, setDropping] = useState(false);

  /** Opens the Send files tab with this device picked (E112). */
  const sendTo = () => {
    useFileSendStore.getState().pick(entry.remoteId);
    navigate(`/remote?tab=send&to=${entry.remoteId}`);
  };

  return (
    <li
      className={cn(
        'group relative flex items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-foreground/[0.04]',
        dropping && 'bg-primary/10 outline-1 -outline-offset-1 outline-dashed outline-primary/60',
      )}
      onDragOver={(event) => {
        if (!carriesFiles(event) || !entry.online) return;
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDropping(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDropping(false);
        if (!carriesFiles(event) || !entry.online) return;
        const paths = Array.from(event.dataTransfer?.files ?? [])
          .map((file) => window.runova.shell.pathForFile(file))
          .filter(Boolean);
        if (paths.length === 0) return;
        void window.runova.fileSend.stagePaths(paths).catch(() => undefined);
        sendTo();
      }}
    >
      <span
        className={cn(
          'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
          entry.online
            ? 'bg-primary/12 text-primary'
            : 'bg-foreground/[0.06] text-muted-foreground',
        )}
      >
        <Monitor className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium">{entry.name}</div>
        <div className="truncate text-xs text-muted-foreground">
          {dropping ? (
            `Drop to send to ${entry.name}`
          ) : (
            <span className="font-mono tabular-nums tracking-wide">
              {formatRemoteId(entry.remoteId)}
            </span>
          )}
        </div>
      </div>
      {entry.online ? (
        <Chip tone="success" dot>
          Online
        </Chip>
      ) : (
        <Chip tone="neutral">Offline</Chip>
      )}
      <div className="flex items-center gap-1">
        <SimpleTooltip label="Send files">
          <Button
            size="icon-sm"
            variant="ghost"
            shape="pill"
            aria-label={`Send files to ${entry.name}`}
            disabled={!entry.online}
            onClick={sendTo}
          >
            <Send />
          </Button>
        </SimpleTooltip>
        <SimpleTooltip label="Files only">
          <Button
            size="icon-sm"
            variant="ghost"
            shape="pill"
            aria-label={`Open files on ${entry.name}`}
            disabled={!entry.online}
            onClick={() => connect(entry.remoteId, 'files')}
          >
            <Folder />
          </Button>
        </SimpleTooltip>
        <Button
          size="sm"
          variant="tint"
          shape="pill"
          aria-label={`Connect to ${entry.name}`}
          disabled={!entry.online}
          onClick={() => connect(entry.remoteId, 'control')}
        >
          Connect
        </Button>
      </div>
    </li>
  );
}

function RecentList({ state }: { state: AnywhereState }): React.JSX.Element {
  return (
    <div>
      <h3 className={cn(SECTION_HEADING, 'flex items-center gap-1.5 px-3 pb-1')}>
        <History className="h-3 w-3" />
        Recent
      </h3>
      <ul aria-label="Recent">
        {state.recent.map((entry) => {
          const id = formatRemoteId(entry.remoteId);
          return (
            <li
              key={entry.remoteId}
              className="group flex items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-foreground/[0.04]"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-foreground/[0.06] text-muted-foreground">
                <ShieldSolid className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 truncate text-[13px] font-medium">
                  <span className={entry.name ? '' : 'font-mono tabular-nums tracking-wider'}>
                    {entry.name || id}
                  </span>
                  {entry.savedPassword ? (
                    <span role="img" aria-label="Password saved" className="text-primary">
                      <Key className="h-3 w-3" />
                    </span>
                  ) : null}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {entry.name ? `${id} · ` : ''}
                  {relativeTime(entry.at)}
                </div>
              </div>
              <SimpleTooltip label="Forget">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  shape="pill"
                  aria-label={`Forget ${id}`}
                  className="opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
                  onClick={() => void window.runova.anywhere.forgetRecent(entry.remoteId)}
                >
                  <Trash2 />
                </Button>
              </SimpleTooltip>
              <Button
                size="sm"
                variant="tint"
                shape="pill"
                aria-label={`Connect to ${entry.name || id}`}
                onClick={() => connect(entry.remoteId, 'control')}
              >
                Connect
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

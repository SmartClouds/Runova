import {
  Account,
  type AccountDto,
  AdminScreens,
  AuthCard,
  MailClient,
  type MailHost,
  MailProblem,
  MailProvider,
  NewPassword,
  newQueryClient,
  PasswordQuestion,
  wordsOf,
} from '@runova/mail-ui';
import { coreErrorMessage } from '@shared/coreErrors';
import type { DeployServer } from '@shared/deployTypes';
import type { MailServerView, MailUpdateStep } from '@shared/mail/bridge';
import { QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useStepUp } from '@/components/deploy/security/useStepUp';
import {
  Check,
  ChevronsUpDown,
  ExternalLink,
  LogOut,
  Mail,
  Plus,
  UserRound,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { confirmDialog } from '@/stores/confirmStore';
import { ConnectMail } from './ConnectMail';
import { bridgeTransport } from './transport';

/**
 * What the panel read is kept apart from the rest of the app, with its own rules for asking again,
 * and stays while somebody looks at another page.
 */
export const panelQueries = newQueryClient();

export function MailPanel(props: PanelProps): React.JSX.Element {
  return (
    <QueryClientProvider client={panelQueries}>
      {/* Another server is another panel. */}
      <Panel key={props.server.id} {...props} />
    </QueryClientProvider>
  );
}

interface PanelProps {
  server: MailServerView;
  servers: MailServerView[];
  /** The saved server it runs on, when there is one. An update needs it. */
  runsOn: DeployServer | null;
  onChanged: () => void;
}

function Panel({ server, servers, runsOn, onChanged }: PanelProps) {
  const cache = useQueryClient();
  const navigate = useNavigate();
  const { id, signedIn } = server;
  const base = `/mail/${id}`;
  const [client] = useState(() => new MailClient(id, bridgeTransport(id)));
  const meKey = useMemo(() => [id, 'who'], [id]);
  const me = useQuery({
    queryKey: meKey,
    queryFn: () => client.get<AccountDto>('/me'),
    enabled: signedIn,
    staleTime: 60_000,
  });
  const become = (next: AccountDto) => cache.setQueryData(meKey, next);

  useEffect(() => {
    client.onSignedOut = onChanged;
    client.onPasswordOwed = () =>
      cache.setQueryData<AccountDto>(meKey, (now) => now && { ...now, mustChangePassword: true });
  }, [client, cache, meKey, onChanged]);

  const update = useUpdate(server, runsOn, () => {
    void cache.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === id });
    onChanged();
  });
  const host = useMemo<MailHost>(
    () => ({
      client,
      base,
      hostname: null,
      openExternal: (url) => void window.runova.shell.openExternal(url),
      ...(server.serverId && { update: { step: update.step, start: update.start } }),
    }),
    [client, base, server.serverId, update.step, update.start],
  );

  async function forget() {
    const isSure = await confirmDialog({
      title: `Disconnect ${server.name}?`,
      description:
        'This computer is signed out and forgets the mail server. The server and all mail stay as they are, and you can connect again.',
      confirmLabel: 'Disconnect',
    });
    if (!isSure) return;
    await window.runova.mail.remove(id);
    cache.removeQueries({ predicate: ({ queryKey }) => queryKey[0] === id });
    onChanged();
    navigate('/mail', { replace: true });
  }

  const menu = (
    <ServerMenu
      server={server}
      servers={servers}
      onAccount={me.data ? () => navigate(`${base}/account`) : undefined}
      onForget={() => void forget()}
    />
  );

  if (!signedIn || (me.error instanceof MailProblem && me.error.status === 401)) {
    return (
      <Alone menu={menu}>
        <ConnectMail
          server={server}
          onConnected={() => {
            cache.removeQueries({ queryKey: meKey });
            onChanged();
          }}
        />
      </Alone>
    );
  }
  if (me.error && !me.data) {
    return (
      <Alone menu={menu}>
        <AuthCard
          glow={false}
          title={`${server.name} does not answer`}
          description={wordsOf(me.error)}
        >
          <Button className="w-full" onClick={() => void me.refetch()} disabled={me.isFetching}>
            {me.isFetching ? 'Trying' : 'Try again'}
          </Button>
        </AuthCard>
      </Alone>
    );
  }
  if (!me.data) {
    return (
      <div role="status" aria-label="Loading" className="flex h-full gap-2 p-2">
        <div className="glass w-56 animate-pulse rounded-2xl motion-reduce:animate-none" />
        <div className="glass flex-1 animate-pulse rounded-2xl motion-reduce:animate-none" />
      </div>
    );
  }
  if (me.data.mustChangePassword) {
    return (
      <Alone menu={menu}>
        <NewPassword client={client} onChanged={become} onSignOut={() => void forget()} />
      </Alone>
    );
  }
  if (me.data.role === 'user') {
    const { url } = server;
    return (
      <Alone menu={menu}>
        <AuthCard
          glow={false}
          title="Your mailbox is in the browser"
          description="This account reads mail, and runs nothing on the mail server. Read yours in a browser or with the app on your phone."
        >
          {url ? (
            <Button className="w-full" onClick={() => void window.runova.shell.openExternal(url)}>
              Open my mail <ExternalLink />
            </Button>
          ) : null}
        </AuthCard>
      </Alone>
    );
  }
  return (
    <MailProvider host={host} me={me.data}>
      <Routes>
        <Route
          path="account"
          element={
            <Alone menu={menu}>
              <Account onChanged={become} />
            </Alone>
          }
        />
        <Route path="*" element={<AdminScreens footer={menu} />} />
      </Routes>
      <PasswordQuestion client={client} />
      {update.dialog}
    </MailProvider>
  );
}

/** One thing in the middle, with the menu still there to get away from it. */
function Alone({ menu, children }: { menu: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <div className="w-60 shrink-0 p-2">{menu}</div>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

const NO_SERVER: DeployServer = {
  id: '',
  nickname: '',
  host: '',
  port: 22,
  username: '',
  core: null,
  enrolled: false,
};

function useUpdate(server: MailServerView, runsOn: DeployServer | null, done: () => void) {
  const [step, setStep] = useState<MailUpdateStep | null>(null);
  const stepUp = useStepUp(runsOn ?? NO_SERVER);
  const { id } = server;
  useEffect(
    () =>
      window.runova.mail.onUpdate((event) => {
        if (event.server === id) setStep(event.step);
      }),
    [id],
  );
  async function start() {
    setStep('backup');
    try {
      const result = await stepUp.run(() => window.runova.mail.update(id));
      if (result?.ok) toast.success(`Version ${result.version} runs on ${server.name} now.`);
      else if (result) toast.error(result.message, { duration: 20_000 });
    } catch (error) {
      toast.error(coreErrorMessage(error));
    }
    setStep(null);
    done();
  }
  return { step, start: () => void start(), dialog: stepUp.dialog };
}

/** Which mail server this is, the way to the others, and what is done with the connection. */
function ServerMenu({
  server,
  servers,
  onAccount,
  onForget,
}: {
  server: MailServerView;
  servers: MailServerView[];
  onAccount?: () => void;
  onForget: () => void;
}) {
  const navigate = useNavigate();
  const { url } = server;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Mail server ${server.name}`}
          className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg p-2 text-left outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
            <Mail className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">{server.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{server.email}</span>
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {servers.length > 1 ? (
          <>
            {servers.map(({ id, name }) => (
              <DropdownMenuItem key={id} onSelect={() => navigate(`/mail/${id}`)}>
                <Mail />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                {id === server.id ? <Check aria-label="Shown now" /> : null}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
          </>
        ) : null}
        {url ? (
          <DropdownMenuItem onSelect={() => void window.runova.shell.openExternal(url)}>
            <ExternalLink /> Open it in the browser
          </DropdownMenuItem>
        ) : null}
        {onAccount ? (
          <DropdownMenuItem onSelect={onAccount}>
            <UserRound /> Your account on it
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={() => navigate('/mail/new')}>
          <Plus /> Add a mail server
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onForget}>
          <LogOut /> Disconnect
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

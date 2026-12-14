import {
  Account,
  type AccountDto,
  AdminScreens,
  AuthCard,
  FirstOwner,
  type HealthDto,
  Logo,
  MailClient,
  type MailHost,
  MailProblem,
  MailProvider,
  NewPassword,
  PasswordQuestion,
  SignIn,
  wordsOf,
} from '@runova/mail-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { Toaster } from 'sonner';
import { ConfirmDialogHost } from '@/components/ConfirmDialog';
import { LogOut, Moon, Sun, SunMoon, UserRound } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { setTheme, type Theme, useTheme } from './theme';
import { browserTransport } from './transport';

/** The server's state, and who is signed in here: `me` is null when nobody is. */
interface Start {
  setupRequired: boolean;
  me: AccountDto | null;
}

/** Nobody can be signed in at a server without an owner, so that is asked first. */
async function look(client: MailClient): Promise<Start> {
  const { setupRequired } = await client.get<HealthDto>('/health');
  if (setupRequired) return { setupRequired, me: null };
  try {
    return { setupRequired, me: await client.get<AccountDto>('/me') };
  } catch (error) {
    if (error instanceof MailProblem && error.status === 401) return { setupRequired, me: null };
    throw error;
  }
}

const START = ['start'];

export function App({ client: given }: { client?: MailClient }) {
  // Where somebody begins who set this server up a moment ago.
  const [isNew, setIsNew] = useState(false);
  const [client] = useState(() => given ?? new MailClient(location.origin, browserTransport));
  const queries = useQueryClient();
  const navigate = useNavigate();
  const start = useQuery({
    queryKey: START,
    queryFn: () => look(client),
    staleTime: Number.POSITIVE_INFINITY,
  });

  const become = useCallback(
    (me: AccountDto | null) => queries.setQueryData<Start>(START, { setupRequired: false, me }),
    [queries],
  );
  const leave = useCallback(() => {
    become(null);
    // What the one before could see is not for the next.
    queries.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== START[0] });
  }, [become, queries]);

  const me = start.data?.me ?? null;
  useEffect(() => {
    client.onSignedOut = leave;
    client.onPasswordOwed = () => me && become({ ...me, mustChangePassword: true });
  }, [client, leave, become, me]);

  const signOut = useCallback(async () => {
    // Out is out, also when the server does not answer any more.
    await client.post('/auth/sign-out').catch(() => undefined);
    leave();
  }, [client, leave]);

  return (
    <>
      {screens()}
      <PasswordQuestion client={client} />
      <ConfirmDialogHost />
      <Messages />
    </>
  );

  function screens() {
    if (start.error && !start.data) {
      return (
        <AuthCard title="The mail server does not answer" description={wordsOf(start.error)}>
          <Button className="w-full" onClick={() => void start.refetch()}>
            Try again
          </Button>
        </AuthCard>
      );
    }
    if (!start.data) {
      return (
        <div role="status" aria-label="Loading" className="flex h-full items-center justify-center">
          <Logo className="size-12 animate-pulse rounded-2xl motion-reduce:animate-none" />
        </div>
      );
    }
    if (start.data.setupRequired) {
      return (
        <FirstOwner
          client={client}
          onRestored={() => void start.refetch()}
          onSignedIn={(owner) => {
            setIsNew(true);
            navigate('/', { replace: true });
            become(owner);
          }}
        />
      );
    }
    if (!me) return <SignIn client={client} onSignedIn={become} />;
    if (me.mustChangePassword) {
      return <NewPassword client={client} onChanged={become} onSignOut={signOut} />;
    }
    return (
      <SignedIn client={client} me={me} isNew={isNew} onChanged={become} onSignOut={signOut} />
    );
  }
}

function Messages() {
  const theme = useTheme();
  return <Toaster theme={theme} position="bottom-right" richColors closeButton />;
}

const runsSomething = (me: AccountDto): boolean => me.role !== 'user';

/** The bar on top, and the part of the app below it. */
function SignedIn({
  client,
  me,
  isNew,
  onChanged,
  onSignOut,
}: {
  client: MailClient;
  me: AccountDto;
  isNew: boolean;
  onChanged: (me: AccountDto) => void;
  onSignOut: () => void;
}) {
  const host = useMemo<MailHost>(
    () => ({
      client,
      base: '/admin',
      hostname: location.hostname,
      openExternal: (url) => window.open(url, '_blank', 'noopener,noreferrer'),
    }),
    [client],
  );
  const home = runsSomething(me) ? '/admin' : '/account';
  return (
    <MailProvider host={host} me={me}>
      <div className="flex h-full flex-col">
        <header className="flex h-13 shrink-0 items-center gap-3 px-4">
          <NavLink
            to={home}
            className="flex items-center gap-2.5 rounded-lg text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Logo className="size-7 rounded-lg" />
            Runova Mail
          </NavLink>
          <nav aria-label="Runova Mail" className="ml-2 flex items-center gap-1">
            {runsSomething(me) ? <Tab to="/admin">Admin</Tab> : null}
          </nav>
          <div className="ml-auto">
            <Menu me={me} onSignOut={onSignOut} />
          </div>
        </header>
        <div className="min-h-0 flex-1">
          <Routes>
            {runsSomething(me) ? <Route path="/admin/*" element={<AdminScreens />} /> : null}
            <Route
              path="/account"
              element={
                <div className="h-full overflow-y-auto">
                  <Account onChanged={onChanged} />
                </div>
              }
            />
            <Route path="*" element={<Navigate to={isNew ? '/admin/setup' : home} replace />} />
          </Routes>
        </div>
      </div>
    </MailProvider>
  );
}

function Tab({ to, children }: { to: string; children: string }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        cn(
          'flex h-8 items-center rounded-full px-3 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
          isActive
            ? 'bg-primary/12 text-primary'
            : 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground',
        )
      }
    >
      {children}
    </NavLink>
  );
}

/** Whose account this is, how the app looks, and the way out. */
function Menu({ me, onSignOut }: { me: AccountDto; onSignOut: () => void }) {
  const navigate = useNavigate();
  const theme = useTheme();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Account of ${me.displayName}`}
          className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary outline-none transition-colors hover:bg-primary/25 focus-visible:ring-2 focus-visible:ring-ring"
        >
          {(me.displayName[0] ?? '?').toUpperCase()}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>
          <span className="block truncate">{me.displayName}</span>
          <span className="block truncate text-xs font-normal text-muted-foreground">
            {me.email}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate('/account')}>
          <UserRound /> Account
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={theme} onValueChange={(next) => setTheme(next as Theme)}>
          <DropdownMenuRadioItem value="system">
            <SunMoon /> Like the system
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="light">
            <Sun /> Light
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            <Moon /> Dark
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onSignOut}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

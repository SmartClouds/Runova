import { KeyRound, MailCheck, Pencil, Plus, ServerCog, Smartphone, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { CopyField } from '@/components/admin/CopyField';
import { Field } from '@/components/admin/Field';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { SimpleTooltip, TooltipProvider } from '@/components/ui/tooltip';
import { apiRequest, type MailServer, type Problem } from '@/lib/account/api';
import { AppInput } from './fields';
import {
  Card,
  CardHeader,
  EmptyState,
  LoadFailure,
  Notice,
  PageHeader,
  PageHint,
  Pill,
  Rows,
  relativeTime,
  Shimmer,
  useLoad,
} from './ui';

const PATH = '/mail-servers';

interface ServerKey {
  server: MailServer;
  key: string;
}

/**
 * The Runova Mail servers of an account (E159). They ask this website to wake the phones that
 * listen to them, and that is all it knows of them. A key connects a server, and is shown once.
 */
export function MailServers() {
  const { value, problem, reload, setValue } = useLoad<{ items: MailServer[]; limit: number }>(
    PATH,
  );
  const [adding, setAdding] = useState(false);
  const [shown, setShown] = useState<ServerKey | null>(null);
  const [failure, setFailure] = useState<Problem | null>(null);
  // The name stays in the question while it fades away, so being open is kept apart from it.
  const [removing, setRemoving] = useState<MailServer | null>(null);
  const [asking, setAsking] = useState(false);

  const replace = (change: (items: MailServer[]) => MailServer[]) =>
    setValue((now) => now && { ...now, items: change(now.items) });

  const show = (made: ServerKey) => {
    setAdding(false);
    setFailure(null);
    setShown(made);
    void reload();
  };

  const newKey = async (server: MailServer) => {
    const response = await apiRequest<ServerKey>(`${PATH}/${server.id}/keys`, { method: 'POST' });
    if (response.ok) show(response.value);
    else setFailure(response.problem);
  };

  const remove = async (server: MailServer) => {
    const response = await apiRequest<void>(`${PATH}/${server.id}`, { method: 'DELETE' });
    if (!response.ok) {
      setFailure(response.problem);
      return;
    }
    setFailure(null);
    if (shown?.server.id === server.id) setShown(null);
    replace((items) => items.filter((one) => one.id !== server.id));
  };

  const full = value !== null && value.items.length >= value.limit;
  const connect = !full && !adding && (
    <Button size="sm" onClick={() => setAdding(true)}>
      <Plus />
      Connect a server
    </Button>
  );

  return (
    <TooltipProvider>
      <PageHeader
        title="Mail servers"
        description="Connect your own Runova Mail servers, so the mail app on your phone hears about new mail at once."
      />
      <div className="space-y-4">
        {failure && (
          <Notice tone="danger" title="That did not work">
            {failure.detail || failure.title}
          </Notice>
        )}
        {shown && <KeyCard shown={shown} onDone={() => setShown(null)} />}
        {adding && <AddCard onAdded={show} onCancel={() => setAdding(false)} />}
        <Card>
          {problem ? (
            <LoadFailure problem={problem} retry={reload} />
          ) : !value ? (
            <Shimmer lines={3} />
          ) : value.items.length === 0 ? (
            <EmptyState icon={<ServerCog />} title="No mail server yet" action={connect}>
              Install Runova Mail on a server of yours and connect it here. Mail works without this
              too, only without notifications on the phone.
            </EmptyState>
          ) : (
            <>
              <CardHeader
                icon={<ServerCog />}
                title="Your servers"
                description={
                  full
                    ? `This account has ${value.limit} servers, which is the most it can have. Remove one to connect another.`
                    : 'Anyone with a mailbox on them can get notifications, each with their own Runova account.'
                }
                actions={connect}
              />
              <Rows>
                {value.items.map((server) => (
                  <ServerRow
                    key={server.id}
                    server={server}
                    onRenamed={(next) =>
                      replace((items) => items.map((one) => (one.id === next.id ? next : one)))
                    }
                    onNewKey={() => newKey(server)}
                    onRemove={() => {
                      setRemoving(server);
                      setAsking(true);
                    }}
                  />
                ))}
              </Rows>
            </>
          )}
        </Card>
      </div>
      <PageHint icon={<MailCheck />}>
        Runova never sees your mail. A connected server only says that something arrived, with no
        address, sender or subject, and the app then reads it from your server.
      </PageHint>

      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent className="max-w-md border-foreground/10 bg-card">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The phones that listen to it get no more notifications. Its mail stays where it is,
              and a new key connects it again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              onClick={() => removing && void remove(removing)}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TooltipProvider>
  );
}

/** The name of a new server, and then its key. */
function AddCard({
  onAdded,
  onCancel,
}: {
  onAdded: (made: ServerKey) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const add = async (event: { preventDefault(): void }) => {
    event.preventDefault();
    setBusy(true);
    const response = await apiRequest<ServerKey>(PATH, {
      method: 'POST',
      body: { name: name.trim() },
    });
    setBusy(false);
    if (response.ok) onAdded(response.value);
    else setProblem(response.problem);
  };

  const errors = problem?.errors?.name;
  return (
    <Card>
      <CardHeader
        icon={<Plus />}
        title="Connect a server"
        description="It gets a key that works once, within a day."
      />
      <form onSubmit={add} className="grid gap-4 border-foreground/[0.07] border-t p-4 sm:p-5">
        {problem && !errors && (
          <Notice tone="danger">{problem.detail || problem.title}</Notice>
        )}
        <Field
          id={id}
          label="Name"
          errors={errors}
          hint="Only you see it. The server's address is a good one."
        >
          {(control) => (
            <AppInput
              {...control}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={100}
              autoComplete="off"
              required
              autoFocus
            />
          )}
        </Field>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            <KeyRound />
            {busy ? 'Making it…' : 'Make a key'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** The key inside the two lines it is for. */
function KeyCard({ shown, onDone }: { shown: ServerKey; onDone: () => void }) {
  const ids = useId();
  return (
    <Card>
      <CardHeader
        icon={<KeyRound />}
        title={`The key for ${shown.server.name}`}
        description="It is shown this once and works once, within a day. Run one of these on the server."
        actions={
          <Button size="sm" onClick={onDone}>
            Done
          </Button>
        }
      />
      <div className="grid gap-5 border-foreground/[0.07] border-t p-4 sm:p-5">
        <CopyField
          id={`${ids}-install`}
          label="To install it on a server"
          value={`curl -fsSL https://runovahq.com/mail/install.sh | sudo sh -s -- --key ${shown.key}`}
        />
        <CopyField
          id={`${ids}-connect`}
          label="For one that runs already"
          value={`sudo runova-mail connect ${shown.key}`}
        />
      </div>
    </Card>
  );
}

function Status({ server }: { server: MailServer }) {
  if (server.registered) return <Pill tone="success">Connected</Pill>;
  return server.keyExpiresAt && Date.parse(server.keyExpiresAt) > Date.now() ? (
    <Pill>Waiting for the server</Pill>
  ) : (
    <Pill tone="warning">The key ran out</Pill>
  );
}

function ServerRow({
  server,
  onRenamed,
  onNewKey,
  onRemove,
}: {
  server: MailServer;
  onRenamed: (server: MailServer) => void;
  onNewKey: () => void;
  onRemove: () => void;
}) {
  const [name, setName] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  const rename = async (event: { preventDefault(): void }) => {
    event.preventDefault();
    const response = await apiRequest<MailServer>(`${PATH}/${server.id}`, {
      method: 'PATCH',
      body: { name: name?.trim() },
    });
    if (!response.ok) {
      setProblem(response.problem);
      return;
    }
    setName(null);
    onRenamed(response.value);
  };

  return (
    <li
      aria-label={server.name}
      className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:px-5"
    >
      {name !== null ? (
        <form onSubmit={rename} className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <AppInput
            aria-label={`New name for ${server.name}`}
            aria-invalid={problem ? true : undefined}
            className="min-w-[min(100%,12rem)] flex-1"
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => event.key === 'Escape' && setName(null)}
            maxLength={100}
            required
            autoFocus
          />
          <Button type="submit" size="sm">
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setName(null)}>
            Cancel
          </Button>
          {problem && (
            <p role="alert" className="w-full text-destructive text-sm">
              {problem.detail || problem.title}
            </p>
          )}
        </form>
      ) : (
        <>
          <div className="min-w-[min(100%,14rem)] flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
              <span className="min-w-0 break-words">{server.name}</span>
              <Status server={server} />
            </p>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs">
              {server.registered ? (
                <>
                  <Smartphone className="size-3.5" aria-hidden />
                  <span>
                    {server.phones === 1 ? '1 phone' : `${server.phones} phones`} ·{' '}
                    {server.lastEventAt
                      ? `last new mail ${relativeTime(server.lastEventAt)}`
                      : 'no new mail yet'}
                  </span>
                </>
              ) : (
                <span>added {relativeTime(server.createdAt)}</span>
              )}
            </p>
          </div>
          <div className="-my-1 flex shrink-0 gap-1">
            <RowAction
              label={`Rename ${server.name}`}
              onClick={() => {
                setProblem(null);
                setName(server.name);
              }}
            >
              <Pencil />
            </RowAction>
            <RowAction label={`New key for ${server.name}`} onClick={onNewKey}>
              <KeyRound />
            </RowAction>
            <RowAction label={`Remove ${server.name}`} onClick={onRemove}>
              <Trash2 />
            </RowAction>
          </div>
        </>
      )}
    </li>
  );
}

function RowAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <SimpleTooltip label={label}>
      <Button size="icon" variant="ghost" aria-label={label} onClick={onClick}>
        {children}
      </Button>
    </SimpleTooltip>
  );
}

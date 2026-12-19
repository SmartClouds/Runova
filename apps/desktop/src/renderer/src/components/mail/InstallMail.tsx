import { AuthCard, Field, PASSWORD_HINT } from '@runova/mail-ui';
import { cloudflareErrorMessage } from '@shared/cloudflareErrors';
import { coreErrorMessage } from '@shared/coreErrors';
import type { DeployServer } from '@shared/deployTypes';
import { MAIL_INSTALL_STEPS, type MailInstallStep, type MailServerView } from '@shared/mail/bridge';
import { useQueries, useQuery } from '@tanstack/react-query';
import { type SubmitEvent, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStepUp } from '@/components/deploy/security/useStepUp';
import { CircleCheck, CircleX, Clock, Rocket, Spinner } from '@/components/icons';
import { Notice } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
import { useAccountStatus } from '@/hooks/useAccount';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { type MailInstallRun, useMailInstall } from './installStore';

/** Every domain in the Cloudflare accounts that are connected to this computer. */
function useDomains() {
  const status = useQuery({
    queryKey: queryKeys.cloudflareStatus,
    queryFn: () => window.runova.cloudflare.status(),
    meta: { silentLoading: true },
  });
  const isReady = Boolean(status.data?.configured && !status.data.locked);
  const zones = useQueries({
    queries: (status.data?.accounts ?? []).map((account) => ({
      queryKey: queryKeys.cloudflareAccountZones(account.id),
      queryFn: () => window.runova.cloudflare.listZones(account.id),
      enabled: isReady,
      meta: { silentLoading: true },
    })),
  });
  return {
    isConnected: status.data?.configured ?? false,
    isLoading: status.isPending || zones.some((zone) => zone.isLoading),
    error: zones.find((zone) => zone.error)?.error ?? null,
    names: zones.flatMap((zone) => (zone.data ?? []).map(({ name }) => name)).sort(),
  };
}

const LATER = 'later';

/** The whole install is this one form. Everything it does not ask for is done by itself. */
export function InstallMail({
  servers,
  onInstalled,
  onConnect,
}: {
  servers: DeployServer[];
  onInstalled: (server: MailServerView) => void;
  /** To one that runs already. */
  onConnect: () => void;
}): React.JSX.Element {
  const navigate = useNavigate();
  const { run, install, clear } = useMailInstall();
  const account = useAccountStatus().data;
  const profile = account?.state === 'signed-in' ? account.account : null;
  const domains = useDomains();
  const ready = useMemo(
    () => servers.filter((server) => server.core !== null && server.enrolled),
    [servers],
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const serverId = run?.serverId ?? chosen ?? ready[0]?.id ?? servers[0]?.id ?? '';
  const server = servers.find(({ id }) => id === serverId);
  const isReady = ready.some(({ id }) => id === serverId);
  const [picked, setPicked] = useState<string | null>(null);
  const domain = picked ?? (domains.names.length === 1 ? domains.names[0] : '');
  const [typed, setTyped] = useState<{ displayName?: string; email?: string; password?: string }>(
    {},
  );
  const form = {
    displayName: typed.displayName ?? profile?.displayName ?? '',
    email: typed.email ?? profile?.email ?? '',
    password: typed.password ?? '',
  };
  const stepUp = useStepUp(server ?? EMPTY_SERVER);
  // What is wrong with a field is said next to it, and the rest next to its step.
  const failure = run?.failure ?? null;
  const isFormShown = !run || failure?.field !== undefined;

  async function submit(event?: SubmitEvent) {
    event?.preventDefault();
    const result = await install(
      { serverId, domain: domain && domain !== LATER ? domain : null, ...form },
      stepUp.run,
      coreErrorMessage,
    );
    if (result?.ok) onInstalled(result.server);
  }

  if (servers.length === 0) {
    return (
      <AuthCard
        glow={false}
        title="Your own email server"
        description="Mailboxes at your own domains, on a server of yours. It needs a small Linux server with 1 GB of memory."
      >
        <div className="space-y-3">
          <Button size="lg" className="w-full" onClick={() => navigate('/deploy')}>
            Add a server
          </Button>
          <Button size="lg" variant="soft" className="w-full" onClick={onConnect}>
            Connect to one that runs already
          </Button>
        </div>
      </AuthCard>
    );
  }

  if (!isFormShown && run) {
    return (
      <AuthCard
        glow={false}
        title={
          failure ? 'It stopped on the way' : `Installing on ${server?.nickname ?? 'the server'}`
        }
        description={
          failure
            ? 'What is done stays done. Trying again goes on from here.'
            : 'It takes a few minutes the first time. You can leave this page.'
        }
      >
        <InstallSteps run={run} />
        {failure ? (
          <div className="mt-5 flex gap-2">
            <Button className="flex-1" onClick={() => void submit()} disabled={!form.password}>
              Try again
            </Button>
            <Button variant="soft" onClick={clear}>
              Back
            </Button>
          </div>
        ) : null}
        {stepUp.dialog}
      </AuthCard>
    );
  }

  const isComplete = Boolean(isReady && form.email && form.password && form.displayName);
  return (
    <AuthCard
      glow={false}
      wide
      title="Your own email server"
      description="Mailboxes at your own domains, on a server of yours, with webmail and apps for phones. Free."
      footer={
        <Button variant="ghost" size="sm" onClick={onConnect}>
          Connect to one that runs already
        </Button>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Server">
            {(control) => (
              <Combobox
                id={control.id}
                options={servers.map(({ id, nickname, host }) => ({
                  value: id,
                  label: nickname,
                  hint: host,
                }))}
                value={serverId}
                onChange={setChosen}
                searchable={servers.length > 7}
              />
            )}
          </Field>
          <Field
            label="Domain"
            hint={
              domain && domain !== LATER
                ? `The mail server gets the address mail.${domain}.`
                : 'You can add as many as you like afterwards.'
            }
          >
            {(control) => (
              <Combobox
                id={control.id}
                ariaDescribedBy={control['aria-describedby']}
                options={[
                  ...domains.names.map((name) => ({ value: name, label: name })),
                  { value: LATER, label: 'Choose it later' },
                ]}
                value={domain || (domains.isLoading ? '' : domains.names.length ? '' : LATER)}
                onChange={setPicked}
                placeholder={domains.isLoading ? 'Looking at Cloudflare' : 'Choose a domain'}
                searchable={domains.names.length > 7}
              />
            )}
          </Field>
        </div>
        {!isReady && server ? (
          <Notice
            tone="warning"
            action={
              <Button
                size="sm"
                variant="soft"
                onClick={() => navigate(`/deploy?server=${encodeURIComponent(server.id)}`)}
              >
                Open Deploy
              </Button>
            }
          >
            Runova is not set up on {server.nickname} yet. That takes a minute, under Deploy.
          </Notice>
        ) : null}
        {!domains.isLoading && !domains.isConnected ? (
          <Notice
            action={
              <Button
                type="button"
                size="sm"
                variant="soft"
                onClick={() => navigate('/deploy?cloudflare=1')}
              >
                Connect Cloudflare
              </Button>
            }
          >
            With your Cloudflare account connected, the address and the domains are set up for you.
          </Notice>
        ) : null}
        {domains.error ? (
          <Notice tone="warning">{cloudflareErrorMessage(domains.error)}</Notice>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Your name">
            {(control) => (
              <Input
                {...control}
                value={form.displayName}
                onChange={(event) => setTyped({ ...typed, displayName: event.target.value })}
                autoComplete="name"
                required
              />
            )}
          </Field>
          <Field
            label="Email address"
            hint="You sign in with it. Any address works."
            error={failure?.field === 'email' ? failure.message : undefined}
          >
            {(control) => (
              <Input
                {...control}
                type="email"
                value={form.email}
                onChange={(event) => setTyped({ ...typed, email: event.target.value })}
                autoComplete="username"
                required
              />
            )}
          </Field>
        </div>
        <Field
          label="Password"
          hint={PASSWORD_HINT}
          error={failure?.field === 'password' ? failure.message : undefined}
        >
          {(control) => (
            <SecretInput
              {...control}
              value={form.password}
              onChange={(password) => setTyped({ ...typed, password })}
              autoComplete="new-password"
              required
            />
          )}
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={!isComplete}>
          <Rocket /> Install
        </Button>
      </form>
      {stepUp.dialog}
    </AuthCard>
  );
}

/** Never asked anything, as the form has no button without a server. */
const EMPTY_SERVER: DeployServer = {
  id: '',
  nickname: '',
  host: '',
  port: 22,
  username: '',
  core: null,
  enrolled: false,
};

const LABELS: Record<MailInstallStep, string> = {
  docker: 'Docker',
  app: 'The mail server and its storage',
  start: 'Start',
  owner: 'Your account',
  cloudflare: 'A Cloudflare token of its own',
  address: 'The address',
  push: 'Notifications on phones',
};

const SPOKEN = {
  waiting: 'waiting',
  running: 'in progress',
  done: 'done',
  later: 'left for the guide',
  failed: 'failed',
};

const MARKS = {
  waiting: <span className="size-2.5 rounded-full ring-2 ring-inset ring-muted-foreground/40" />,
  running: <Spinner className="size-5 text-primary motion-safe:animate-spin" />,
  done: <CircleCheck className="size-5 text-success" />,
  later: <Clock className="size-5 text-warning" />,
  failed: <CircleX className="size-5 text-destructive" />,
};

function InstallSteps({ run }: { run: MailInstallRun }) {
  return (
    <ol aria-label="Install steps" className="flex flex-col gap-4">
      {MAIL_INSTALL_STEPS.map((step) => {
        const { state, detail } = run.steps[step] ?? { state: 'waiting' as const, detail: null };
        return (
          <li key={step} className="flex gap-3">
            <span className="flex size-5 shrink-0 items-center justify-center">{MARKS[state]}</span>
            <div className="min-w-0 flex-1">
              <p
                className={cn(
                  'text-sm leading-5',
                  state === 'waiting' && 'text-muted-foreground',
                  state === 'running' && 'font-medium',
                )}
              >
                {LABELS[step]}
                <span className="sr-only">, {SPOKEN[state]}</span>
              </p>
              {detail ? (
                <p
                  role={state === 'failed' ? 'alert' : undefined}
                  className={cn(
                    'mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed',
                    state === 'failed' ? 'text-destructive' : 'text-muted-foreground',
                  )}
                >
                  {detail}
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

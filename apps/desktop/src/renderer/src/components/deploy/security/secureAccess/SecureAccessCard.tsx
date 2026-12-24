import { coreErrorMessage } from '@shared/coreErrors';
import type { DeployServer } from '@shared/deployTypes';
import type { SecureAccessChoice, SecureAccessRun } from '@shared/secureAccessTypes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { TokenSetupCard } from '@/components/cloudflare/TokenSetupCard';
import { ArrowRight, Lock, Shield } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/lib/queryKeys';
import { confirmDialog } from '@/stores/confirmStore';
import { Notice } from '../../deployKit';
import { useProofStepUp } from '../../overview/useProofStepUp';
import { CARD_BODY, LoadFailure, SecurityCard } from '../SecurityCard';
import { SecureAccessForm } from './SecureAccessForm';
import { SecureAccessOn } from './SecureAccessOn';
import { SecureAccessProgress } from './SecureAccessProgress';

/**
 * Secure access (E186): the server behind one name through Cloudflare, with its ports closed.
 * One name and one button do what the core domain, the tunnel and the firewall pages do step by
 * step. The work goes on in the main process, so this only follows it, whoever started it.
 */
export function SecureAccessCard({
  server,
  owner,
}: {
  server: DeployServer;
  owner: boolean;
}): React.JSX.Element {
  const serverId = server.id;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const stepUp = useProofStepUp(server);
  const [busy, setBusy] = useState<'start' | 'check' | 'off' | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const plan = useQuery({
    queryKey: queryKeys.secureAccess(serverId),
    queryFn: () => window.runova.secureAccess.plan(serverId),
    retry: false,
  });
  const progress = useQuery({
    queryKey: queryKeys.secureAccessRun(serverId),
    queryFn: () => window.runova.secureAccess.status(serverId),
    retry: false,
  });

  const follow = useCallback(
    (run: SecureAccessRun) => {
      // An older answer still on its way must not undo a newer step.
      void queryClient.cancelQueries({ queryKey: queryKeys.secureAccessRun(serverId) });
      queryClient.setQueryData(queryKeys.secureAccessRun(serverId), run);
      if (run.state === 'running') return;
      // The pages this run changed things on read them again.
      for (const queryKey of [
        queryKeys.secureAccess(serverId),
        queryKeys.deployCoreDomain(serverId),
        queryKeys.cloudflareTunnel(serverId),
        queryKeys.cloudflareOriginLock(serverId),
        queryKeys.deployFirewall(serverId),
        queryKeys.cloudflareData,
      ]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
    [queryClient, serverId],
  );

  useEffect(
    () =>
      window.runova.secureAccess.onChanged((run) => {
        if (run.serverId === serverId) follow(run);
      }),
    [follow, serverId],
  );

  async function launch(
    what: 'start' | 'off',
    label: string,
    work: (proof?: { password?: string; totpCode?: string }) => Promise<SecureAccessRun>,
  ): Promise<void> {
    setBusy(what);
    setProblem(null);
    try {
      const run = await stepUp.run(work, label);
      // Events may have told of later steps already.
      const known = queryClient.getQueryData<SecureAccessRun | null>(
        queryKeys.secureAccessRun(serverId),
      );
      if (run && known?.startedAt !== run.startedAt) follow(run);
    } catch (error) {
      setProblem(error);
    } finally {
      setBusy(null);
    }
  }

  const start = (choice: SecureAccessChoice) =>
    launch('start', 'turn on secure access', (proof) =>
      window.runova.secureAccess.start({ serverId, ...choice, ...proof }),
    );
  const takeDown = () =>
    launch('off', 'turn secure access off', (proof) =>
      window.runova.secureAccess.turnOff({ serverId, ...proof }),
    );

  async function turnOff(domain: string): Promise<void> {
    const confirmed = await confirmDialog({
      title: `Turn off secure access on ${server.nickname}?`,
      description: `Ports 80, 443 and SSH open again, your websites point straight at the server, and ${domain} stops leading to it. Runova makes sure you get in over SSH before it takes the name away.`,
      confirmLabel: 'Turn off',
      variant: 'destructive',
    });
    if (confirmed) await takeDown();
  }

  async function check(): Promise<void> {
    setBusy('check');
    setProblem(null);
    try {
      const next = await window.runova.secureAccess.check(serverId);
      queryClient.setQueryData(queryKeys.secureAccess(serverId), next);
      if (next.now?.check?.ok) toast.success(`This computer got in through ${next.now.domain}.`);
    } catch (error) {
      setProblem(error);
    } finally {
      setBusy(null);
    }
  }

  const run = progress.data ?? null;
  const following = run && run.state !== 'done';
  let body: React.ReactNode;
  if (following) {
    const { choice } = run;
    body = (
      <SecureAccessProgress
        run={run}
        owner={owner}
        busy={busy !== null}
        problem={problem}
        onRetry={() => void (choice ? start(choice) : takeDown())}
        onUndo={() => void takeDown()}
      />
    );
  } else if (plan.isPending || progress.isPending) {
    body = (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-3.5 w-36" />
        <Skeleton className="h-10 max-w-xl rounded-full" />
        <Skeleton className="h-3.5 w-2/3" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  } else if (plan.isError) {
    return (
      <Card>
        <LoadFailure message={coreErrorMessage(plan.error)} onRetry={() => void plan.refetch()} />
      </Card>
    );
  } else if (plan.data.now) {
    const { now } = plan.data;
    body = (
      <SecureAccessOn
        server={server}
        plan={plan.data}
        now={now}
        last={run}
        owner={owner}
        busy={busy}
        problem={problem}
        onCheck={() => void check()}
        onFinish={(choice) => void start(choice)}
        onTurnOff={() => void turnOff(now.domain)}
      />
    );
  } else if (!owner) {
    body = (
      <p className="text-sm text-muted-foreground">
        It is off. Only an Owner can turn on secure access.
      </p>
    );
  } else if (plan.data.cloudflare === 'no-account') {
    body = <TokenSetupCard onSaved={() => void plan.refetch()} />;
  } else if (plan.data.cloudflare !== 'ready') {
    const locked = plan.data.cloudflare === 'locked';
    body = (
      <Notice
        tone="warning"
        icon={locked ? Lock : undefined}
        action={
          <Button size="sm" variant="soft" onClick={() => navigate('/deploy?cloudflare=1')}>
            Open Cloudflare <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        }
      >
        {locked
          ? 'Your saved servers are locked with a passkey, and the Cloudflare token with them. Unlock them on the Cloudflare page, then come back.'
          : 'No active domain in your Cloudflare accounts can be used for this server. Add one, or wait for a new one to become active.'}
      </Notice>
    );
  } else {
    body = (
      <SecureAccessForm
        server={server}
        plan={plan.data}
        busy={busy !== null}
        problem={problem}
        checking={plan.isFetching}
        onRetry={() => void plan.refetch()}
        onStart={(choice) => void start(choice)}
      />
    );
  }

  return (
    <Card>
      <div className={CARD_BODY}>{body}</div>
      {stepUp.dialog}
    </Card>
  );
}

function Card({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <SecurityCard
      icon={<Shield />}
      title="Secure access"
      description="Reach this server and its websites through Cloudflare, and close its ports to everyone else. Pick a name, and Runova sets up the DNS record, the tunnel and the firewall."
    >
      {children}
    </SecurityCard>
  );
}

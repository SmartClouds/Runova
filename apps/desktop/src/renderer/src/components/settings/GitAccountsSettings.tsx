import { serverHost } from '@runova/core';
import type { GitlabConnectionSummary } from '@shared/gitlabTypes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { connectionState } from '@/components/forge/connectionState';
import { ForgeIcon } from '@/components/forge/ForgeIcon';
import { openConnectGitlab, openGitlabUnlock } from '@/components/forge/gitlabDialogsStore';
import { useGitlabConnections } from '@/components/forge/useGitlabConnections';
import { useGhSetupActions } from '@/components/github/notifications';
import { Key, Lock, Plus, Trash2 } from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { ipcErrorMessage } from '@/components/projects/environments/ipcError';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { queryKeys } from '@/lib/queryKeys';
import { confirmDialog } from '@/stores/confirmStore';

function AccountRow({
  icon,
  title,
  detail,
  state,
  actions,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  state: React.ReactNode;
  actions: React.ReactNode;
}): React.JSX.Element {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-foreground/[0.03] px-3 py-2.5 ring-1 ring-inset ring-foreground/[0.07]">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.06] [&_svg]:h-[1.1rem] [&_svg]:w-[1.1rem]">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="truncate text-[13px] font-semibold">{title}</p>
          {state}
        </div>
        <p className="truncate text-[11px] text-muted-foreground">{detail}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">{actions}</div>
    </li>
  );
}

function GithubRow(): React.JSX.Element {
  const setup = useGhSetupActions();
  const { data } = useQuery({
    queryKey: queryKeys.githubAccount,
    queryFn: () => window.runova.git.githubAccount(),
    staleTime: 60_000,
    meta: { silentLoading: true },
  });
  const signedIn = data?.authenticated === true;
  return (
    <AccountRow
      icon={<ForgeIcon kind="github" />}
      title="GitHub"
      detail={
        signedIn
          ? `@${data.login} through the GitHub CLI`
          : data?.cliAvailable === false
            ? 'Needs the GitHub CLI (gh)'
            : 'The GitHub CLI signs in for Runova'
      }
      state={
        !data ? null : signedIn ? (
          <Chip tone="success" dot>
            Connected
          </Chip>
        ) : (
          <Chip>Not signed in</Chip>
        )
      }
      actions={
        data && !signedIn ? (
          <Button
            size="xs"
            variant="soft"
            onClick={data.cliAvailable ? setup.signIn : setup.install}
          >
            {data.cliAvailable ? 'Sign in with gh' : 'Install'}
          </Button>
        ) : null
      }
    />
  );
}

function GitlabRow({ connection }: { connection: GitlabConnectionSummary }): React.JSX.Element {
  const queryClient = useQueryClient();
  const host = serverHost(connection.baseUrl);
  const state = connectionState(connection);

  async function remove(): Promise<void> {
    const sure = await confirmDialog({
      title: `Remove ${host}?`,
      description:
        'Runova forgets the token for this server. Your projects and their code stay as they are, and nothing changes on GitLab.',
      icon: Trash2,
      confirmLabel: 'Remove',
      variant: 'destructive',
    });
    if (!sure) return;
    try {
      await window.runova.gitlab.remove(connection.id);
      toast.success(`${host} removed`);
      void queryClient.invalidateQueries({ queryKey: queryKeys.gitlabConnections });
    } catch (error) {
      toast.error(`Could not remove ${host}`, {
        description: ipcErrorMessage(error, 'Something went wrong.'),
      });
    }
  }

  return (
    <AccountRow
      icon={<ForgeIcon kind="gitlab" />}
      title={host}
      detail={[
        `@${connection.username}`,
        connection.version ? `GitLab ${connection.version}` : null,
        connection.expiresAt ? `token until ${connection.expiresAt}` : null,
      ]
        .filter(Boolean)
        .join(' · ')}
      state={
        <Chip tone={state.tone} dot className="max-w-full">
          <span className="truncate">{state.label}</span>
        </Chip>
      }
      actions={
        <>
          {connection.locked ? (
            <Button size="xs" variant="soft" onClick={openGitlabUnlock}>
              <Lock /> Unlock
            </Button>
          ) : (
            <Button
              size="xs"
              variant={state.attention ? 'tint' : 'ghost'}
              aria-label={`Replace the token for ${host}`}
              onClick={() => openConnectGitlab({ server: connection.baseUrl })}
            >
              <Key /> Replace token
            </Button>
          )}
          <SimpleTooltip label="Remove">
            <Button
              size="icon-xs"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive"
              aria-label={`Remove ${host}`}
              onClick={() => void remove()}
            >
              <Trash2 />
            </Button>
          </SimpleTooltip>
        </>
      }
    />
  );
}

/** Where Runova can publish, review and run pipelines: GitHub, and each connected GitLab (E137). */
export function GitAccountsSettings(): React.JSX.Element {
  const connections = useGitlabConnections().data ?? [];
  return (
    <div className="max-w-2xl space-y-3">
      <ul aria-label="Git accounts" className="space-y-2">
        <GithubRow />
        {connections.map((connection) => (
          <GitlabRow key={connection.id} connection={connection} />
        ))}
      </ul>
      <Button size="sm" variant="soft" onClick={() => openConnectGitlab()}>
        <Plus /> Add a GitLab server
      </Button>
    </div>
  );
}

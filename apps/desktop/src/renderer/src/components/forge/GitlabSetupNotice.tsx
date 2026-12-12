import { serverHost } from '@runova/core';
import type { ForgeFields } from '@shared/apiTypes';
import { Gitlab } from '@/components/icons';
import { EmptyState } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { openConnectGitlab, openGitlabUnlock } from './gitlabDialogsStore';

type SetupStatus = ForgeFields & { authenticated: boolean; error?: string };

export interface GitlabSetup {
  title: string;
  body: string;
  action: string;
  run: () => void;
}

/**
 * What has to happen before a GitLab project can be read, or null when nothing does. A remote on
 * an unknown host counts too: the app can't tell what runs there, so it asks.
 */
export function gitlabSetup(status: SetupStatus | null | undefined): GitlabSetup | null {
  if (!status) return null;
  if (status.unknownServer) {
    const server = status.unknownServer;
    return {
      title: `Is ${serverHost(server)} a GitLab server?`,
      body: 'Connect it with an access token to see merge requests, issues and pipelines here.',
      action: 'Connect',
      run: () => openConnectGitlab({ server }),
    };
  }
  if (status.authenticated || status.forge?.kind !== 'gitlab') return null;
  const { baseUrl, host } = status.forge;
  switch (status.access) {
    case 'locked':
      return {
        title: 'The GitLab token is locked',
        body: 'Enter your Servers passkey to use this connection.',
        action: 'Unlock',
        run: openGitlabUnlock,
      };
    case 'token':
      return {
        title: `${host} needs a new token`,
        body: status.error ?? 'The saved token no longer works.',
        action: 'Replace token',
        run: () => openConnectGitlab({ server: baseUrl }),
      };
    default:
      return {
        title: `Connect ${host}`,
        body: 'An access token lets Runova show merge requests, issues and pipelines, and push over HTTPS.',
        action: 'Connect',
        run: () => openConnectGitlab({ server: baseUrl }),
      };
  }
}

/** The same, drawn. Nothing when there is nothing to do. */
export function GitlabSetupNotice({
  status,
  size = 'md',
  onAction,
  className,
}: {
  status: SetupStatus | null | undefined;
  size?: 'sm' | 'md';
  /** Called before the dialog opens, so one that is in the way can close. */
  onAction?: () => void;
  className?: string;
}): React.JSX.Element | null {
  const setup = gitlabSetup(status);
  if (!setup) return null;
  return (
    <EmptyState
      size={size}
      icon={Gitlab}
      title={setup.title}
      description={size === 'sm' ? <span className="block text-xs">{setup.body}</span> : setup.body}
      action={
        <Button
          type="button"
          variant={size === 'sm' ? 'soft' : 'default'}
          size={size === 'sm' ? 'xs' : 'sm'}
          onClick={() => {
            onAction?.();
            setup.run();
          }}
        >
          {setup.action}
        </Button>
      }
      className={className}
    />
  );
}

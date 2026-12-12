import { forgeWords, serverHost } from '@runova/core';
import { CircleQuestion } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ForgeIcon } from './ForgeIcon';
import { openConnectGitlab } from './gitlabDialogsStore';
import { useCloneAddress } from './useGitlabConnections';

/**
 * What an address being typed leads to: the host's mark with the repository it names, or a way to
 * connect the server first. Nothing while the field is empty.
 */
export function CloneAddressHint({
  address,
  className,
}: {
  address: string;
  className?: string;
}): React.JSX.Element | null {
  const { home } = useCloneAddress(address);
  if (!address.trim()) return null;
  const row = cn('flex flex-wrap items-center gap-x-2 gap-y-1 text-xs', className);

  if (home.kind === 'github' || home.kind === 'gitlab') {
    const path = home.kind === 'github' ? `${home.repo.owner}/${home.repo.repo}` : home.repo.path;
    const host = home.kind === 'github' ? forgeWords('github').name : serverHost(home.repo.baseUrl);
    const unconnected = home.kind === 'gitlab' && !home.connected ? home.repo.baseUrl : null;
    return (
      <div className={row} aria-live="polite">
        <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-foreground/[0.05] py-1 pl-2 pr-2.5 ring-1 ring-inset ring-foreground/[0.07]">
          <ForgeIcon kind={home.kind} className="h-3 w-3 shrink-0" />
          <span className="text-muted-foreground">{host}</span>
          <span className="min-w-0 truncate font-mono font-medium">{path}</span>
        </span>
        {unconnected ? (
          <span className="inline-flex flex-wrap items-center gap-1 text-muted-foreground">
            A private project needs a sign-in.
            <ConnectButton server={unconnected} />
          </span>
        ) : null}
      </div>
    );
  }

  if (home.kind === 'unknown') {
    return (
      <div className={row} aria-live="polite">
        <CircleQuestion className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="text-muted-foreground">If this is your own GitLab,</span>
        <ConnectButton server={home.baseUrl} />
      </div>
    );
  }

  return (
    <p className={cn('text-xs text-muted-foreground', className)} aria-live="polite">
      Use a GitHub or GitLab address, like github.com/owner/repo.
    </p>
  );
}

function ConnectButton({ server }: { server: string }): React.JSX.Element {
  return (
    <Button type="button" size="xs" variant="tint" onClick={() => openConnectGitlab({ server })}>
      Connect {serverHost(server)}
    </Button>
  );
}

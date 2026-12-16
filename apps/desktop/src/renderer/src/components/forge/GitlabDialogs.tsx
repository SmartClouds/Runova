import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { SshVaultUnlockDialog } from '@/components/remote/SshVaultUnlockDialog';
import { queryKeys } from '@/lib/queryKeys';
import { ConnectGitlabDialog } from './ConnectGitlabDialog';
import { useGitlabDialogs } from './gitlabDialogsStore';

/** Everything that reads a project's host, which a new or unlocked connection changes. */
const FORGE_QUERIES = new Set([
  'github-hub',
  'pull-request',
  'pipeline-status',
  'forge-notifications',
  queryKeys.githubActionsActivity[0],
  queryKeys.gitlabConnections[0],
  queryKeys.forgeAddress('')[0],
  queryKeys.projectHost('')[0],
]);

/**
 * The GitLab dialogs, mounted once in the shell, and the one place that listens for a connection
 * being added, replaced, removed or unlocked: every view of a GitLab project then reads again.
 */
export function GitlabDialogs(): React.JSX.Element {
  const queryClient = useQueryClient();
  const connect = useGitlabDialogs((state) => state.connect);
  const unlock = useGitlabDialogs((state) => state.unlock);

  useEffect(
    () =>
      window.runova.gitlab.onChanged(() => {
        void queryClient.invalidateQueries({
          predicate: (query) => FORGE_QUERIES.has(String(query.queryKey[0])),
        });
      }),
    [queryClient],
  );

  return (
    <>
      {connect ? (
        <ConnectGitlabDialog
          server={connect.server}
          onClose={() => useGitlabDialogs.setState({ connect: null })}
        />
      ) : null}
      <SshVaultUnlockDialog
        open={unlock}
        mode="unlock"
        onOpenChange={(open) => useGitlabDialogs.setState({ unlock: open })}
        onUnlocked={() => useGitlabDialogs.setState({ unlock: false })}
      />
    </>
  );
}

import { cloneAddressHome, type ForgeServer, type RemoteHome } from '@runova/core';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { queryKeys } from '@/lib/queryKeys';

/** The GitLab servers the user connected. Read again whenever one changes, see GitlabDialogs. */
export function useGitlabConnections(enabled = true) {
  return useQuery({
    queryKey: queryKeys.gitlabConnections,
    queryFn: () => window.runova.gitlab.list(),
    staleTime: 60_000,
    enabled,
    meta: { silentLoading: true },
  });
}

/** Where a typed address leads, knowing the connected servers. */
export function useCloneAddress(address: string): {
  home: RemoteHome;
  clonable: boolean;
  servers: readonly ForgeServer[];
} {
  const { data } = useGitlabConnections();
  return useMemo(() => {
    const servers = data ?? [];
    const home = cloneAddressHome(address, servers);
    return { home, servers, clonable: home.kind === 'github' || home.kind === 'gitlab' };
  }, [address, data]);
}

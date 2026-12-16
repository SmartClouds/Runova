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

/**
 * Where a typed address leads, knowing the connected servers. A host nobody named is asked, through
 * main, whether it runs GitLab, so a self-hosted one is offered for cloning before it is connected.
 */
export function useCloneAddress(address: string): {
  home: RemoteHome;
  clonable: boolean;
  servers: readonly ForgeServer[];
  /** True while an unknown host is being asked. */
  asking: boolean;
} {
  const { data } = useGitlabConnections();
  const local = useMemo(() => cloneAddressHome(address, data ?? []), [address, data]);
  const asked = useQuery({
    queryKey: queryKeys.forgeAddress(address.trim()),
    queryFn: () => window.runova.gitlab.whereIs(address.trim()),
    enabled: local.kind === 'unknown',
    staleTime: 10 * 60_000,
    meta: { silentLoading: true },
  });
  return useMemo(() => {
    const servers = data ?? [];
    const home = local.kind === 'unknown' && asked.data?.kind === 'gitlab' ? asked.data : local;
    return {
      home,
      servers,
      clonable: home.kind === 'github' || home.kind === 'gitlab',
      asking: local.kind === 'unknown' && asked.isFetching,
    };
  }, [local, asked.data, asked.isFetching, data]);
}

/** The host of a project's remote, known from the address alone. */
export function useProjectHost(projectId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: queryKeys.projectHost(projectId ?? ''),
    queryFn: () => window.runova.gitlab.projectHost(projectId ?? ''),
    enabled: enabled && Boolean(projectId),
    staleTime: 5 * 60_000,
    meta: { silentLoading: true },
  });
}

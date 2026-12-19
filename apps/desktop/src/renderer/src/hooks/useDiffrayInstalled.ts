import { DIFFRAY_TOOL_ID } from '@runova/core';
import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queryKeys';

/** Whether diffray is installed, read from the same cached tools check the pages share. */
export function useDiffrayInstalled(enabled = true): boolean {
  const toolsStatusQuery = useQuery({
    queryKey: queryKeys.toolsStatus,
    queryFn: () => window.runova.tools.detectAll(),
    enabled,
  });
  return toolsStatusQuery.data?.find((tool) => tool.id === DIFFRAY_TOOL_ID)?.installed === true;
}

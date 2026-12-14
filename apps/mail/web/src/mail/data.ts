import {
  type IdentityDto,
  keyOf,
  type MailboxDto,
  type MailClient,
  type MessageDto,
  type MessageSummaryDto,
  type Query,
  type ThreadDto,
  type ThreadPageDto,
  useMail,
  usePages,
  useRead,
} from '@runova/mail-ui';
import { type QueryClient, useQuery } from '@tanstack/react-query';

/** The key of what is being done to mail, so nothing is read in the middle of it. */
export const BUSY = ['mail-act'];

export const useMailbox = () => useRead<MailboxDto>('/mail');

/** The conversations of a place, a page at a time. */
export const useThreads = (query: Query) =>
  usePages<ThreadDto, ThreadPageDto>('/mail/threads', query, 'cursor');

export const useThread = (id: string) => useRead<MessageSummaryDto[]>(`/mail/threads/${id}`);

export const useIdentities = () => useRead<IdentityDto[]>('/mail/identities');

/** A whole letter. It never changes, apart from what becomes of one that was sent. */
export const messageQuery = (client: MailClient, id: string, hasImages: boolean) => ({
  queryKey: keyOf(client, `/mail/messages/${id}`, { images: hasImages }),
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    client.get<MessageDto>(`/mail/messages/${id}`, hasImages ? { images: true } : {}, signal),
  staleTime: Number.POSITIVE_INFINITY,
});

export function useMessage(id: string, hasImages: boolean) {
  const { client } = useMail();
  return useQuery(messageQuery(client, id, hasImages));
}

/** Reads again what may be different now, unless something is being done that reads it afterwards. */
export async function refreshMail(queries: QueryClient, client: MailClient): Promise<void> {
  if (queries.isMutating({ mutationKey: BUSY }) > 1) return;
  await queries.invalidateQueries({
    predicate: ({ queryKey: [server, key], state }) => {
      const route = String(key);
      if (server !== client.id) return false;
      if (route.startsWith('/mail/messages/'))
        return (state.data as MessageDto | undefined)?.summary.sendState != null;
      return route === '/mail' || route.startsWith('/mail/threads');
    },
  });
}

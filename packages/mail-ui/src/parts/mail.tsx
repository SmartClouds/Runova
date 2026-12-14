import {
  keepPreviousData,
  QueryClient,
  type UseMutationResult,
  type UseQueryResult,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useMemo } from 'react';
import { toast } from 'sonner';
import { type MailClient, MailProblem, type Query, wordsOf } from '../api/client';
import type { AccountDto } from '../api/types';

/** Where the screens are drawn: in a browser on the server's own address, or in the desktop app. */
export interface MailHost {
  client: MailClient;
  /** The path the admin screens are under, such as `/admin`. */
  base: string;
  /** Opens a page that is not ours. */
  openExternal: (url: string) => void;
  /** The name in the address bar, or null where there is none. */
  hostname: string | null;
  /** Puts a newer version on the server, where the host can. `step` is what it does right now. */
  update?: { step: UpdateStep | null; start: () => void };
}

export type UpdateStep = 'backup' | 'update' | 'back';

interface Mail extends MailHost {
  me: AccountDto;
}

const MailContext = createContext<Mail | null>(null);

export function MailProvider({
  host,
  me,
  children,
}: {
  host: MailHost;
  me: AccountDto;
  children: ReactNode;
}) {
  const mail = useMemo(() => ({ ...host, me }), [host, me]);
  return <MailContext.Provider value={mail}>{children}</MailContext.Provider>;
}

export function useMail(): Mail {
  const mail = useContext(MailContext);
  if (!mail) throw new Error('This needs a MailProvider around it.');
  return mail;
}

/** The address of an admin screen. */
export const useAdminPath = (): ((screen?: string) => string) => {
  const { base } = useMail();
  return (screen = '') => `${base}${screen && `/${screen}`}`;
};

export const isOwner = (me: AccountDto): boolean => me.role === 'owner';
/** Runs the whole server, and not only some of its domains. */
export const isAdmin = (me: AccountDto): boolean => me.role === 'owner' || me.role === 'admin';

/** Asked again only when that may help: no answer, or a server that is starting. */
const worthAnother = (failures: number, error: unknown): boolean =>
  failures < 2 && error instanceof MailProblem && (error.status === 0 || error.status >= 500);

export const newQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: worthAnother, staleTime: 10_000, refetchOnWindowFocus: true },
    },
  });

/** The parts of a key: which server, which route, what was asked. */
export const keyOf = (client: MailClient, route: string, query?: Query): unknown[] => [
  client.id,
  route,
  ...(query ? [query] : []),
];

export function useRead<T>(
  route: string,
  query?: Query,
  options: { every?: number | ((data: T | undefined) => number | false); enabled?: boolean } = {},
): UseQueryResult<T, Error> {
  const { client } = useMail();
  const { every, enabled } = options;
  return useQuery<T, Error>({
    queryKey: keyOf(client, route, query),
    queryFn: ({ signal }) => client.get<T>(route, query, signal),
    enabled,
    refetchInterval:
      typeof every === 'function' ? (asked) => every(asked.state.data as T | undefined) : every,
  });
}

interface Part<Item> {
  items: Item[];
  next: string | number | null;
}

/** A long list, a part at a time. `cursor` is the name of what the next part is asked with. */
export function usePages<Item, Answer extends Part<Item> = Part<Item>>(
  route: string,
  query: Query,
  cursor = 'after',
) {
  const { client } = useMail();
  const read = useInfiniteQuery({
    queryKey: keyOf(client, route, { ...query, pages: 'all' }),
    queryFn: ({ pageParam, signal }) =>
      client.get<Answer>(route, { ...query, [cursor]: pageParam ?? undefined }, signal),
    initialPageParam: null as string | number | null,
    getNextPageParam: (part) => part.next,
    placeholderData: keepPreviousData,
  });
  const items = useMemo(() => read.data?.pages.flatMap((part) => part.items), [read.data]);
  return {
    /** Everything so far. Undefined until the first part is there. */
    data: items,
    first: read.data?.pages[0],
    error: read.error,
    refetch: read.refetch,
    more: read.hasNextPage ? () => void read.fetchNextPage() : undefined,
    isLoadingMore: read.isFetchingNextPage,
    /** It is still what was asked before. */
    isOld: read.isPlaceholderData,
  };
}

/**
 * Something that changes the server. What it changed is read again, under the routes in `refresh`.
 * A failure is a message, unless the screen says it itself (`quiet`).
 */
export function useChange<Args = void, Result = unknown>(
  run: (client: MailClient, args: Args) => Promise<Result>,
  {
    refresh = [],
    done,
    quiet = false,
  }: {
    refresh?: string[];
    done?: string | ((result: Result, args: Args) => string);
    quiet?: boolean;
  } = {},
): UseMutationResult<Result, Error, Args> {
  const { client } = useMail();
  const queries = useQueryClient();
  return useMutation<Result, Error, Args>({
    mutationFn: (args) => run(client, args),
    onSuccess: async (result, args) => {
      if (done) toast.success(typeof done === 'string' ? done : done(result, args));
      await Promise.all(
        refresh.map((route) =>
          queries.invalidateQueries({
            predicate: ({ queryKey }) =>
              queryKey[0] === client.id && String(queryKey[1]).startsWith(route),
          }),
        ),
      );
    },
    onError: (error) => {
      if (!quiet && !isCancelled(error)) toast.error(wordsOf(error));
    },
  });
}

/** The person changed their mind, which is nothing to tell them about. */
export const isCancelled = (error: unknown): boolean =>
  error instanceof MailProblem && error.isCancelled;

/** What the server says about one field, or about everything else under `rest`. */
export function fieldErrors<Field extends string>(
  error: unknown,
  fields: readonly Field[],
): { [name in Field]?: string } & { rest?: string } {
  if (!error || isCancelled(error)) return {} as { [name in Field]?: string };
  const said = Object.fromEntries(
    fields.flatMap((field) => {
      const words = error instanceof MailProblem ? error.field(field) : undefined;
      return words ? [[field, words]] : [];
    }),
  ) as { [name in Field]?: string };
  return Object.keys(said).length > 0 ? said : { ...said, rest: wordsOf(error) };
}

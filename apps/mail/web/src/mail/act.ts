import {
  type ActionRequest,
  type ActionResultDto,
  count,
  keyOf,
  type MailboxDto,
  type MessageSummaryDto,
  type Query,
  type ThreadDto,
  type ThreadPageDto,
  useMail,
  wordsOf,
} from '@runova/mail-ui';
import {
  type InfiniteData,
  type QueryKey,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { useCallback } from 'react';
import { toast } from 'sonner';
import { BUSY, refreshMail } from './data';

export type ActionName =
  | 'read'
  | 'unread'
  | 'star'
  | 'unstar'
  | 'label'
  | 'unlabel'
  | 'archive'
  | 'move'
  | 'trash'
  | 'spam'
  | 'notSpam'
  | 'restore'
  | 'delete';

/** Something done to whole conversations or single messages. `inFolderId` narrows conversations to a folder. */
export interface Act extends ActionRequest {
  action: ActionName;
  threadIds?: string[];
  messageIds?: string[];
}

const MAX_IDS = 1_000;

/** What is said afterwards. The rest shows by itself. */
const DONE: Partial<Record<ActionName, string>> = {
  archive: 'archived',
  move: 'moved',
  trash: 'moved to the trash',
  spam: 'moved to spam',
  notSpam: 'moved out of spam',
  restore: 'moved out of the trash',
  delete: 'deleted',
};

const doneWords = ({ action, threadIds, messageIds }: Act): string => {
  const what = threadIds
    ? count(threadIds.length, 'conversation')
    : count(messageIds?.length ?? 0, 'message');
  return `${what} ${DONE[action]}.`;
};

/** Puts exactly the messages back that were moved, to where each of them was. */
function undoOf(act: Act, { messages }: ActionResultDto): Act[] {
  const groups = new Map<string, string[]>();
  // Mail that was sent or is a draft only finds its way back from the trash by itself.
  const whole = act.action === 'trash' ? 'restore' : act.action === 'spam' ? 'notSpam' : null;
  for (const { id, folderId } of messages) {
    const key = whole ?? folderId;
    groups.set(key, [...(groups.get(key) ?? []), id]);
  }
  return [...groups].flatMap(([folderId, ids]) =>
    Array.from({ length: Math.ceil(ids.length / MAX_IDS) }, (_, part): Act => {
      const messageIds = ids.slice(part * MAX_IDS, (part + 1) * MAX_IDS);
      return whole ? { action: whole, messageIds } : { action: 'move', folderId, messageIds };
    }),
  );
}

/** Whether a conversation is not in a list any more after something was done to it. */
function leaves(act: Act, list: Query, { folders }: MailboxDto): boolean {
  const kind = (id: unknown) => folders.find((folder) => folder.id === id)?.kind;
  const here = kind(list.folder);
  const isAway = here === 'spam' || here === 'trash';
  const target = act.action === 'move' ? kind(act.folderId) : act.action;
  if (act.action === 'unlabel') return list.label === act.labelId;
  if (act.action === 'unstar') return list.view === 'starred';
  if (act.action === 'restore' || act.action === 'notSpam' || act.action === 'delete')
    return isAway;
  if (!DONE[act.action] || target === here) return false;
  if (act.action === 'move' && act.folderId === list.folder) return false;
  // What is done in one folder leaves the conversation in the others.
  if (act.inFolderId) return list.folder === act.inFolderId;
  return list.folder
    ? here !== 'sent' || target === 'trash'
    : target === 'trash' || target === 'spam';
}

function changed<Item extends { isStarred: boolean; labelIds: string[] }>(
  item: Item,
  { action, labelId }: Act,
): Item {
  if (action === 'star' || action === 'unstar') return { ...item, isStarred: action === 'star' };
  if (labelId && (action === 'label' || action === 'unlabel')) {
    const others = item.labelIds.filter((id) => id !== labelId);
    return { ...item, labelIds: action === 'label' ? [...others, labelId] : others };
  }
  return item;
}

const inList = (thread: ThreadDto, act: Act): ThreadDto => {
  const next = changed(thread, act);
  if (act.action === 'read') return { ...next, unread: 0 };
  if (act.action === 'unread') return { ...next, unread: next.count };
  return next;
};

const inThread = (message: MessageSummaryDto, act: Act): MessageSummaryDto => {
  const next = changed(message, act);
  return act.action === 'read' || act.action === 'unread'
    ? { ...next, isRead: act.action === 'read' }
    : next;
};

/** The last thing that can be taken back, for the key that does it. */
let lastUndo: (() => void) | null = null;
export const undoLast = (): void => lastUndo?.();

/**
 * Does something to mail (E162). The lists show it at once, the server does it, and then everything is
 * read again. What it refuses goes back to how it was. What moves mail can be undone.
 */
export function useAct(): { run: (act: Act, quiet?: boolean) => void } {
  const { client } = useMail();
  const queries = useQueryClient();

  const lists = {
    predicate: ({ queryKey }: { queryKey: QueryKey }) =>
      queryKey[0] === client.id && String(queryKey[1]).startsWith('/mail/threads'),
  };

  const { mutate } = useMutation({
    mutationKey: BUSY,
    mutationFn: async ({ act }: { act: Act; isUndo?: boolean; quiet?: boolean }) =>
      client.post<ActionResultDto>('/mail/actions', act),
    onMutate: async ({ act }) => {
      await queries.cancelQueries(lists);
      const before = queries.getQueriesData(lists);
      const box = queries.getQueryData<MailboxDto>(keyOf(client, '/mail'));
      const threads = new Set(act.threadIds);
      const messages = new Set(act.messageIds);
      for (const [key, data] of before) {
        if (!data || !box) continue;
        const route = String(key[1]);
        if (route === '/mail/threads') {
          const gone = leaves(act, (key[2] ?? {}) as Query, box);
          queries.setQueryData<InfiniteData<ThreadPageDto>>(
            key,
            (list) =>
              list && {
                ...list,
                pages: list.pages.map((page) => ({
                  ...page,
                  items: page.items.flatMap((one) =>
                    !threads.has(one.id) ? [one] : gone ? [] : [inList(one, act)],
                  ),
                })),
              },
          );
        } else {
          queries.setQueryData<MessageSummaryDto[]>(key, (list) =>
            list?.map((one) =>
              threads.has(one.threadId) || messages.has(one.id) ? inThread(one, act) : one,
            ),
          );
        }
      }
      return before;
    },
    onError: (error, _, before) => {
      for (const [key, data] of before ?? []) queries.setQueryData(key, data);
      toast.error(wordsOf(error));
    },
    onSuccess: (result, { act, isUndo, quiet }) => {
      if (quiet || isUndo || !DONE[act.action] || result.changed === 0) return;
      const back = act.action === 'delete' ? [] : undoOf(act, result);
      const id = toast(doneWords(act), {
        action: back.length > 0 ? { label: 'Undo', onClick: () => lastUndo?.() } : undefined,
      });
      lastUndo = () => {
        lastUndo = null;
        toast.dismiss(id);
        for (const one of back) mutate({ act: one, isUndo: true });
      };
    },
    onSettled: () => refreshMail(queries, client),
  });

  const run = useCallback((act: Act, quiet = false) => mutate({ act, quiet }), [mutate]);
  return { run };
}

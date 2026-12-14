import { count, type MailboxDto, type ThreadDto } from '@runova/mail-ui';
import { createContext, type ReactNode, useContext, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { confirmDialog } from '@/stores/confirmStore';
import { type Act, type ActionName, useAct } from './act';
import { useIdentities } from './data';
import { isAway, type Place } from './places';

/** The place somebody looks at, and what can be done there. */
export interface Desk {
  box: MailboxDto;
  place: Place;
  /** The conversation that is open. */
  openId: string | undefined;
  /** The person's own addresses. */
  own: ReadonlySet<string>;
  open: (threadId: string | null) => void;
  /**
   * Does something to whole conversations, as far as it makes sense where they are looked at. False
   * when the person was asked and did not want to.
   */
  act: (
    action: ActionName,
    threadIds: string[],
    more?: Pick<Act, 'folderId' | 'labelId'>,
  ) => Promise<boolean>;
}

const DeskContext = createContext<Desk | null>(null);

export function useDesk(): Desk {
  const desk = useContext(DeskContext);
  if (!desk) throw new Error('This needs a DeskProvider around it.');
  return desk;
}

/** These take a conversation away from where it was, so it does not stay open. */
const CLOSES = new Set<ActionName>([
  'archive',
  'move',
  'trash',
  'spam',
  'notSpam',
  'restore',
  'delete',
  'unread',
]);

/** These are about the messages in this folder, and leave the rest of the conversation alone. */
const IN_FOLDER = new Set<ActionName>(['archive', 'move', 'spam', 'notSpam', 'restore', 'delete']);

export function DeskProvider({
  box,
  place,
  openId,
  children,
}: {
  box: MailboxDto;
  place: Place;
  openId: string | undefined;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { run } = useAct();
  const identities = useIdentities().data;
  const own = useMemo(
    () => new Set((identities ?? []).map((one) => one.address.toLowerCase())),
    [identities],
  );
  const asked = params.toString();

  const desk = useMemo<Desk>(() => {
    const open = (threadId: string | null) =>
      navigate({
        pathname: `/mail/${place.slug}${threadId ? `/${threadId}` : ''}`,
        search: asked && `?${asked}`,
      });
    return {
      box,
      place,
      openId,
      own,
      open,
      act: async (action, threadIds, more) => {
        if (threadIds.length === 0) return false;
        if (action === 'delete' && !(await isSure(threadIds.length))) return false;
        const inFolderId =
          place.folder &&
          // A draft is thrown away alone, and not with the conversation it answers.
          (IN_FOLDER.has(action) ||
            isAway(place) ||
            (action === 'trash' && place.folder.kind === 'drafts'))
            ? place.folder.id
            : undefined;
        run({ action, threadIds, ...more, ...(inFolderId && { inFolderId }) });
        if (openId && CLOSES.has(action) && threadIds.includes(openId)) open(null);
        return true;
      },
    };
  }, [box, place, openId, own, navigate, asked, run]);

  return <DeskContext.Provider value={desk}>{children}</DeskContext.Provider>;
}

const isSure = (many: number): Promise<boolean> =>
  confirmDialog({
    title:
      many === 1
        ? 'Delete this conversation for good?'
        : `Delete ${count(many, 'conversation')} for good?`,
    description: 'Nobody can get it back after that.',
    confirmLabel: 'Delete',
    variant: 'destructive',
  });

export interface Can {
  archive: boolean;
  spam: boolean;
  trash: boolean;
  move: boolean;
  /** Back out of spam or the trash, and out of the mailbox for good. */
  back: 'notSpam' | 'restore' | null;
  mark: boolean;
}

/** What makes sense in a place. */
export function canIn(place: Place): Can {
  const kind = place.folder?.kind;
  if (isAway(place)) {
    const back = kind === 'spam' ? 'notSpam' : 'restore';
    return { archive: false, spam: false, trash: false, move: true, back, mark: false };
  }
  const isWritten = kind === 'sent' || kind === 'drafts';
  return {
    archive: !isWritten && kind !== 'archive',
    spam: !isWritten,
    trash: true,
    move: !isWritten,
    back: null,
    mark: kind !== 'drafts',
  };
}

/** Pressing the star of several sets it, unless all have one. */
export const starAction = (threads: ThreadDto[]): ActionName =>
  threads.every((thread) => thread.isStarred) ? 'unstar' : 'star';

export const readAction = (threads: ThreadDto[]): ActionName =>
  threads.some((thread) => thread.unread > 0) ? 'read' : 'unread';

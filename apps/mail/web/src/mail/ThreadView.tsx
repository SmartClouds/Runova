import { count, type MessageSummaryDto, type ThreadDto, wordsOf } from '@runova/mail-ui';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Forward, Reply, ReplyAll } from '@/components/icons';
import { LoadFailure } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAct } from './act';
import { IconAction, LabelChip } from './bits';
import { useCompose } from './compose';
import { useThread } from './data';
import { useDesk } from './desk';
import { MessageCard } from './MessageCard';
import { isAway } from './places';
import { type OpenMenu, ThreadActions } from './ThreadActions';

/** A conversation that is open: everything in it, oldest first, and a way to answer. */
export function ThreadView({
  id,
  menu,
  onMenu,
  onAnswerable,
}: {
  id: string;
  menu: OpenMenu;
  onMenu: (menu: OpenMenu) => void;
  /** Hears which message the keys answer. */
  onAnswerable: (messageId: string | null) => void;
}) {
  const { box, place, open } = useDesk();
  const { answer } = useCompose();
  const { run } = useAct();
  const thread = useThread(id);
  const [showsAway, setShowsAway] = useState(false);

  const away = new Set(
    box.folders
      .filter(({ kind }) => kind === 'spam' || kind === 'trash')
      .map((folder) => folder.id),
  );
  const all = thread.data ?? [];
  // Looking into the trash is about what is in there, and everywhere else that is left out.
  const here = all.filter((message) =>
    isAway(place) ? message.folderId === place.folder?.id : !away.has(message.folderId),
  );
  const messages = showsAway || here.length === 0 ? all : here;
  const left = all.length - messages.length;
  const last = messages.filter((message) => message.sendState !== 'draft').at(-1);

  const unread = messages.filter((message) => !message.isRead).map((message) => message.id);
  const firstOpen = useRef<{ unread: string[]; last: string | undefined } | null>(null);
  if (!firstOpen.current && messages.length > 0) {
    firstOpen.current = { unread, last: last?.id };
  }
  /** What somebody opened or closed themselves. */
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const isOpen = (message: MessageSummaryDto): boolean =>
    toggled[message.id] ??
    (message.id === last?.id || (firstOpen.current?.unread.includes(message.id) ?? false));

  // Opening it is reading it. What comes in while it is open is read as well, once somebody looks.
  const wasRead = useRef(new Set<string>());
  const unreadIds = unread.join();
  useEffect(() => {
    function read() {
      const fresh = unreadIds.split(',').filter((one) => one && !wasRead.current.has(one));
      if (document.hidden || fresh.length === 0) return;
      for (const one of fresh) wasRead.current.add(one);
      run({ action: 'read', messageIds: fresh }, true);
    }
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, [unreadIds, run]);

  const answerable = last?.id ?? null;
  useEffect(() => {
    onAnswerable(answerable);
    return () => onAnswerable(null);
  }, [answerable, onAnswerable]);

  const [first] = messages;
  const labels = box.labels.filter((label) =>
    messages.some((message) => message.labelIds.includes(label.id)),
  );

  return (
    <section aria-label="Conversation" className="flex h-full min-h-0 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-1 px-2">
        <IconAction label="Back to the list" hint="u" onClick={() => open(null)}>
          <ArrowLeft />
        </IconAction>
        {messages.length > 0 ? (
          <div className="min-w-0 overflow-x-auto [scrollbar-width:none]">
            <ThreadActions threads={[asThread(id, messages)]} menu={menu} onMenu={onMenu} />
          </div>
        ) : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-6 sm:px-4">
        {thread.error && !thread.data ? (
          <LoadFailure message={wordsOf(thread.error)} retry={() => void thread.refetch()} />
        ) : !first ? (
          <Shimmer />
        ) : (
          <div className="mx-auto max-w-4xl space-y-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-1 pb-2 pt-1">
              <h2 className="min-w-0 select-text text-lg font-semibold leading-snug tracking-tight [overflow-wrap:anywhere]">
                {first.subject || '(no subject)'}
              </h2>
              {labels.map((label) => (
                <LabelChip key={label.id} label={label} />
              ))}
            </div>
            {messages.map((message) => (
              <MessageCard
                key={message.id}
                about={message}
                isOpen={isOpen(message)}
                onToggle={() => setToggled({ ...toggled, [message.id]: !isOpen(message) })}
              />
            ))}
            {left > 0 ? (
              <p className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
                {count(left, 'message')} of this conversation {left === 1 ? 'is' : 'are'} elsewhere.
                <Button variant="soft" size="xs" onClick={() => setShowsAway(true)}>
                  Show
                </Button>
              </p>
            ) : null}
            {last ? (
              <div className="flex flex-wrap gap-2 px-1 pt-2">
                <Button variant="soft" onClick={() => answer(last.id, 'reply')}>
                  <Reply /> Reply
                </Button>
                <Button variant="soft" onClick={() => answer(last.id, 'replyAll')}>
                  <ReplyAll /> Reply to all
                </Button>
                <Button variant="soft" onClick={() => answer(last.id, 'forward')}>
                  <Forward /> Forward
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}

/** The conversation as a list has it, for what is done to all of it. */
function asThread(id: string, messages: MessageSummaryDto[]): ThreadDto {
  return {
    id,
    subject: messages[0]?.subject ?? '',
    snippet: '',
    people: [],
    to: [],
    count: messages.length,
    unread: messages.filter((message) => !message.isRead).length,
    receivedAt: 0,
    isStarred: messages.some((message) => message.isStarred),
    hasAttachments: false,
    sendState: null,
    labelIds: [...new Set(messages.flatMap((message) => message.labelIds))],
  };
}

function Shimmer() {
  return (
    <div role="status" aria-label="Loading" className="mx-auto max-w-4xl space-y-4 pt-2">
      <Skeleton className="h-5 w-2/5" />
      <div className="glass space-y-3 rounded-xl p-4">
        <div className="flex items-center gap-3">
          <Skeleton className="size-9 rounded-full" />
          <Skeleton className="h-3 w-40" />
        </div>
        <Skeleton className="h-3 w-11/12" />
        <Skeleton className="h-3 w-3/4" />
      </div>
    </div>
  );
}

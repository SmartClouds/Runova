import { type MailboxDto, type MailClient, type ThreadPageDto, useMail } from '@runova/mail-ui';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { nameOf } from './people';
import { preferences } from './preferences';

const MAX_AT_ONCE = 3;

/**
 * Tells about mail that came in after `since`, in the computer's own notifications, when the person
 * turned that on and looks at something else. Every letter is told about once.
 */
export function news(client: MailClient, since: number, open: (thread: string) => void) {
  let seen = since;
  return async ({ folders }: MailboxDto): Promise<void> => {
    const inbox = folders.find((folder) => folder.kind === 'inbox');
    if (!inbox || !canNotify() || !preferences().notifications || document.hasFocus()) return;
    const { items } = await client.get<ThreadPageDto>('/mail/threads', {
      folder: inbox.id,
      view: 'unread',
      limit: MAX_AT_ONCE,
    });
    const fresh = items.filter((thread) => thread.receivedAt > seen && thread.unread > 0);
    seen = Math.max(seen, ...items.map((thread) => thread.receivedAt));
    for (const thread of fresh.reverse()) {
      const from = thread.people.at(-1);
      const note = new Notification(from ? nameOf(from) : 'New mail', {
        body: thread.subject || '(no subject)',
        tag: thread.id,
        icon: '/icon-512.png',
      });
      note.onclick = () => {
        window.focus();
        open(thread.id);
        note.close();
      };
    }
  };
}

export const canNotify = (): boolean =>
  'Notification' in window && Notification.permission === 'granted';

/** Watches the mailbox for `news` as long as the webmail is open. */
export function useNews(mailbox: MailboxDto | undefined): void {
  const { client } = useMail();
  const navigate = useNavigate();
  const [tell] = useState(() =>
    news(client, Date.now(), (thread) => navigate(`/mail/inbox/${thread}`)),
  );
  useEffect(() => {
    // Nobody misses a notification that could not be read.
    if (mailbox) void tell(mailbox).catch(() => undefined);
  }, [mailbox, tell]);
}

import {
  dateTime,
  type MessageDto,
  type MessageSummaryDto,
  type Person,
  useChange,
  wordsOf,
} from '@runova/mail-ui';
import { type ReactNode, useMemo, useState } from 'react';
import {
  Ban,
  ChevronDown,
  CircleCheck,
  CircleX,
  Clock,
  Download,
  EllipsisVertical,
  Forward,
  ImageIcon,
  Mail,
  Pencil,
  Reply,
  ReplyAll,
  Send,
  Star,
  Trash2,
} from '@/components/icons';
import { Chip, LoadFailure, Notice } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useAct } from './act';
import { Avatar, IconAction, ROOMY_NOTICE } from './bits';
import { useCompose } from './compose';
import { useMessage } from './data';
import { useDesk } from './desk';
import { Files } from './Files';
import { MessageFrame } from './MessageFrame';
import { nameOf, written } from './people';
import { isWelcome, setPreferences, usePreferences } from './preferences';
import { fullDate, when } from './when';

/** Why the server thinks so, for a person. Reasons that only repeat the verdict are left out. */
const REASONS: Record<string, string> = {
  forgedSender: 'The sender is forged.',
  blocked: 'You blocked this sender.',
  failedChecks: 'The sender could not be verified.',
  misleadingName: "The sender's name is another address than the real one.",
  misleadingLink: 'A link in it leads somewhere else than it says.',
  dangerousFile: 'It has a file that can do harm.',
  noSender: 'It does not say who sent it.',
  words: 'It reads like mail you marked as spam.',
};

/** One message of a conversation: a line while it is closed, the whole letter when it is open. */
export function MessageCard({
  about,
  isOpen,
  onToggle,
}: {
  about: MessageSummaryDto;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const { own } = useDesk();
  const { edit } = useCompose();
  const isMine = own.has(about.from.address.toLowerCase());
  const isDraft = about.sendState === 'draft';

  return (
    <article
      aria-label={isDraft ? 'Draft' : `From ${nameOf(about.from)}`}
      className="glass rounded-[calc(var(--radius)+2px)]"
    >
      <header className="relative flex items-center gap-3 px-3 py-2.5 sm:px-4">
        <Avatar person={about.from} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <button
              type="button"
              aria-expanded={isDraft ? undefined : isOpen}
              onClick={isDraft ? () => edit(about.id) : onToggle}
              className={cn(
                'min-w-0 cursor-pointer truncate text-left text-[13px] outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring',
                about.isRead ? 'font-medium' : 'font-semibold',
              )}
            >
              {isMine ? 'Me' : nameOf(about.from)}
            </button>
            {isOpen && about.from.name && !isMine ? (
              <span className="hidden min-w-0 truncate text-xs text-muted-foreground sm:inline">
                {about.from.address}
              </span>
            ) : null}
            {isDraft ? <Chip tone="warning">Draft</Chip> : null}
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {isOpen
              ? `to ${about.to.map((one) => (own.has(one.address) ? 'me' : nameOf(one))).join(', ')}`
              : about.snippet}
          </p>
        </div>
        <time
          dateTime={new Date(about.receivedAt).toISOString()}
          title={fullDate(about.receivedAt)}
          className="shrink-0 text-[11px] tabular-nums text-muted-foreground"
        >
          {when(about.receivedAt)}
        </time>
        {isDraft ? (
          <Pencil aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <CardActions about={about} isMine={isMine} isOpen={isOpen} />
        )}
      </header>
      {isOpen && !isDraft ? <Body about={about} /> : null}
    </article>
  );
}

function CardActions({
  about,
  isMine,
  isOpen,
}: {
  about: MessageSummaryDto;
  isMine: boolean;
  isOpen: boolean;
}) {
  const { answer } = useCompose();
  const { run } = useAct();
  const { open } = useDesk();
  const { id, from } = about;
  const block = useChange(
    (client) => client.post('/mail/senders', { sender: from.address, allow: false }),
    {
      refresh: ['/mail/senders'],
      done: `Mail from ${from.address} goes to spam from now on.`,
    },
  );
  const save = useChange((client) =>
    client.save(`/mail/messages/${id}/raw`, `${about.subject || 'message'}.eml`),
  );
  return (
    <div className="relative z-10 flex shrink-0 items-center">
      <IconAction
        label={about.isStarred ? 'Remove the star from this message' : 'Star this message'}
        size="icon-sm"
        aria-pressed={about.isStarred}
        onClick={() => run({ action: about.isStarred ? 'unstar' : 'star', messageIds: [id] })}
      >
        <Star className={about.isStarred ? 'text-warning' : 'text-muted-foreground/40'} />
      </IconAction>
      {isOpen ? (
        <IconAction
          label="Reply to this message"
          size="icon-sm"
          onClick={() => answer(id, 'reply')}
        >
          <Reply />
        </IconAction>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconAction label="More for this message" size="icon-sm">
            <EllipsisVertical />
          </IconAction>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={() => answer(id, 'reply')}>
            <Reply /> Reply
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => answer(id, 'replyAll')}>
            <ReplyAll /> Reply to all
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => answer(id, 'forward')}>
            <Forward /> Forward
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              run({ action: 'unread', messageIds: [id] });
              open(null);
            }}
          >
            <Mail /> Mark as unread
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => save.mutate()}>
            <Download /> Save the original
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run({ action: 'trash', messageIds: [id] })}>
            <Trash2 /> Move to the trash
          </DropdownMenuItem>
          {isMine ? null : (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem tone="danger" onSelect={() => block.mutate()}>
                <Ban /> <span className="truncate">Block {from.address}</span>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function Body({ about }: { about: MessageSummaryDto }) {
  const preferences = usePreferences();
  const [isAsked, setIsAsked] = useState(false);
  const { place } = useDesk();
  const isSpam = place.folder?.kind === 'spam';
  // Pictures in spam tell the sender that somebody reads here, whatever the usual choice is.
  const isPlainYes = isAsked || (!isSpam && preferences.images === 'always');
  const first = useMessage(about.id, isPlainYes);
  // Nor does a letter get them that only says it is from somebody whose pictures are welcome.
  const isForged = first.data?.senderCheck === 'fail';
  const hasImages =
    isPlainYes ||
    (!isSpam && !!first.data && !isForged && isWelcome(preferences, about.from.address));
  const message = useMessage(about.id, hasImages);
  const { data } = message;
  const letter = useMemo(() => data && { ...data, id: about.id }, [data, about.id]);

  if (message.error && !data) {
    return <LoadFailure message={wordsOf(message.error)} retry={() => void message.refetch()} />;
  }
  if (!data || !letter) {
    return (
      <div role="status" aria-label="Loading" className="space-y-2.5 px-4 pb-5 pt-1">
        <Skeleton className="h-3 w-11/12" />
        <Skeleton className="h-3 w-4/5" />
        <Skeleton className="h-3 w-3/5" />
      </div>
    );
  }
  return (
    <div className="space-y-3 px-3 pb-4 sm:px-4">
      <Addresses message={data} />
      <Sending about={about} message={data} />
      <Warnings message={data} isSpam={isSpam} />
      {data.hasRemoteImages && !hasImages ? (
        <Notice
          size="sm"
          className={ROOMY_NOTICE}
          icon={ImageIcon}
          action={
            <>
              <Button variant="soft" size="xs" onClick={() => setIsAsked(true)}>
                Show them
              </Button>
              {isSpam || isForged ? null : (
                <Button
                  variant="soft"
                  size="xs"
                  onClick={() =>
                    setPreferences({
                      imagesFrom: [...preferences.imagesFrom, about.from.address.toLowerCase()],
                    })
                  }
                >
                  Always from this sender
                </Button>
              )}
            </>
          }
        >
          Pictures from the internet are not loaded. They tell the sender that you read this.
        </Notice>
      ) : null}
      <MessageFrame
        title={`Letter from ${about.from.address}`}
        letter={letter}
        hasImages={hasImages}
      />
      <Files messageId={about.id} files={ownFiles(data)} />
    </div>
  );
}

/** The files that are not a picture in the text already. */
const ownFiles = ({ html, attachments }: MessageDto) =>
  attachments.filter(
    (file) => !(file.inline && file.contentId && html?.includes(`cid:${file.contentId}`)),
  );

/** Everybody the letter names, behind one press. */
function Addresses({ message }: { message: MessageDto }) {
  const [isOpen, setIsOpen] = useState(false);
  const { summary, cc, bcc, replyTo } = message;
  const lines: [string, Person[]][] = [
    ['From', [summary.from]],
    ['To', summary.to],
    ['Cc', cc],
    ['Bcc', bcc],
    ['Reply to', replyTo],
  ];
  return (
    <div className="text-xs">
      <Button
        variant="ghost"
        size="xs"
        aria-expanded={isOpen}
        className="-ml-2 text-muted-foreground"
        onClick={() => setIsOpen(!isOpen)}
      >
        Details <ChevronDown className={cn('transition-transform', isOpen && 'rotate-180')} />
      </Button>
      {isOpen ? (
        <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-xl bg-foreground/[0.03] p-3">
          {lines.map(([name, people]) =>
            people.length > 0 ? (
              <Line key={name} name={name}>
                {people.map(written).join(', ')}
              </Line>
            ) : null,
          )}
          <Line name="Date">{fullDate(summary.sentAt ?? summary.receivedAt)}</Line>
        </dl>
      ) : null}
    </div>
  );
}

const Line = ({ name, children }: { name: string; children: ReactNode }) => (
  <>
    <dt className="text-muted-foreground">{name}</dt>
    <dd className="select-text [overflow-wrap:anywhere]">{children}</dd>
  </>
);

function Warnings({ message, isSpam }: { message: MessageDto; isSpam: boolean }) {
  const reasons = message.summary.spamReasons.flatMap((reason) => REASONS[reason] ?? []);
  if (isSpam) {
    return (
      <Notice tone="warning" size="sm">
        This is in spam. {reasons.join(' ')}
      </Notice>
    );
  }
  if (message.senderCheck === 'fail') {
    return (
      <Notice tone="warning" size="sm">
        Nothing proves that this is from {message.summary.from.address}. Do not open its links or
        files unless you expected it.
      </Notice>
    );
  }
  return null;
}

const DELIVERIES: Record<string, { words: string; tone: 'neutral' | 'success' | 'destructive' }> = {
  waiting: { words: 'waits', tone: 'neutral' },
  sent: { words: 'sent', tone: 'neutral' },
  delayed: { words: 'is delayed', tone: 'neutral' },
  delivered: { words: 'delivered', tone: 'success' },
  bounced: { words: 'came back', tone: 'destructive' },
  complained: { words: 'marked as spam', tone: 'destructive' },
};

/** What becomes of a letter that was written here. */
function Sending({ about, message }: { about: MessageSummaryDto; message: MessageDto }) {
  const { edit } = useCompose();
  const { sendState, sendAt, sendProblem, id } = about;
  const cancel = useChange((client) => client.post(`/mail/drafts/${id}/cancel`), {
    refresh: ['/mail'],
    done: 'It is a draft again.',
  });
  if (sendState === null) return null;
  if (sendState === 'scheduled') {
    return (
      <Notice
        className={ROOMY_NOTICE}
        size="sm"
        tone="primary"
        icon={Clock}
        action={
          <Button
            variant="soft"
            size="xs"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            Do not send
          </Button>
        }
      >
        Goes out {sendAt ? dateTime(sendAt) : 'soon'}.
      </Notice>
    );
  }
  if (sendState === 'sending') {
    return (
      <Notice size="sm" tone="primary" icon={Send}>
        On its way out.
      </Notice>
    );
  }
  if (sendState === 'failed') {
    return (
      <Notice
        className={ROOMY_NOTICE}
        size="sm"
        tone="destructive"
        action={
          <Button variant="soft" size="xs" onClick={() => edit(id)}>
            Edit it
          </Button>
        }
      >
        It was not sent. {sendProblem}
      </Notice>
    );
  }
  const wrong = message.deliveries.filter(
    ({ state }) => DELIVERIES[state]?.tone === 'destructive' || state === 'delayed',
  );
  if (wrong.length > 0) {
    return (
      <Notice size="sm" tone="destructive" icon={CircleX}>
        <ul className="space-y-0.5">
          {wrong.map(({ address, state, detail }) => (
            <li key={address} className="[overflow-wrap:anywhere]">
              <span className="font-medium">{address}</span> {DELIVERIES[state]?.words}
              {detail ? `: ${detail}` : '.'}
            </li>
          ))}
        </ul>
      </Notice>
    );
  }
  const isThere =
    message.deliveries.length > 0 && message.deliveries.every(({ state }) => state === 'delivered');
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <CircleCheck className={cn('size-3', isThere && 'text-success')} />
      {isThere ? 'Delivered' : 'Sent'}
    </p>
  );
}

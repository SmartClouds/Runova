import { History, MessageSquare, MoreHorizontal, Pencil, SmilePlus, Trash2 } from 'lucide-react';
import { type ComponentProps, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SimpleTooltip } from '@/components/ui/tooltip';
import {
  activityActor,
  activityText,
  BOARD_LIMITS,
  type BoardActivity,
  type BoardPageOf,
  type CardComment,
  type CardStore,
  cardHref,
  decodeMentions,
  EVERYONE,
  encodeMentions,
  mentionAt,
  REACTIONS,
  suggestPeople,
  transport,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppTextarea } from '../fields';
import { dateTime, relativeTime, Shimmer } from '../ui';
import { CardMarkdown } from './CardText';
import { useConfirm } from './Confirm';
import { readers, useBoard } from './context';
import { Avatar } from './parts';
import { Section } from './Section';

/** When something was, with the exact time to hover. */
function When({ at }: { at: string }) {
  return (
    <SimpleTooltip label={dateTime(at)}>
      <time dateTime={at} className="whitespace-nowrap text-muted-foreground text-xs">
        {relativeTime(at)}
      </time>
    </SimpleTooltip>
  );
}

/** A field for a comment, with the people of the board behind an @. */
function CommentField({
  value,
  onChange,
  onSend,
  onCancel,
  ...props
}: {
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  onCancel: () => void;
} & Omit<ComponentProps<'textarea'>, 'value' | 'onChange'>) {
  const { content } = useBoard();
  const list = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [at, setAt] = useState(0);
  const [away, setAway] = useState(false);
  const mention = away ? null : mentionAt(value, caret);
  const people = mention
    ? suggestPeople([...readers(content), { userId: 0, displayName: EVERYONE }], mention.query)
    : [];
  const open = people.length > 0;
  const pick = (name: string) => {
    if (!mention) return;
    const before = `${value.slice(0, mention.from)}@${name} `;
    onChange(before + value.slice(caret));
    setAway(true);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(before.length, before.length);
    });
  };
  return (
    <div className="relative">
      <AppTextarea
        ref={field}
        role="combobox"
        aria-expanded={open}
        aria-controls={list}
        aria-autocomplete="list"
        aria-activedescendant={open ? `${list}-${at}` : undefined}
        value={value}
        maxLength={BOARD_LIMITS.comment}
        onChange={(event) => {
          onChange(event.target.value);
          setCaret(event.target.selectionStart);
          setAt(0);
          setAway(false);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onBlur={() => setAway(true)}
        onKeyDown={(event) => {
          if (open) {
            const moves: Record<string, number> = { ArrowDown: 1, ArrowUp: people.length - 1 };
            const move = moves[event.key];
            const picked = people[at];
            if (move !== undefined) {
              event.preventDefault();
              setAt((at + move) % people.length);
              return;
            }
            if ((event.key === 'Enter' || event.key === 'Tab') && picked) {
              event.preventDefault();
              pick(picked.displayName);
              return;
            }
          }
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) onSend();
          if (event.key === 'Escape') {
            event.stopPropagation();
            if (open) setAway(true);
            else onCancel();
          }
        }}
        {...props}
      />
      {open && (
        <div
          id={list}
          role="listbox"
          aria-label="People"
          className="absolute top-full left-2 z-30 mt-1 w-64 rounded-box border border-foreground/10 bg-popover p-1 shadow-[0_16px_48px_-12px_hsl(0_0%_0%/0.7)]"
        >
          {people.map((person, index) => (
            <div
              key={person.userId}
              id={`${list}-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={index === at}
              // Before the field loses the focus, which would close the list.
              onPointerDown={(event) => {
                event.preventDefault();
                pick(person.displayName);
              }}
              onPointerEnter={() => setAt(index)}
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded-inner px-2 py-1.5 text-sm',
                index === at && 'bg-accent',
              )}
            >
              {person.userId === 0 ? (
                <span className="grid size-6 place-items-center rounded-full bg-foreground/10 font-semibold text-xs">
                  @
                </span>
              ) : (
                <Avatar person={person} size="xs" />
              )}
              <span className="truncate">
                {person.userId === 0 ? 'Everyone on this card' : person.displayName}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function NewComment({ cardStore }: { cardStore: CardStore }) {
  const { content } = useBoard();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const send = async () => {
    const words = text.trim();
    if (!words) return;
    setText('');
    setOpen(false);
    const answer = await cardStore.addComment(encodeMentions(words, readers(content)));
    if (answer.ok) return;
    setText(words);
    setOpen(true);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <CommentField
        aria-label="New comment"
        placeholder="Write a comment. @ names someone."
        className={cn('resize-none [field-sizing:content]', open ? 'min-h-20' : 'min-h-10')}
        rows={1}
        value={text}
        onChange={setText}
        onFocus={() => setOpen(true)}
        onSend={() => void send()}
        onCancel={() => !text && setOpen(false)}
      />
      {open && (
        <div className="mt-2 flex items-center gap-2">
          <Button type="submit" size="sm" disabled={!text.trim()}>
            Comment
          </Button>
          <span className="ml-auto text-muted-foreground text-xs max-sm:hidden">
            Ctrl or ⌘ and Enter sends it
          </span>
        </div>
      )}
    </form>
  );
}

function Comment({
  comment,
  cardStore,
  writable,
}: {
  comment: CardComment;
  cardStore: CardStore;
  writable: boolean;
}) {
  const { content, me, manageable } = useBoard();
  const { ask, dialog } = useConfirm();
  const [draft, setDraft] = useState<string | null>(null);
  const name = comment.authorName ?? 'Deleted account';
  const mine = comment.authorId === me && comment.via === null;
  const nameOf = (id: number) =>
    content.people.find((person) => person.userId === id)?.displayName ?? 'Someone';
  const save = () => {
    const words = draft?.trim();
    setDraft(null);
    if (words && words !== decodeMentions(comment.text))
      void cardStore.editComment(comment.id, encodeMentions(words, readers(content)));
  };
  return (
    <li className="flex gap-3">
      {comment.via === 'rule' ? (
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/12 text-primary">
          <History className="size-3.5" aria-hidden />
        </span>
      ) : (
        <Avatar person={{ userId: comment.authorId ?? 0, displayName: name }} />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium text-sm">
            {comment.via === 'rule' ? `The rule "${name}"` : name}
          </span>
          <When at={comment.createdAt} />
          {comment.editedAt && <span className="text-muted-foreground text-xs">edited</span>}
        </div>
        {draft !== null ? (
          <form
            className="mt-1.5 space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <CommentField
              aria-label="Change the comment"
              className="[field-sizing:content]"
              value={draft}
              autoFocus
              onChange={setDraft}
              onSend={save}
              onCancel={() => setDraft(null)}
            />
            <div className="flex gap-2">
              <Button type="submit" size="sm">
                Save
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <CardMarkdown
            text={comment.text}
            className="mt-1 rounded-inner bg-foreground/[0.04] px-3 py-2"
          />
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {comment.reactions.map((reaction) => {
            const known = REACTIONS.find((each) => each.name === reaction.name);
            if (!known) return null;
            const on = reaction.userIds.includes(me);
            return (
              <SimpleTooltip key={reaction.name} label={reaction.userIds.map(nameOf).join(', ')}>
                <button
                  type="button"
                  aria-pressed={on}
                  aria-label={`${known.label}, ${reaction.userIds.length}`}
                  disabled={!writable}
                  onClick={() => void cardStore.react(comment.id, reaction.name, !on)}
                  className={cn(
                    'flex h-6 items-center gap-1 rounded-full px-2 text-xs tabular-nums ring-1 ring-inset transition-colors',
                    on
                      ? 'bg-primary/15 text-primary ring-primary/40'
                      : 'bg-foreground/[0.05] ring-foreground/10 hover:bg-foreground/[0.1]',
                  )}
                >
                  <span aria-hidden>{known.emoji}</span>
                  {reaction.userIds.length}
                </button>
              </SimpleTooltip>
            );
          })}
          {writable && (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="Add a reaction"
                className="grid size-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
              >
                <SmilePlus className="size-3.5" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="flex min-w-0">
                {REACTIONS.map((reaction) => (
                  <DropdownMenuItem
                    key={reaction.name}
                    aria-label={reaction.label}
                    className="px-2 text-base"
                    onSelect={() =>
                      void cardStore.react(
                        comment.id,
                        reaction.name,
                        !comment.reactions
                          .find((each) => each.name === reaction.name)
                          ?.userIds.includes(me),
                      )
                    }
                  >
                    {reaction.emoji}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {writable && (mine || manageable) && draft === null && (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={`Actions for the comment by ${name}`}
                className="grid size-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
              >
                <MoreHorizontal className="size-3.5" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {mine && (
                  <DropdownMenuItem
                    onSelect={() => setTimeout(() => setDraft(decodeMentions(comment.text)), 0)}
                  >
                    <Pencil aria-hidden />
                    Edit
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  danger
                  onSelect={async () => {
                    const yes = await ask({
                      title: 'Delete this comment?',
                      text: 'It goes for everyone, and this can not be undone.',
                      confirm: 'Delete it',
                      danger: true,
                    });
                    if (yes) void cardStore.deleteComment(comment.id);
                  }}
                >
                  <Trash2 aria-hidden />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      {dialog}
    </li>
  );
}

/** What was done, newest first: on one card, or on the whole board. */
export function ActivityFeed({
  path,
  revision,
  here = false,
  onCard,
}: {
  path: string;
  /** Read again when the board is past what was read. */
  revision: number;
  here?: boolean;
  onCard?: (cardId: number) => void;
}) {
  const { content } = useBoard();
  const [pages, setPages] = useState(1);
  const [items, setItems] = useState<BoardActivity[] | null>(null);
  const [more, setMore] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a later revision means there is more to read
  useEffect(() => {
    let wanted = true;
    void transport
      .request<BoardPageOf<BoardActivity>>(`${path}?page=1&pageSize=${Math.min(100, pages * 25)}`)
      .then((answer) => {
        if (!wanted || !answer.ok) return;
        setItems(answer.value.items);
        setMore(answer.value.totalItems > answer.value.items.length && pages < 4);
      });
    return () => {
      wanted = false;
    };
  }, [path, pages, revision]);
  if (!items) return <Shimmer lines={4} />;
  if (items.length === 0)
    return <p className="py-3 text-muted-foreground text-sm">Nothing has happened yet.</p>;
  return (
    <>
      <ul className="space-y-3">
        {items.map((entry) => {
          const name = activityActor(entry);
          const { cardId } = entry;
          const text = activityText(entry, here);
          return (
            <li key={entry.id} className="flex gap-3 text-sm">
              {entry.actorName && !entry.rule ? (
                <Avatar
                  person={{ userId: entry.actorId ?? 0, displayName: entry.actorName }}
                  size="xs"
                />
              ) : (
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-foreground/[0.07] text-muted-foreground">
                  <History className="size-3" aria-hidden />
                </span>
              )}
              <p className="min-w-0 flex-1 break-words leading-relaxed">
                <span className="font-medium">{name}</span>{' '}
                {onCard && cardId !== null && entry.action !== 'card-deleted' ? (
                  <a
                    href={cardHref(content.board.id, cardId)}
                    className="text-foreground/80 transition-colors hover:text-primary"
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                      event.preventDefault();
                      onCard(cardId);
                    }}
                  >
                    {text}
                  </a>
                ) : (
                  <span className="text-foreground/80">{text}</span>
                )}{' '}
                <When at={entry.at} />
              </p>
            </li>
          );
        })}
      </ul>
      {more && (
        <Button size="sm" variant="ghost" className="mt-3" onClick={() => setPages(pages + 1)}>
          Show older
        </Button>
      )}
    </>
  );
}

export function CardComments({
  comments,
  more,
  revision,
  cardStore,
  writable,
}: {
  comments: CardComment[];
  more: boolean;
  revision: number;
  cardStore: CardStore;
  writable: boolean;
}) {
  const [history, setHistory] = useState(false);
  return (
    <Section
      icon={history ? <History /> : <MessageSquare />}
      title={history ? 'Activity' : 'Comments'}
      action={
        <Button size="sm" variant="ghost" onClick={() => setHistory(!history)}>
          {history ? 'Show comments' : 'Show activity'}
        </Button>
      }
    >
      {history ? (
        <ActivityFeed path={`/cards/${cardStore.cardId}/activities`} revision={revision} here />
      ) : (
        <div className="space-y-4">
          {writable && <NewComment cardStore={cardStore} />}
          {comments.length === 0 && !writable && (
            <p className="text-muted-foreground text-sm">No comments yet.</p>
          )}
          <ul className="space-y-4">
            {comments.map((comment) => (
              <Comment
                key={comment.id}
                comment={comment}
                cardStore={cardStore}
                writable={writable}
              />
            ))}
          </ul>
          {more && (
            <Button size="sm" variant="ghost" onClick={() => void cardStore.loadMoreComments()}>
              Show older comments
            </Button>
          )}
        </div>
      )}
    </Section>
  );
}

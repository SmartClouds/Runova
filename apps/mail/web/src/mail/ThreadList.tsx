import { More, type ThreadDto, wordsOf } from '@runova/mail-ui';
import { type MouseEvent, memo, type ReactNode, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Archive,
  Inbox,
  Mail,
  MailOpen,
  Menu,
  Paperclip,
  Search,
  Star,
  Trash2,
} from '@/components/icons';
import { Chip, EmptyState, FilterChip, LoadFailure } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { Avatar, IconAction, LabelChip } from './bits';
import type { useThreads } from './data';
import { canIn, readAction, useDesk } from './desk';
import { EmptyFolder } from './EmptyFolder';
import { nameOf, whoIsIn } from './people';
import { DRAGGED } from './Sidebar';
import { type OpenMenu, ThreadActions } from './ThreadActions';
import { fullDate, when } from './when';

const STATES: Record<string, { words: string; tone: 'destructive' | 'warning' | 'primary' }> = {
  draft: { words: 'Draft', tone: 'warning' },
  scheduled: { words: 'Goes out later', tone: 'primary' },
  sending: { words: 'Sending', tone: 'primary' },
  failed: { words: 'Not sent', tone: 'destructive' },
};

/** The conversations of a place: choosing some, what is done to them, and the next ones further down. */
export function ThreadList({
  list,
  selected,
  cursor,
  menu,
  onMenu,
  onSelect,
  onPlaces,
}: {
  list: ReturnType<typeof useThreads>;
  selected: ReadonlySet<string>;
  /** The one the keys are at. */
  cursor: string | null;
  menu: OpenMenu;
  onMenu: (menu: OpenMenu) => void;
  onSelect: (threadIds: string[], isOn: boolean, upTo?: string) => void;
  /** Opens the drawer with the places, where there is no room for them. */
  onPlaces: () => void;
}) {
  const { place } = useDesk();
  const [params, setParams] = useSearchParams();
  const isUnreadOnly = params.get('view') === 'unread';
  const threads = list.isOld ? undefined : list.data;
  const chosen = (threads ?? []).filter((thread) => selected.has(thread.id));
  const isAll = chosen.length > 0 && chosen.length === threads?.length;
  const mayFilter = canIn(place).mark && place.kind !== 'starred' && place.kind !== 'search';

  return (
    <section aria-label={place.title} className="flex h-full min-h-0 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 pl-3 pr-2">
        {chosen.length > 0 ? (
          <>
            <Checkbox
              aria-label="Choose all"
              checked={isAll ? true : 'indeterminate'}
              onCheckedChange={() =>
                onSelect(
                  (threads ?? []).map((one) => one.id),
                  !isAll,
                )
              }
            />
            <span className="shrink-0 text-xs font-medium tabular-nums">
              {chosen.length} chosen
            </span>
            <div className="ml-auto min-w-0 overflow-x-auto [scrollbar-width:none]">
              <ThreadActions
                threads={chosen}
                menu={menu}
                onMenu={onMenu}
                onDone={() =>
                  onSelect(
                    chosen.map((one) => one.id),
                    false,
                  )
                }
              />
            </div>
          </>
        ) : (
          <>
            <IconAction label="Folders and labels" className="md:hidden" onClick={onPlaces}>
              <Menu />
            </IconAction>
            <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">{place.title}</h1>
            {mayFilter ? (
              <FilterChip
                active={isUnreadOnly}
                onClick={() => setParams(isUnreadOnly ? {} : { view: 'unread' })}
              >
                Unread
              </FilterChip>
            ) : null}
            {canIn(place).back && threads && threads.length > 0 ? <EmptyFolder /> : null}
          </>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-3">
        <Content
          list={list}
          threads={threads}
          selected={selected}
          cursor={cursor}
          isUnreadOnly={isUnreadOnly}
          onSelect={onSelect}
          onAll={() => setParams({})}
        />
      </div>
    </section>
  );
}

function Content({
  list,
  threads,
  selected,
  cursor,
  isUnreadOnly,
  onSelect,
  onAll,
}: Pick<Parameters<typeof ThreadList>[0], 'list' | 'selected' | 'cursor' | 'onSelect'> & {
  threads: ThreadDto[] | undefined;
  isUnreadOnly: boolean;
  onAll: () => void;
}) {
  const { place, openId } = useDesk();
  if (!threads && list.error)
    return <LoadFailure message={wordsOf(list.error)} retry={() => void list.refetch()} />;
  if (!threads) return <Shimmer />;
  if (threads.length === 0) {
    return isUnreadOnly ? (
      <EmptyState
        icon={MailOpen}
        title="Everything is read"
        action={
          <Button variant="soft" size="sm" onClick={onAll}>
            Show all
          </Button>
        }
      />
    ) : (
      <Nothing kind={place.kind === 'folder' ? (place.folder?.kind ?? '') : place.kind} />
    );
  }
  return (
    <>
      <ul aria-label="Conversations" className="space-y-0.5">
        {threads.map((thread) => (
          <Row
            key={thread.id}
            thread={thread}
            isOpen={thread.id === openId}
            isSelected={selected.has(thread.id)}
            isAtCursor={thread.id === cursor}
            dragged={selected.has(thread.id) ? selected : null}
            onSelect={onSelect}
          />
        ))}
      </ul>
      {list.more ? <Further onNear={list.more} isLoading={list.isLoadingMore} /> : null}
    </>
  );
}

const EMPTY: Record<string, [title: string, words: string]> = {
  inbox: ['Your inbox is empty', 'New mail appears here by itself.'],
  drafts: ['No drafts', 'What you start to write is kept here until you send it.'],
  sent: ['Nothing sent yet', 'Mail you send is kept here.'],
  archive: ['Nothing archived', 'Archive what you are done with, and it stays findable.'],
  spam: ['No spam', 'Mail that looks like spam goes here.'],
  trash: ['The trash is empty', 'Mail you throw away stays here until you delete it.'],
  starred: ['No starred mail', 'Star what you want to come back to.'],
  search: ['Nothing found', 'Try fewer words, or look at what the search understands.'],
};

function Nothing({ kind }: { kind: string }) {
  const [title, words] = EMPTY[kind] ?? ['Nothing here yet', 'Move or drag mail here to sort it.'];
  return (
    <EmptyState
      icon={kind === 'search' ? Search : kind === 'starred' ? Star : Inbox}
      title={title}
      description={words}
    />
  );
}

/** The next page comes when somebody gets near the end, and by a press where nothing tells that. */
function Further({ onNear, isLoading }: { onNear: () => void; isLoading: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!end.current || isLoading || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) onNear();
      },
      { rootMargin: '400px' },
    );
    watch.observe(end.current);
    return () => watch.disconnect();
  }, [onNear, isLoading]);
  return (
    <div ref={end} className="pt-3">
      <More onClick={onNear} busy={isLoading} />
    </div>
  );
}

function Shimmer() {
  return (
    <div role="status" aria-label="Loading" className="space-y-0.5">
      {Array.from({ length: 8 }, (_, row) => (
        <div key={row} className="flex gap-3 px-2.5 py-3">
          <Skeleton className="size-9 rounded-full" />
          <div className="flex-1 space-y-2 pt-0.5">
            <Skeleton className="h-3 w-2/5" />
            <Skeleton className="h-3 w-4/5" />
            <Skeleton className="h-2.5 w-3/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

const Row = memo(function Row({
  thread,
  isOpen,
  isSelected,
  isAtCursor,
  dragged,
  onSelect,
}: {
  thread: ThreadDto;
  isOpen: boolean;
  isSelected: boolean;
  isAtCursor: boolean;
  /** Everything that goes along when this one is dragged. */
  dragged: ReadonlySet<string> | null;
  onSelect: (threadIds: string[], isOn: boolean, upTo?: string) => void;
}) {
  const { box, place, own, open, act } = useDesk();
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (isAtCursor) row.current?.scrollIntoView({ block: 'nearest' });
  }, [isAtCursor]);

  const isUnread = thread.unread > 0;
  const isWritten = place.folder?.kind === 'sent' || place.folder?.kind === 'drafts';
  const [first = { name: null, address: '' }] = isWritten ? thread.to : thread.people;
  const who = isWritten
    ? `To: ${thread.to.map(nameOf).join(', ') || '(nobody yet)'}`
    : whoIsIn(thread.people, own);
  const state = STATES[thread.sendState ?? ''];
  const labels = box.labels.filter((label) => thread.labelIds.includes(label.id));
  const subject = thread.subject || '(no subject)';
  const can = canIn(place);

  const choose = (event: MouseEvent) =>
    onSelect([thread.id], !isSelected, event.shiftKey ? thread.id : undefined);

  return (
    <li
      ref={row}
      draggable
      onDragStart={(event) => {
        const ids = dragged ? [...dragged] : [thread.id];
        event.dataTransfer.setData(DRAGGED, JSON.stringify(ids));
        event.dataTransfer.effectAllowed = 'move';
      }}
      className={cn(
        'group/row relative flex gap-3 rounded-xl px-2.5 py-2.5 transition-colors [contain-intrinsic-size:auto_76px] [content-visibility:auto]',
        isOpen ? 'bg-primary/12' : isSelected ? 'bg-primary/8' : 'hover:bg-foreground/[0.04]',
        isAtCursor && 'ring-1 ring-inset ring-primary/40',
      )}
    >
      {/* The letter of the person turns into the box that chooses the conversation. */}
      <div className="relative size-9 shrink-0">
        <Avatar
          person={first}
          className={cn(
            'transition-opacity group-hover/row:opacity-0 group-focus-within/row:opacity-0',
            isSelected && 'opacity-0',
          )}
        />
        <Checkbox
          aria-label={`Choose ${subject}`}
          checked={isSelected}
          onClick={choose}
          className={cn(
            'absolute inset-0 z-10 m-auto opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100',
            isSelected && 'opacity-100',
          )}
        />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span
            className={cn(
              'min-w-0 truncate text-[13px]',
              isUnread ? 'font-semibold' : 'text-foreground/85',
            )}
          >
            {who}
          </span>
          {thread.count > 1 ? (
            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
              {thread.count}
            </span>
          ) : null}
          <time
            dateTime={new Date(thread.receivedAt).toISOString()}
            title={fullDate(thread.receivedAt)}
            className={cn(
              'ml-auto shrink-0 text-[11px] tabular-nums',
              isUnread ? 'font-semibold text-primary' : 'text-muted-foreground',
            )}
          >
            {when(thread.receivedAt)}
          </time>
        </div>
        <button
          type="button"
          onClick={() => open(thread.id)}
          aria-current={isOpen ? true : undefined}
          className={cn(
            'block w-full cursor-pointer truncate pr-10 text-left text-[13px] outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring',
            isUnread ? 'font-semibold' : 'text-foreground/85',
          )}
        >
          {isUnread ? <span className="sr-only">Unread: </span> : null}
          {subject}
        </button>
        <p className="truncate pr-10 text-xs text-muted-foreground">{thread.snippet || ' '}</p>
        {state || labels.length > 0 ? (
          <div className="mt-1 flex min-w-0 flex-wrap gap-1">
            {state ? <Chip tone={state.tone}>{state.words}</Chip> : null}
            {labels.map((label) => (
              <LabelChip key={label.id} label={label} />
            ))}
          </div>
        ) : null}
      </div>
      <Marks>
        {thread.hasAttachments ? (
          <Paperclip
            aria-label="Has files"
            className="size-3 text-muted-foreground group-hover/row:hidden"
          />
        ) : null}
        <Quick className="hidden group-hover/row:flex">
          {can.archive ? (
            <IconAction label="Archive" size="icon-xs" onClick={() => act('archive', [thread.id])}>
              <Archive />
            </IconAction>
          ) : null}
          {can.trash ? (
            <IconAction
              label="Move to the trash"
              size="icon-xs"
              onClick={() => act('trash', [thread.id])}
            >
              <Trash2 />
            </IconAction>
          ) : null}
          {can.mark ? (
            <IconAction
              label={isUnread ? 'Mark as read' : 'Mark as unread'}
              size="icon-xs"
              onClick={() => act(readAction([thread]), [thread.id])}
            >
              {isUnread ? <MailOpen /> : <Mail />}
            </IconAction>
          ) : null}
        </Quick>
        {can.mark ? (
          <IconAction
            label={thread.isStarred ? 'Remove the star' : 'Star'}
            size="icon-xs"
            aria-pressed={thread.isStarred}
            onClick={() => act(thread.isStarred ? 'unstar' : 'star', [thread.id])}
          >
            <Star className={cn(thread.isStarred ? 'text-warning' : 'text-muted-foreground/35')} />
          </IconAction>
        ) : null}
      </Marks>
    </li>
  );
});

const Marks = ({ children }: { children: ReactNode }) => (
  <div className="absolute right-1.5 top-7.5 z-10 flex items-center gap-1 rounded-full">
    {children}
  </div>
);

const Quick = ({ className, children }: { className: string; children: ReactNode }) => (
  <div className={cn('items-center rounded-full bg-background/90 shadow-sm', className)}>
    {children}
  </div>
);

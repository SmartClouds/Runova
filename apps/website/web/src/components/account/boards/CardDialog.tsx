import {
  Archive,
  ArrowLeftRight,
  CalendarClock,
  Check,
  CircleOff,
  Copy,
  Eye,
  EyeOff,
  Image,
  Link2,
  ListChecks,
  MapPin,
  MoreHorizontal,
  Paperclip,
  Repeat,
  RotateCcw,
  SlidersHorizontal,
  Tag,
  ThumbsUp,
  Trash2,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toast } from '@/components/ui/toast';
import {
  BOARD_LIMITS,
  type BoardCard,
  type CardContent,
  type CardRelation,
  type CardState,
  CardStore,
  cardHref,
  inOrder,
  labelColor,
  previewUrl,
  problemText,
  REMINDERS,
  transport,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppCheckbox, AppInput } from '../fields';
import { EmptyState, LoadFailure, relativeTime, Shimmer } from '../ui';
import { CardChecklists } from './CardChecklists';
import { CardComments } from './CardComments';
import { CardFields } from './CardFields';
import { AttachForm, CardFiles, FileDrop, useUploads } from './CardFiles';
import {
  CoverPicker,
  DatesForm,
  PeoplePicker,
  PlaceForm,
  RelateForm,
  repeatText,
} from './CardPickers';
import { CardDescription, CardTitle, ConflictChoice } from './CardText';
import { useConfirm } from './Confirm';
import { useBoard } from './context';
import { LabelList } from './Labels';
import { Avatar, DueChip, LabelChip, PartLabel, useNow } from './parts';
import { Section } from './Section';

/** One card, open over its board (E141). */
export function CardDialog({ cardId, onClose }: { cardId: number; onClose: () => void }) {
  const { store, me } = useBoard();
  const cardStore = useMemo(
    () =>
      new CardStore(cardId, transport, {
        me,
        refused: (problem) => toast(problemText(problem), { tone: 'problem' }),
        changed: () => void store.refresh(),
      }),
    [cardId, me, store],
  );
  const state = useSyncExternalStore(cardStore.subscribe, cardStore.getState);
  useEffect(() => {
    void cardStore.load();
  }, [cardStore]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        side="page"
        // The first control would be "close". Reading starts at the top, with the card's own name.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        tabIndex={-1}
      >
        {state.content ? (
          <OpenCard cardStore={cardStore} state={state} content={state.content} onClose={onClose} />
        ) : (
          <div className="p-5 pt-3">
            <div className="flex items-center justify-between">
              <DialogTitle className={cn(state.phase === 'loading' && 'sr-only')}>
                {state.phase === 'loading' ? 'Loading the card…' : 'Card'}
              </DialogTitle>
              <DialogClose className="ml-auto" />
            </div>
            {state.phase === 'loading' ? (
              <Shimmer lines={5} />
            ) : state.phase === 'failed' && state.problem ? (
              <LoadFailure problem={state.problem} retry={() => void cardStore.load()} />
            ) : (
              <EmptyState icon={<CircleOff />} title="This card is gone">
                It was deleted, or it moved to a board you can not open.
              </EmptyState>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A row of the card's side, opening a popover. */
function Picker({
  icon,
  label,
  title = label,
  children,
}: {
  icon: ReactNode;
  label: string;
  title?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={SIDE_BUTTON}>
        {icon}
        {label}
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={title} className="w-80">
        <p className="mb-2.5 font-semibold text-sm">{title}</p>
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}

const SIDE_BUTTON =
  'flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-foreground/[0.06] px-3 font-medium text-[0.8rem] leading-none transition-colors duration-[120ms] hover:bg-foreground/[0.12] data-[state=open]:bg-foreground/[0.14] md:w-full [&_svg]:size-3.5 [&_svg]:text-muted-foreground';

function SideButton({
  icon,
  children,
  onClick,
  pressed,
}: {
  icon: ReactNode;
  children: ReactNode;
  onClick: () => void;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(SIDE_BUTTON, pressed && 'text-primary [&_svg]:text-primary')}
    >
      {icon}
      {children}
    </button>
  );
}

function LocationForm({ card, onDone }: { card: BoardCard; onDone: () => void }) {
  const { store } = useBoard();
  const id = useId();
  const [text, setText] = useState(card.location ?? '');
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void store.patchCard(card.id, { location: text.trim() || null });
        onDone();
      }}
    >
      <div>
        <PartLabel htmlFor={id}>Address or place</PartLabel>
        <AppInput
          id={id}
          value={text}
          maxLength={BOARD_LIMITS.location}
          onChange={(event) => setText(event.target.value)}
          autoFocus
        />
      </div>
      <Button type="submit" size="sm">
        Save
      </Button>
    </form>
  );
}

const RELATION_WORDS: Record<CardRelation['kind'], string> = {
  relates: 'Belongs together with',
  blocks: 'Has to be done before',
  'blocked-by': 'Waits for',
};

function Relations({
  relations,
  cardStore,
  writable,
}: {
  relations: CardRelation[];
  cardStore: CardStore;
  writable: boolean;
}) {
  const { content, openCard } = useBoard();
  if (relations.length === 0) return null;
  const order: CardRelation['kind'][] = ['blocked-by', 'blocks', 'relates'];
  return (
    <Section icon={<Link2 />} title="Linked cards">
      {order.map((kind) => {
        const of = relations.filter((relation) => relation.kind === kind);
        if (of.length === 0) return null;
        return (
          <div key={kind} className="mb-2 last:mb-0">
            <PartLabel>{RELATION_WORDS[kind]}</PartLabel>
            <ul className="space-y-1.5">
              {of.map((relation) => (
                <li
                  key={relation.cardId}
                  className="flex items-center gap-2 rounded-inner bg-foreground/[0.03] py-1.5 pr-1.5 pl-3 ring-1 ring-foreground/[0.07] ring-inset"
                >
                  <a
                    href={cardHref(relation.boardId, relation.cardId)}
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                      if (relation.boardId !== content.board.id) return;
                      event.preventDefault();
                      openCard(relation.cardId);
                    }}
                    className="min-w-0 flex-1 transition-colors hover:text-primary"
                  >
                    <span className="flex items-center gap-1.5 text-sm">
                      {relation.completedAt && (
                        <Check className="size-3.5 shrink-0 text-success" aria-hidden />
                      )}
                      <span className="truncate">{relation.title}</span>
                    </span>
                    <span className="block truncate text-muted-foreground text-xs">
                      #{relation.number} in {relation.listName}
                      {relation.boardId !== content.board.id && ` on ${relation.boardName}`}
                      {relation.archivedAt && ', archived'}
                      {relation.completedAt && <span className="sr-only">, done</span>}
                    </span>
                  </a>
                  {writable && (
                    <button
                      type="button"
                      aria-label={`Unlink ${relation.title}`}
                      onClick={() => void cardStore.unrelate(relation.cardId)}
                      className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
                    >
                      <X className="size-3.5" aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </Section>
  );
}

function OpenCard({
  cardStore,
  state,
  content,
  onClose,
}: {
  cardStore: CardStore;
  state: CardState;
  content: CardContent;
  onClose: () => void;
}) {
  const board = useBoard();
  const { store, me } = board;
  const { detail, comments, moreComments } = content;
  const onBoard = board.content.cards.find((each) => each.id === cardStore.cardId);
  // The board's copy has what was changed a moment ago. An archived card is only here.
  const card = onBoard ?? detail.card;
  const elsewhere = detail.card.boardId !== board.content.board.id;
  const archived = card.archivedAt !== null;
  const writable = board.writable && !elsewhere;
  const now = useNow();
  const { ask, dialog } = useConfirm();
  const { sending, send } = useUploads(cardStore);
  const completeId = useId();

  // Someone changed the card, or a rule did: what is not on its face has to be read again.
  const revision = onBoard?.revision ?? 0;
  const known = detail.card.revision;
  useEffect(() => {
    if (revision > known) void cardStore.load();
  }, [revision, known, cardStore]);

  const reread = useCallback(
    (answer: Promise<unknown>) => void answer.then(() => cardStore.load()),
    [cardStore],
  );
  const list = board.content.lists.find((each) => each.id === card.listId);
  const labels = inOrder(board.content.labels).filter((label) => card.labelIds.includes(label.id));
  const people = card.memberIds.flatMap(
    (id) => board.content.people.find((person) => person.userId === id) ?? [],
  );
  const votes = detail.voterIds;
  const voted = votes.includes(me);
  const buttons = board.content.buttons.filter((button) => button.trigger === 'card-button');
  const reminder = REMINDERS.find((each) => each.minutes === detail.remindMinutes);

  const archive = () => {
    onClose();
    void store.patchCard(card.id, { archived: true });
    toast(`"${card.title}" is archived.`, {
      action: { label: 'Undo', run: () => void store.patchCard(card.id, { archived: false }) },
    });
  };
  const remove = async () => {
    const yes = await ask({
      title: `Delete "${card.title}"?`,
      text: 'Its comments, checklists and files go with it. This can not be undone.',
      confirm: 'Delete it',
      danger: true,
    });
    if (!yes) return;
    const answer = await store.deleteCard(card.id);
    if (answer.ok) onClose();
  };
  const press = async (id: number, name: string) => {
    const answer = await store.press(id, card.id);
    if (!answer.ok) return;
    const { problem } = answer.value;
    toast(problem ?? `"${name}" ran.`, { tone: problem ? 'problem' : 'done' });
    void cardStore.load();
  };

  return (
    <FileDrop
      disabled={!writable || archived}
      onFiles={(files) => void send(files)}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="absolute top-2.5 right-2.5 z-10 flex gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="More for this card"
            className="grid size-9 place-items-center rounded-full bg-card/80 text-muted-foreground transition-colors hover:bg-foreground/[0.1] hover:text-foreground"
          >
            <MoreHorizontal className="size-4" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() => {
                void navigator.clipboard
                  .writeText(`${window.location.origin}${cardHref(card.boardId, card.id)}`)
                  .then(() => toast('The link is on your clipboard.'));
              }}
            >
              <Link2 aria-hidden />
              Copy the link
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void cardStore.watch(!detail.watching)}>
              {detail.watching ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
              {detail.watching ? 'Stop watching' : 'Watch this card'}
            </DropdownMenuItem>
            {writable && !archived && (
              <>
                <DropdownMenuItem
                  onSelect={() =>
                    reread(store.patchCard(card.id, { isTemplate: !card.isTemplate }))
                  }
                >
                  <Copy aria-hidden />
                  {card.isTemplate ? 'Make it a plain card' : 'Make it a template'}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={archive}>
                  <Archive aria-hidden />
                  Archive
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <DialogClose className="bg-card/80" />
      </div>
      <div className="board-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {card.coverFileId !== null ? (
          <img
            src={previewUrl(card.coverFileId)}
            alt=""
            className="h-40 w-full bg-foreground/[0.05] object-cover sm:h-52"
          />
        ) : (
          card.coverColor && (
            <div
              aria-hidden
              className="h-16"
              style={{ backgroundColor: labelColor(card.coverColor).solid }}
            />
          )
        )}
        <div
          className={cn(
            'px-4 pt-4 sm:px-6 sm:pt-5',
            !card.coverColor && card.coverFileId === null && 'pr-24 sm:pr-28',
          )}
        >
          <DialogTitle asChild>
            <div>
              <CardTitle
                title={detail.card.title}
                version={detail.version}
                cardStore={cardStore}
                writable={writable}
              />
            </div>
          </DialogTitle>
          <p className="mt-0.5 text-muted-foreground text-sm">
            #{card.number} in{' '}
            <span className="font-medium text-foreground/85">
              {list?.name ?? 'an archived list'}
            </span>
            {detail.createdByName && `, made by ${detail.createdByName}`}{' '}
            {relativeTime(card.createdAt)}
          </p>
        </div>

        {elsewhere && (
          <p className="mx-4 mt-3 rounded-inner bg-severity-info/10 p-3 text-sm sm:mx-6">
            This card is on another board now.{' '}
            <a className="link" href={cardHref(detail.card.boardId, card.id)}>
              Open it there
            </a>
          </p>
        )}
        {archived && (
          <div className="mx-4 mt-3 flex flex-wrap items-center gap-2 rounded-inner bg-foreground/[0.05] p-3 text-sm sm:mx-6">
            <Archive className="size-4 text-muted-foreground" aria-hidden />
            <p className="min-w-0 flex-1">This card is archived.</p>
            {writable && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => reread(store.patchCard(card.id, { archived: false }))}
                >
                  <RotateCcw aria-hidden />
                  Back to the board
                </Button>
                <Button size="sm" variant="destructive" onClick={() => void remove()}>
                  <Trash2 aria-hidden />
                  Delete
                </Button>
              </>
            )}
          </div>
        )}

        <div className="grid gap-x-6 gap-y-5 px-4 pt-4 pb-6 sm:px-6 md:grid-cols-[minmax(0,1fr)_11.5rem]">
          {writable && !archived && (
            <aside
              aria-label="Add to the card"
              className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] sm:-mx-6 sm:px-6 md:order-last md:mx-0 md:flex-col md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden"
            >
              <SideButton
                icon={<Users />}
                pressed={card.memberIds.includes(me)}
                onClick={() => void store.setCardMember(card.id, me, !card.memberIds.includes(me))}
              >
                {card.memberIds.includes(me) ? 'You are on it' : 'Join'}
              </SideButton>
              <Picker icon={<Users />} label="People" title="People on the card">
                {() => (
                  <PeoplePicker
                    picked={card.memberIds}
                    onPick={(userId, on) => void store.setCardMember(card.id, userId, on)}
                  />
                )}
              </Picker>
              <Picker icon={<Tag />} label="Labels">
                {() => (
                  <LabelList
                    picked={card.labelIds}
                    onPick={(labelId, on) => void store.setLabel(card.id, labelId, on)}
                  />
                )}
              </Picker>
              <Picker icon={<CalendarClock />} label="Dates">
                {(close) => (
                  <DatesForm card={card} detail={detail} cardStore={cardStore} onDone={close} />
                )}
              </Picker>
              <Picker icon={<ListChecks />} label="Checklist" title="New checklist">
                {(close) => <NewChecklist cardStore={cardStore} onDone={close} />}
              </Picker>
              <Picker icon={<Paperclip />} label="File or link" title="Add a file or a link">
                {(close) => (
                  <AttachForm
                    cardStore={cardStore}
                    onFiles={(files) => void send(files)}
                    onDone={close}
                  />
                )}
              </Picker>
              <Picker icon={<Image />} label="Cover">
                {() => <CoverPicker card={card} detail={detail} />}
              </Picker>
              <Picker icon={<Link2 />} label="Linked card" title="Link another card">
                {(close) => <RelateForm cardStore={cardStore} onDone={close} />}
              </Picker>
              <Picker icon={<MapPin />} label="Place">
                {(close) => <LocationForm card={card} onDone={close} />}
              </Picker>
              <span aria-hidden className="my-1.5 hidden h-px bg-foreground/[0.08] md:block" />
              {card.isTemplate ? null : (
                <Picker icon={<ArrowLeftRight />} label="Move" title="Move the card">
                  {(close) => (
                    <PlaceForm
                      card={card}
                      mode="move"
                      onDone={(left) => {
                        close();
                        if (left) onClose();
                      }}
                    />
                  )}
                </Picker>
              )}
              <Picker
                icon={<Copy />}
                label={card.isTemplate ? 'New card from it' : 'Copy'}
                title={card.isTemplate ? 'Make a card from this template' : 'Copy the card'}
              >
                {(close) => <PlaceForm card={card} mode="copy" onDone={close} />}
              </Picker>
              <SideButton
                icon={<ThumbsUp />}
                pressed={voted}
                onClick={() => void cardStore.vote(!voted)}
              >
                {voted ? 'You voted' : 'Vote'}
                {votes.length > 0 && (
                  <span className="ml-auto text-muted-foreground tabular-nums">{votes.length}</span>
                )}
              </SideButton>
              <SideButton icon={<Archive />} onClick={archive}>
                Archive
              </SideButton>
              {buttons.length > 0 && (
                <span aria-hidden className="my-1.5 hidden h-px bg-foreground/[0.08] md:block" />
              )}
              {buttons.map((button) => (
                <SideButton
                  key={button.id}
                  icon={<Zap />}
                  onClick={() => void press(button.id, button.name)}
                >
                  <span className="truncate">{button.name}</span>
                </SideButton>
              ))}
            </aside>
          )}

          <div className="min-w-0 space-y-6">
            {state.conflict && <ConflictChoice conflict={state.conflict} cardStore={cardStore} />}
            <div className="flex flex-wrap items-start gap-x-6 gap-y-3 empty:hidden">
              {people.length > 0 && (
                <div>
                  <PartLabel>People</PartLabel>
                  <ul className="flex flex-wrap gap-1.5">
                    {people.map((person) => (
                      <li
                        key={person.userId}
                        className="flex items-center gap-1.5 rounded-full bg-foreground/[0.06] py-0.5 pr-2.5 pl-0.5 text-sm"
                      >
                        <Avatar person={person} size="xs" />
                        {person.displayName}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {labels.length > 0 && (
                <div>
                  <PartLabel>Labels</PartLabel>
                  <ul className="flex flex-wrap gap-1.5">
                    {labels.map((label) => (
                      <li key={label.id}>
                        <LabelChip label={label} size="md" />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {(card.dueAt || card.startAt) && (
                <div>
                  <PartLabel>{card.dueAt ? 'Due' : 'Dates'}</PartLabel>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {card.dueAt && writable && !archived && (
                      <label htmlFor={completeId} className="flex items-center gap-2">
                        <AppCheckbox
                          id={completeId}
                          checked={card.completedAt !== null}
                          onChange={(event) =>
                            reread(store.completeCard(card.id, event.target.checked))
                          }
                        />
                        <span className="sr-only">Done</span>
                      </label>
                    )}
                    <DueChip card={card} now={now} time className="text-sm" />
                    {detail.repeat && (
                      <span className="flex items-center gap-1 text-muted-foreground text-xs">
                        <Repeat className="size-3.5" aria-hidden />
                        {repeatText(detail.repeat)}
                      </span>
                    )}
                    {reminder && (
                      <span className="text-muted-foreground text-xs">
                        Reminder: {reminder.label.toLowerCase()}
                      </span>
                    )}
                  </div>
                </div>
              )}
              {card.location && (
                <div>
                  <PartLabel>Place</PartLabel>
                  <a
                    href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(card.location)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 text-sm transition-colors hover:text-primary"
                  >
                    <MapPin className="size-3.5 text-muted-foreground" aria-hidden />
                    {card.location}
                    <span className="sr-only">, see it on a map in a new tab</span>
                  </a>
                </div>
              )}
            </div>
            <CardDescription
              key={`${cardStore.cardId}`}
              description={detail.description}
              version={detail.version}
              cardStore={cardStore}
              writable={writable && !archived}
            />
            {board.content.fields.length > 0 && (
              <Section icon={<SlidersHorizontal />} title="Fields">
                <CardFields card={card} writable={writable && !archived} />
              </Section>
            )}
            <CardChecklists
              checklists={detail.checklists}
              cardStore={cardStore}
              writable={writable && !archived}
            />
            <CardFiles
              files={detail.attachments}
              sending={sending}
              card={card}
              cardStore={cardStore}
              writable={writable && !archived}
            />
            <Relations
              relations={detail.relations}
              cardStore={cardStore}
              writable={writable && !archived}
            />
            <CardComments
              comments={comments}
              more={moreComments}
              revision={revision}
              cardStore={cardStore}
              writable={writable && !archived}
            />
          </div>
        </div>
      </div>
      {dialog}
    </FileDrop>
  );
}

function NewChecklist({ cardStore, onDone }: { cardStore: CardStore; onDone: () => void }) {
  const id = useId();
  const [name, setName] = useState('Checklist');
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) return;
        void cardStore.addChecklist(name.trim());
        onDone();
      }}
    >
      <div>
        <PartLabel htmlFor={id}>Name</PartLabel>
        <AppInput
          id={id}
          value={name}
          maxLength={BOARD_LIMITS.checklistName}
          autoFocus
          onFocus={(event) => event.target.select()}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <Button type="submit" size="sm" disabled={!name.trim()}>
        Add it
      </Button>
    </form>
  );
}

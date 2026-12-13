import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
  draggable,
  dropTargetForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import {
  AlignLeft,
  Archive,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpToLine,
  Check,
  Copy,
  ListChecks,
  MapPin,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Repeat,
  ThumbsUp,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import { type KeyboardEvent, memo, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/toast';
import {
  type BoardCard,
  type BoardField,
  type BoardLabel,
  type BoardPerson,
  fieldText,
  inOrder,
  labelColor,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { useBoardTools } from './context';
import { draggedCard, edgeOf, withEdge } from './drag';
import type { Direction } from './moves';
import { Avatars, DueChip, LabelChip } from './parts';

/** What cards are drawn with. Kept as maps, since a board can have thousands of them. */
export interface TileLookups {
  labels: ReadonlyMap<number, BoardLabel>;
  people: ReadonlyMap<number, BoardPerson>;
  /** The fields that show on a card, in their order. */
  fields: readonly BoardField[];
}

const KEYS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

const found = <T,>(ids: readonly number[], all: ReadonlyMap<number, T>): T[] =>
  ids.flatMap((id) => all.get(id) ?? []);

function Mark({ icon, label, children }: { icon: ReactNode; label: string; children?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 [&_svg]:size-3.5">
      {icon}
      <span className="sr-only">{label}</span>
      {children !== undefined && <span aria-hidden>{children}</span>}
    </span>
  );
}

const MENU_BUTTON =
  'grid size-7 place-items-center rounded-full bg-popover/90 text-muted-foreground opacity-0 shadow ring-1 ring-foreground/10 transition-opacity duration-[120ms] hover:text-foreground focus-visible:opacity-100 group-focus-within/card:opacity-100 group-hover/card:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100';

function TileMenu({
  card,
  onMove,
}: {
  card: BoardCard;
  onMove: (id: number, direction: Direction) => void;
}) {
  const { store, me } = useBoardTools();
  // A menu on each of a thousand cards is most of what they cost to draw, so it is made when it is
  // first asked for.
  const [asked, setAsked] = useState(false);
  const mine = card.memberIds.includes(me);
  // Read when it opens: a tile that listened for every list would draw again with every change.
  const [lists, setLists] = useState<{ id: number; name: string }[]>([]);
  const archive = () => {
    void store.patchCard(card.id, { archived: true });
    toast(`"${card.title}" is archived.`, {
      action: {
        label: 'Undo',
        run: () => void store.patchCard(card.id, { archived: false }),
      },
    });
  };
  const readLists = () => setLists(inOrder(store.getState().content?.lists ?? []));
  if (!asked)
    return (
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={false}
        aria-label={`Actions for ${card.title}`}
        className={MENU_BUTTON}
        onClick={() => {
          readLists();
          setAsked(true);
        }}
      >
        <MoreHorizontal className="size-4" aria-hidden />
      </button>
    );
  return (
    <DropdownMenu defaultOpen onOpenChange={(open) => open && readLists()}>
      <DropdownMenuTrigger aria-label={`Actions for ${card.title}`} className={MENU_BUTTON}>
        <MoreHorizontal className="size-4" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => void store.completeCard(card.id, !card.completedAt)}>
          <Check aria-hidden />
          {card.completedAt ? 'Not done yet' : 'Mark as done'}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void store.setCardMember(card.id, me, !mine)}>
          {mine ? <UserMinus aria-hidden /> : <UserPlus aria-hidden />}
          {mine ? 'Leave the card' : 'Join the card'}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void store.copyCard(card.id, card.listId)}>
          <Copy aria-hidden />
          Make a copy
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuSub label="Move to list" icon={<ArrowLeftRight aria-hidden />}>
          {lists.map((list) => (
            <DropdownMenuItem
              key={list.id}
              disabled={list.id === card.listId}
              className="data-[disabled]:opacity-50"
              onSelect={() => void store.moveCard(card.id, list.id, {})}
            >
              <span className="truncate">{list.name}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuSub>
        <DropdownMenuItem onSelect={() => onMove(card.id, 'top')}>
          <ArrowUpToLine aria-hidden />
          Move to the top
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onMove(card.id, 'bottom')}>
          <ArrowDownToLine aria-hidden />
          Move to the bottom
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={archive}>
          <Archive aria-hidden />
          Archive
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One card on the board: what it is, and a glance at what is on it. */
export const CardTile = memo(function CardTile({
  card,
  lookups,
  now,
  onMove,
}: {
  card: BoardCard;
  lookups: TileLookups;
  now: number;
  /** One step with the keyboard, or to an end from the menu. */
  onMove: (id: number, direction: Direction) => void;
}) {
  const { store, writable, openCard, cardLink, previewLink } = useBoardTools();
  const ref = useRef<HTMLLIElement>(null);
  const [dragging, setDragging] = useState(false);
  const [edge, setEdge] = useState<'top' | 'bottom' | null>(null);
  // A card the server has not answered for yet has no number and nothing to open.
  const made = card.id > 0;

  useEffect(() => {
    const element = ref.current;
    if (!element || !writable) return;
    return combine(
      draggable({
        element,
        getInitialData: () => ({ type: 'card', cardId: card.id }),
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) => draggedCard(source.data) !== null,
        getIsSticky: () => true,
        getData: ({ input, element: target }) =>
          withEdge(
            { type: 'card', cardId: card.id, listId: card.listId },
            { input, element: target, allowedEdges: ['top', 'bottom'] },
          ),
        onDrag: ({ self, source }) => {
          const at = draggedCard(source.data) === card.id ? null : edgeOf(self.data);
          setEdge(at === 'top' || at === 'bottom' ? at : null);
        },
        onDragLeave: () => setEdge(null),
        onDrop: () => setEdge(null),
      }),
    );
  }, [card.id, card.listId, writable]);

  const onKeyDown = (event: KeyboardEvent) => {
    const direction = event.altKey ? KEYS[event.key] : undefined;
    if (!direction || !writable) return;
    event.preventDefault();
    onMove(card.id, direction);
  };

  const labels = found(card.labelIds, lookups.labels);
  const people = found(card.memberIds, lookups.people);
  const values = lookups.fields.flatMap((field) => {
    const value = card.fields.find((each) => each.fieldId === field.id)?.value;
    const text = value === undefined ? null : fieldText(field, value);
    return text ? [{ id: field.id, name: field.name, text }] : [];
  });
  const done = card.completedAt !== null;
  const ticked = card.checklistItems > 0 && card.checklistDone === card.checklistItems;

  return (
    <li ref={ref} data-card={card.id} className="board-card relative px-2 py-1">
      {edge && (
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-x-2 z-10 h-[3px] rounded-full bg-primary shadow-[0_0_8px_hsl(var(--primary)/0.7)]',
            edge === 'top' ? '-top-[1px]' : '-bottom-[1px]',
          )}
        />
      )}
      <article
        className={cn(
          'group/card relative overflow-hidden rounded-inner bg-card shadow-[0_1px_2px_hsl(0_0%_0%/0.4)] ring-1 ring-foreground/[0.09] ring-inset transition-[box-shadow,opacity] duration-[120ms] focus-within:ring-foreground/40 hover:ring-foreground/30',
          writable && 'cursor-grab active:cursor-grabbing',
          dragging && 'opacity-40',
          !made && 'opacity-70',
        )}
      >
        {card.coverFileId !== null ? (
          <img
            src={previewLink(card.coverFileId)}
            alt=""
            loading="lazy"
            draggable={false}
            className="h-32 w-full bg-foreground/[0.05] object-cover"
          />
        ) : (
          card.coverColor && (
            <div
              aria-hidden
              className="h-8"
              style={{ backgroundColor: labelColor(card.coverColor).solid }}
            />
          )
        )}
        <div className="p-2.5">
          {labels.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1 pr-6">
              {labels.map((label) => (
                <LabelChip key={label.id} label={label} />
              ))}
            </div>
          )}
          <div className="flex items-start gap-2">
            {writable && (
              <button
                type="button"
                aria-label={
                  done ? `${card.title} is done. Reopen it` : `Mark ${card.title} as done`
                }
                aria-pressed={done}
                onClick={() => void store.completeCard(card.id, !done)}
                className={cn(
                  'relative z-10 mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-[1.5px] transition-[color,background-color,border-color,opacity,margin] duration-150',
                  done
                    ? 'border-success bg-success text-success-foreground'
                    : '-ml-6 border-foreground/40 opacity-0 hover:border-success focus-visible:ml-0 focus-visible:opacity-100 group-focus-within/card:ml-0 group-focus-within/card:opacity-100 group-hover/card:ml-0 group-hover/card:opacity-100 [@media(hover:none)]:ml-0 [@media(hover:none)]:opacity-100',
                )}
              >
                {done && <Check className="size-3" strokeWidth={3} aria-hidden />}
              </button>
            )}
            {!writable && done && (
              <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-success text-success-foreground">
                <Check className="size-3" strokeWidth={3} aria-hidden />
                <span className="sr-only">Done</span>
              </span>
            )}
            <a
              href={cardLink(card.id)}
              data-card-link={card.id}
              draggable={false}
              aria-disabled={!made}
              onKeyDown={onKeyDown}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                if (made) openCard(card.id);
              }}
              className={cn(
                // Where nothing hovers the menu always shows, and the title stays clear of it.
                labels.length === 0 && 'pr-6 [@media(hover:hover)]:pr-0',
                'min-w-0 flex-1 break-words text-sm leading-snug outline-none after:absolute after:inset-0 after:rounded-inner focus-visible:after:outline-2 focus-visible:after:outline-ring focus-visible:after:-outline-offset-2',
                done && 'text-muted-foreground',
              )}
            >
              {card.title}
            </a>
          </div>
          {values.length > 0 && (
            <dl className="mt-1.5 space-y-0.5 text-muted-foreground text-xs">
              {values.map(({ id, name, text }) => (
                <div key={id} className="flex gap-1.5">
                  <dt className="shrink-0">{name}:</dt>
                  <dd className="min-w-0 truncate text-foreground/85">{text}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="mt-2 flex items-end gap-2 [&:not(:has(span,svg))]:hidden">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 text-muted-foreground text-xs">
              {card.isTemplate && (
                <span className="rounded-full bg-primary/12 px-1.5 py-0.5 font-medium text-primary">
                  Template
                </span>
              )}
              <DueChip card={card} now={now} />
              {card.repeats && <Mark icon={<Repeat aria-hidden />} label="Repeats" />}
              {card.hasDescription && (
                <Mark icon={<AlignLeft aria-hidden />} label="Has a description" />
              )}
              {card.comments > 0 && (
                <Mark icon={<MessageSquare aria-hidden />} label={`${card.comments} comments`}>
                  {card.comments}
                </Mark>
              )}
              {card.attachments > 0 && (
                <Mark icon={<Paperclip aria-hidden />} label={`${card.attachments} attachments`}>
                  {card.attachments}
                </Mark>
              )}
              {card.checklistItems > 0 && (
                <span className={cn(ticked && 'text-success')}>
                  <Mark
                    icon={<ListChecks aria-hidden />}
                    label={`${card.checklistDone} of ${card.checklistItems} items done`}
                  >
                    {card.checklistDone}/{card.checklistItems}
                  </Mark>
                </span>
              )}
              {card.votes > 0 && (
                <Mark icon={<ThumbsUp aria-hidden />} label={`${card.votes} votes`}>
                  {card.votes}
                </Mark>
              )}
              {card.location && <Mark icon={<MapPin aria-hidden />} label={card.location} />}
            </div>
            {people.length > 0 && (
              <div className="relative z-10">
                <Avatars people={people} />
              </div>
            )}
          </div>
        </div>
        {writable && made && (
          <div className="absolute top-1.5 right-1.5 z-10">
            <TileMenu card={card} onMove={onMove} />
          </div>
        )}
      </article>
    </li>
  );
});

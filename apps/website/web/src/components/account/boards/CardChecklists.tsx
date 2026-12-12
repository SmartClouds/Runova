import {
  ArrowDown,
  ArrowUp,
  Clock,
  Copy,
  ListChecks,
  MoreHorizontal,
  SquareArrowOutUpRight,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  BOARD_LIMITS,
  type CardStore,
  type Checklist,
  type ChecklistItem,
  dayText,
  dueState,
  fromFields,
  inOrder,
  placeBeside,
  toFields,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppCheckbox, AppInput, AppTextarea } from '../fields';
import { useConfirm } from './Confirm';
import { readers, useBoard } from './context';
import { Avatar, Meter, PartLabel } from './parts';
import { Section } from './Section';

function ItemDates({ item, cardStore }: { item: ChecklistItem; cardStore: CardStore }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const state = dueState(item);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={
          item.dueAt ? `Due ${dayText(item.dueAt)}. Change it` : `Due date for ${item.text}`
        }
        className={cn(
          'flex h-7 items-center gap-1 rounded-full px-1.5 text-xs transition-[color,background-color,opacity] hover:bg-foreground/[0.08]',
          item.dueAt
            ? state === 'overdue'
              ? 'text-[hsl(4_90%_74%)]'
              : 'text-muted-foreground'
            : 'text-muted-foreground opacity-0 focus-visible:opacity-100 group-focus-within/item:opacity-100 group-hover/item:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-70',
        )}
      >
        <Clock className="size-3.5" aria-hidden />
        {item.dueAt && dayText(item.dueAt)}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 space-y-2">
        <PartLabel htmlFor={id}>Due</PartLabel>
        <AppInput
          id={id}
          type="date"
          defaultValue={item.dueAt ? toFields(item.dueAt).date : ''}
          onChange={(event) => {
            const dueAt = fromFields(event.target.value, '17:00');
            if (dueAt) void cardStore.patchItem(item.id, { dueAt });
          }}
        />
        {item.dueAt && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setOpen(false);
              void cardStore.patchItem(item.id, { dueAt: null });
            }}
          >
            Remove it
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

function ItemPerson({ item, cardStore }: { item: ChecklistItem; cardStore: CardStore }) {
  const { content } = useBoard();
  const people = readers(content);
  const person = content.people.find((each) => each.userId === item.assigneeId);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={person ? `${person.displayName} does this. Change it` : `Who does ${item.text}`}
        className={cn(
          'grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-[opacity,background-color] hover:bg-foreground/[0.08]',
          !person &&
            'opacity-0 focus-visible:opacity-100 group-focus-within/item:opacity-100 group-hover/item:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-70',
        )}
      >
        {person ? (
          <Avatar person={person} size="xs" />
        ) : (
          <UserPlus className="size-3.5" aria-hidden />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-72 overflow-y-auto">
        {people.map((each) => (
          <DropdownMenuItem
            key={each.userId}
            onSelect={() => void cardStore.patchItem(item.id, { assigneeId: each.userId })}
          >
            <Avatar person={each} size="xs" />
            <span className="truncate">{each.displayName}</span>
          </DropdownMenuItem>
        ))}
        {person && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => void cardStore.patchItem(item.id, { assigneeId: null })}
            >
              Nobody
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Item({
  item,
  items,
  lists,
  cardStore,
  writable,
}: {
  item: ChecklistItem;
  items: ChecklistItem[];
  lists: Checklist[];
  cardStore: CardStore;
  writable: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const at = items.indexOf(item);
  const done = item.completedAt !== null;
  const shift = (by: -1 | 1) => {
    const beside = items[at + by];
    const place = beside && placeBeside(items, item.id, beside.id, by < 0 ? 'before' : 'after');
    if (place) void cardStore.moveItem(item.id, item.checklistId, place);
  };
  const save = () => {
    const text = draft?.replace(/\s+/g, ' ').trim();
    setDraft(null);
    if (text && text !== item.text) void cardStore.patchItem(item.id, { text });
  };
  return (
    <li className="group/item -mx-2 flex items-start gap-2.5 rounded-inner px-2 py-1 transition-colors focus-within:bg-foreground/[0.03] hover:bg-foreground/[0.04]">
      <AppCheckbox
        aria-label={item.text}
        className="mt-1"
        checked={done}
        disabled={!writable || item.id < 0}
        onChange={(event) => void cardStore.patchItem(item.id, { completed: event.target.checked })}
      />
      {draft !== null ? (
        <AppTextarea
          aria-label="Change the item"
          rows={1}
          className="min-h-0 flex-1 resize-none px-2 py-1 [field-sizing:content]"
          value={draft}
          maxLength={BOARD_LIMITS.itemText}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              save();
            }
            if (event.key === 'Escape') {
              event.stopPropagation();
              setDraft(null);
            }
          }}
        />
      ) : writable ? (
        <button
          type="button"
          aria-label={`Change ${item.text}`}
          className={cn(
            'min-w-0 flex-1 break-words py-0.5 text-left text-sm leading-relaxed',
            done && 'text-muted-foreground',
          )}
          onClick={() => setDraft(item.text)}
        >
          {item.text}
        </button>
      ) : (
        <span
          className={cn(
            'min-w-0 flex-1 break-words py-0.5 text-sm leading-relaxed',
            done && 'text-muted-foreground',
          )}
        >
          {item.text}
        </span>
      )}
      {writable && item.id > 0 && (
        <div className="flex shrink-0 items-center">
          <ItemDates item={item} cardStore={cardStore} />
          <ItemPerson item={item} cardStore={cardStore} />
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`Actions for ${item.text}`}
              className="grid size-7 place-items-center rounded-full text-muted-foreground opacity-0 transition-[opacity,background-color] hover:bg-foreground/[0.08] focus-visible:opacity-100 group-focus-within/item:opacity-100 group-hover/item:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-70"
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {at > 0 && (
                <DropdownMenuItem onSelect={() => shift(-1)}>
                  <ArrowUp aria-hidden />
                  Move up
                </DropdownMenuItem>
              )}
              {at < items.length - 1 && (
                <DropdownMenuItem onSelect={() => shift(1)}>
                  <ArrowDown aria-hidden />
                  Move down
                </DropdownMenuItem>
              )}
              {lists
                .filter((each) => each.id !== item.checklistId)
                .map((each) => (
                  <DropdownMenuItem
                    key={each.id}
                    onSelect={() => void cardStore.moveItem(item.id, each.id, {})}
                  >
                    <ListChecks aria-hidden />
                    <span className="max-w-48 truncate">Move to {each.name}</span>
                  </DropdownMenuItem>
                ))}
              <DropdownMenuItem onSelect={() => void cardStore.itemToCard(item.id)}>
                <SquareArrowOutUpRight aria-hidden />
                Make it a card
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem danger onSelect={() => void cardStore.deleteItem(item.id)}>
                <Trash2 aria-hidden />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </li>
  );
}

function AddItem({ checklist, cardStore }: { checklist: Checklist; cardStore: CardStore }) {
  const [text, setText] = useState('');
  const field = useRef<HTMLInputElement>(null);
  return (
    <form
      className="mt-1.5 flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!text.trim()) return;
        void cardStore.addItem(checklist.id, text.trim());
        setText('');
        field.current?.focus();
      }}
    >
      <AppInput
        ref={field}
        aria-label={`New item in ${checklist.name}`}
        placeholder="Add an item"
        value={text}
        maxLength={BOARD_LIMITS.itemText}
        onChange={(event) => setText(event.target.value)}
      />
      {text.trim() && (
        <Button type="submit" size="sm" className="h-9">
          Add
        </Button>
      )}
    </form>
  );
}

export function CardChecklists({
  checklists,
  cardStore,
  writable,
}: {
  checklists: Checklist[];
  cardStore: CardStore;
  writable: boolean;
}) {
  const { ask, dialog } = useConfirm();
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set());
  const ordered = inOrder(checklists);
  return (
    <>
      {ordered.map((checklist) => {
        const items = inOrder(checklist.items);
        const done = items.filter((item) => item.completedAt !== null).length;
        const hides = hidden.has(checklist.id);
        return (
          <Section
            key={checklist.id}
            icon={<ListChecks />}
            title={checklist.name}
            action={
              writable && (
                <div className="flex items-center gap-1">
                  {done > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setHidden((before) => {
                          const next = new Set(before);
                          if (hides) next.delete(checklist.id);
                          else next.add(checklist.id);
                          return next;
                        })
                      }
                    >
                      {hides ? `Show ${done} done` : 'Hide done'}
                    </Button>
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      aria-label={`Actions for the checklist ${checklist.name}`}
                      className="grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
                    >
                      <MoreHorizontal className="size-4" aria-hidden />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => void cardStore.addChecklist(checklist.name, checklist.id)}
                      >
                        <Copy aria-hidden />
                        Copy it, unticked
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        danger
                        onSelect={async () => {
                          const yes = await ask({
                            title: `Delete "${checklist.name}"?`,
                            text: `It has ${items.length} item${items.length === 1 ? '' : 's'}. This can not be undone.`,
                            confirm: 'Delete it',
                            danger: true,
                          });
                          if (yes) void cardStore.deleteChecklist(checklist.id);
                        }}
                      >
                        <Trash2 aria-hidden />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )
            }
          >
            <div className="mb-2 flex items-center gap-3 text-muted-foreground text-xs tabular-nums">
              <Meter done={done} of={items.length} label={`${checklist.name}, done`} />
              <span className="shrink-0">
                {done} of {items.length}
              </span>
            </div>
            <ul>
              {items
                .filter((item) => !hides || item.completedAt === null)
                .map((item) => (
                  <Item
                    key={item.id}
                    item={item}
                    items={items}
                    lists={ordered}
                    cardStore={cardStore}
                    writable={writable}
                  />
                ))}
            </ul>
            {writable && <AddItem checklist={checklist} cardStore={cardStore} />}
          </Section>
        );
      })}
      {dialog}
    </>
  );
}

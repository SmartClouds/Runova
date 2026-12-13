import { type ReactNode, useId, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  BOARD_LIMITS,
  type BoardCard,
  type BoardFilter,
  inOrder,
  labelColor,
  shortDayText,
  spanOf,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppInput, AppSelect } from '../fields';
import type { BoardView } from './address';
import type { TileLookups } from './CardTile';
import { useBoard } from './context';
import { PartLabel } from './parts';

/** What every view but the board itself is given. `cards` are those that pass the filter. */
export interface ViewProps {
  cards: BoardCard[];
  lookups: TileLookups;
  now: number;
  filter: BoardFilter;
  setView: (view: BoardView, filter?: BoardFilter) => void;
}

/** A calm sheet over the board's background, for what has to be read and not only glanced at. */
export function Sheet({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col p-2 sm:p-3">
      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-hidden rounded-box bg-background/95 text-foreground shadow-[0_12px_40px_-16px_hsl(0_0%_0%/0.8)] ring-1 ring-foreground/10 ring-inset',
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** What a small bar of a card is drawn with: its first label's color, else its cover's. */
export function barColor(
  card: BoardCard,
  lookups: TileLookups,
): { backgroundColor: string; color: string } | undefined {
  const label = card.labelIds.map((id) => lookups.labels.get(id)).find(Boolean);
  const name = label?.color ?? card.coverColor;
  if (!name) return undefined;
  const { solid, ink } = labelColor(name);
  return { backgroundColor: solid, color: ink };
}

/** "Book the venue, 14 Dec to 16 Dec, done", for a bar that shows only a part of it. */
export function cardDaysText(card: BoardCard): string {
  const span = spanOf(card);
  const days = span
    ? span.from === span.to
      ? shortDayText(span.to)
      : `${shortDayText(span.from)} to ${shortDayText(span.to)}`
    : 'no date';
  return `${card.title}, ${days}${card.completedAt ? ', done' : ''}`;
}

/** A popover that costs nothing until it is asked for, since a view can have thousands. */
export function Lazy({
  label,
  title = label,
  className,
  contentClassName,
  children,
  content,
}: {
  label: string;
  /** What the popover is called, when that is not what opens it. */
  title?: string;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
  content: (close: () => void) => ReactNode;
}) {
  const [state, setState] = useState<'never' | 'open' | 'closed'>('never');
  if (state === 'never')
    return (
      <button
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={false}
        className={className}
        onClick={() => setState('open')}
      >
        {children}
      </button>
    );
  return (
    <Popover open={state === 'open'} onOpenChange={(open) => setState(open ? 'open' : 'closed')}>
      <PopoverTrigger aria-label={label} className={className}>
        {children}
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={title} className={contentClassName}>
        {content(() => setState('closed'))}
      </PopoverContent>
    </Popover>
  );
}

/** A card made from a view where no list is in sight. */
export function NewCardForm({ dueAt, onDone }: { dueAt: string | null; onDone: () => void }) {
  const { content, store, announce } = useBoard();
  const ids = { title: useId(), list: useId() };
  const lists = inOrder(content.lists);
  const [title, setTitle] = useState('');
  const [listId, setListId] = useState(lists[0]?.id ?? 0);
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim()) return;
        void store.addCard(listId, { title: title.trim(), ...(dueAt && { dueAt }) });
        announce(`Added ${title.trim()}.`);
        onDone();
      }}
    >
      <div>
        <PartLabel htmlFor={ids.title}>Title</PartLabel>
        <AppInput
          id={ids.title}
          value={title}
          maxLength={BOARD_LIMITS.cardTitle}
          placeholder="What needs doing?"
          autoFocus
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div>
        <PartLabel htmlFor={ids.list}>List</PartLabel>
        <AppSelect
          id={ids.list}
          value={listId}
          onChange={(event) => setListId(Number(event.target.value))}
        >
          {lists.map((list) => (
            <option key={list.id} value={list.id}>
              {list.name}
            </option>
          ))}
        </AppSelect>
      </div>
      <Button type="submit" size="sm" disabled={!title.trim()}>
        Add card
      </Button>
    </form>
  );
}

const PHONE = '(max-width: 40rem)';
const watchPhone = (changed: () => void): (() => void) => {
  const query = window.matchMedia?.(PHONE);
  query?.addEventListener('change', changed);
  return () => query?.removeEventListener('change', changed);
};

/** Whether there is no room for seven columns of words. */
export const useNarrow = (): boolean =>
  useSyncExternalStore(watchPhone, () => window.matchMedia?.(PHONE).matches ?? false);

/** A few choices of which one holds, as small buttons side by side. */
export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form
    <div
      role="group"
      aria-label={label}
      className="flex shrink-0 gap-0.5 rounded-full bg-foreground/[0.06] p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className="h-7 rounded-full px-3 font-medium text-muted-foreground text-xs transition-colors duration-[120ms] hover:text-foreground aria-pressed:bg-foreground/[0.12] aria-pressed:text-foreground"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Opens a card in place, and leaves a click for a new tab to the browser. */
export const opens =
  (open: () => void) =>
  (event: {
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    button: number;
    preventDefault(): void;
  }): void => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    open();
  };

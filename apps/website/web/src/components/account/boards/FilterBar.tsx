import { ListFilter, Search, X } from 'lucide-react';
import { type ReactNode, type Ref, useId } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  type BoardContent,
  type BoardFilter,
  type DueFilter,
  filterCount,
  inOrder,
  labelColor,
  NO_FILTER,
  NOBODY,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppCheckbox, BoardSearchField } from '../fields';
import { readers } from './context';
import { Avatar, PartLabel } from './parts';

const DUES: { value: DueFilter; label: string }[] = [
  { value: 'overdue', label: 'Overdue' },
  { value: 'day', label: 'Today and tomorrow' },
  { value: 'week', label: 'In the next 7 days' },
  { value: 'month', label: 'In the next month' },
  { value: 'none', label: 'No due date' },
];

const toggle = (ids: number[], id: number): number[] =>
  ids.includes(id) ? ids.filter((each) => each !== id) : [...ids, id];

function Choice({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-center gap-2.5 rounded-inner px-2 py-1.5 text-sm transition-colors hover:bg-foreground/[0.06]"
    >
      <AppCheckbox id={id} checked={checked} onChange={onChange} />
      {children}
    </label>
  );
}

/** Finds cards on the board as it is typed, and picks them by what is on them. */
export function FilterBar({
  content,
  filter,
  me,
  shown,
  onChange,
  field,
}: {
  content: BoardContent;
  filter: BoardFilter;
  me: number;
  /** How many cards fit. */
  shown: number;
  onChange: (filter: BoardFilter) => void;
  field: Ref<HTMLInputElement>;
}) {
  const picked = filterCount({ ...filter, text: '' });
  const any = filterCount(filter) > 0;
  const people = [...readers(content)].sort(
    (a, b) => Number(b.userId === me) - Number(a.userId === me),
  );
  return (
    <div className="flex items-center gap-1.5">
      <search className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-white/60"
          aria-hidden
        />
        <BoardSearchField
          field={field}
          value={filter.text}
          onChange={(text) => onChange({ ...filter, text })}
        />
      </search>
      <Popover>
        <PopoverTrigger
          className={cn(
            'flex h-8 items-center gap-1.5 rounded-full px-2.5 font-medium text-sm transition-colors duration-[120ms]',
            picked > 0
              ? 'bg-primary text-primary-foreground hover:bg-primary/90'
              : 'bg-white/10 text-white hover:bg-white/20',
          )}
        >
          <ListFilter className="size-4" aria-hidden />
          <span className="max-sm:sr-only">Filter</span>
          {picked > 0 && <span className="tabular-nums">{picked}</span>}
        </PopoverTrigger>
        <PopoverContent align="end" aria-label="Filter cards" className="w-80 space-y-4">
          {people.length > 0 && (
            <div>
              <PartLabel>People</PartLabel>
              <Choice
                checked={filter.memberIds.includes(NOBODY)}
                onChange={() =>
                  onChange({ ...filter, memberIds: toggle(filter.memberIds, NOBODY) })
                }
              >
                Nobody on it
              </Choice>
              {people.map((person) => (
                <Choice
                  key={person.userId}
                  checked={filter.memberIds.includes(person.userId)}
                  onChange={() =>
                    onChange({ ...filter, memberIds: toggle(filter.memberIds, person.userId) })
                  }
                >
                  <Avatar person={person} size="xs" />
                  <span className="min-w-0 truncate">
                    {person.userId === me ? `${person.displayName} (you)` : person.displayName}
                  </span>
                </Choice>
              ))}
            </div>
          )}
          {content.labels.length > 0 && (
            <div>
              <PartLabel>Labels</PartLabel>
              {inOrder(content.labels).map((label) => (
                <Choice
                  key={label.id}
                  checked={filter.labelIds.includes(label.id)}
                  onChange={() =>
                    onChange({ ...filter, labelIds: toggle(filter.labelIds, label.id) })
                  }
                >
                  <span
                    aria-hidden
                    className="size-3.5 shrink-0 rounded-full"
                    style={{ backgroundColor: labelColor(label.color).solid }}
                  />
                  <span className="min-w-0 truncate">
                    {label.name || `${labelColor(label.color).label}, no name`}
                  </span>
                </Choice>
              ))}
            </div>
          )}
          <div>
            <PartLabel>Due</PartLabel>
            {DUES.map(({ value, label }) => (
              <Choice
                key={value}
                checked={filter.due === value}
                onChange={() => onChange({ ...filter, due: filter.due === value ? null : value })}
              >
                {label}
              </Choice>
            ))}
          </div>
          <div>
            <PartLabel>State</PartLabel>
            {(['open', 'done'] as const).map((state) => (
              <Choice
                key={state}
                checked={filter.done === state}
                onChange={() => onChange({ ...filter, done: filter.done === state ? null : state })}
              >
                {state === 'open' ? 'Not done yet' : 'Done'}
              </Choice>
            ))}
          </div>
          <div className="sticky -bottom-3 -mx-3 -mb-3 flex items-center justify-between border-foreground/[0.08] border-t bg-popover px-4 py-2.5">
            <p className="text-muted-foreground text-xs" aria-live="polite">
              {shown} card{shown === 1 ? '' : 's'} shown
            </p>
            <Button size="sm" variant="ghost" disabled={!any} onClick={() => onChange(NO_FILTER)}>
              Clear all
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {any && (
        <button
          type="button"
          aria-label="Clear the filter"
          onClick={() => onChange(NO_FILTER)}
          className="grid size-8 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/15 hover:text-white"
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

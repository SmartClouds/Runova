import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const SEARCH_DELAY_MS = 300;

export interface GridSearch {
  id: string;
  label: string;
  /** What the list is searching for now. */
  value: string;
  onChange: (value: string) => void;
  /** A shorter term searches for nothing, which is the whole list. */
  minLength?: number;
  maxLength?: number;
  hint?: string;
}

/** Searches shortly after the typing stops, and at once on Enter or the button. */
function SearchBox({ id, label, value, onChange, minLength = 1, maxLength, hint }: GridSearch) {
  const [draft, setDraft] = useState(value);
  const sent = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  // The box follows the list when something else changes the search, such as "Clear filters".
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    clearTimeout(timer.current);
    setDraft(value);
  }, [value]);

  const search = (text: string) => {
    clearTimeout(timer.current);
    const term = text.trim();
    const next = term.length >= minLength ? term : '';
    if (next === sent.current) return;
    sent.current = next;
    onChange(next);
  };

  return (
    <form
      className="grid w-full grid-cols-1 gap-2 sm:w-auto"
      onSubmit={(event) => {
        event.preventDefault();
        search(draft);
      }}
    >
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="search"
          className="min-w-0 flex-1 sm:w-64 sm:flex-none"
          maxLength={maxLength}
          aria-describedby={hint ? `${id}-hint` : undefined}
          value={draft}
          onChange={(event) => {
            const next = event.target.value;
            setDraft(next);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => search(next), SEARCH_DELAY_MS);
          }}
        />
        <Button type="submit" variant="outline">
          Search
        </Button>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {hint}
        </p>
      )}
    </form>
  );
}

/** The search and filters above a grid. */
export function GridToolbar({
  label,
  search,
  filtered,
  onClear,
  children,
}: {
  label: string;
  search?: GridSearch;
  filtered?: boolean;
  onClear?: () => void;
  children?: ReactNode;
}) {
  return (
    <search aria-label={label} className="flex flex-wrap items-start gap-4">
      {search && <SearchBox {...search} />}
      {children}
      {filtered && onClear && (
        // Lines up with the controls, under the height of their labels.
        <Button type="button" variant="ghost" className="mt-[1.375rem]" onClick={onClear}>
          Clear filters
        </Button>
      )}
    </search>
  );
}

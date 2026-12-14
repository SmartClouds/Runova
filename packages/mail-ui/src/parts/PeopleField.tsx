import { useDeferredValue, useState } from 'react';
import { Check, X } from '@/components/icons';
import { SearchPill } from '@/components/pageKit';
import { cn } from '@/lib/utils';
import type { AddressPersonDto, PeoplePageDto } from '../api/types';
import { useRead } from './mail';

const SHOWN = 6;

/**
 * Chooses people by searching on the server, so it works with ten of them and with ten thousand.
 * Use `single` for a choice of one.
 */
export function PeopleField({
  label,
  value,
  onChange,
  single = false,
}: {
  label: string;
  value: AddressPersonDto[];
  onChange: (people: AddressPersonDto[]) => void;
  single?: boolean;
}) {
  const [search, setSearch] = useState('');
  const asked = useDeferredValue(search.trim());
  const found = useRead<PeoplePageDto>('/admin/people', {
    search: asked || undefined,
    limit: SHOWN,
  });
  const chosen = new Set(value.map(({ id }) => id));

  function toggle(person: AddressPersonDto) {
    if (chosen.has(person.id)) onChange(value.filter(({ id }) => id !== person.id));
    else onChange(single ? [person] : [...value, person]);
  }

  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((person) => (
            <li
              key={person.id}
              className="flex h-7 max-w-full items-center gap-1 rounded-full bg-primary/12 pl-3 pr-1 text-xs font-medium text-primary"
            >
              <span className="truncate">{person.displayName}</span>
              <button
                type="button"
                aria-label={`Take out ${person.displayName}`}
                onClick={() => toggle(person)}
                className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <SearchPill
        value={search}
        onValueChange={setSearch}
        label="Find people"
        placeholder="Name or address"
        onKeyDown={(event) => {
          // It stands in a form, and Enter here means "look", not "save".
          if (event.key === 'Enter') event.preventDefault();
        }}
      />
      <ul className="max-h-60 overflow-y-auto rounded-xl bg-foreground/[0.03] p-1 ring-1 ring-inset ring-foreground/[0.07]">
        {found.data?.items.map(({ id, email, displayName }) => (
          <li key={id}>
            <button
              type="button"
              aria-pressed={chosen.has(id)}
              onClick={() => toggle({ id, email, displayName })}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="min-w-0 flex-1 truncate">
                {displayName} <span className="text-xs text-muted-foreground">{email}</span>
              </span>
              <Check className={cn('size-3.5 text-primary', !chosen.has(id) && 'invisible')} />
            </button>
          </li>
        ))}
        {found.data?.items.length === 0 ? (
          <li className="px-2.5 py-2 text-xs text-muted-foreground">Nobody has that name.</li>
        ) : null}
        {!found.data ? (
          <li className="px-2.5 py-2 text-xs text-muted-foreground">
            {found.error ? 'The list did not load.' : 'Looking for people'}
          </li>
        ) : null}
      </ul>
    </fieldset>
  );
}

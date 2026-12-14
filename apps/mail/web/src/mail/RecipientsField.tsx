import { type Person, useMail } from '@runova/mail-ui';
import { useQuery } from '@tanstack/react-query';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { X } from '@/components/icons';
import { OVERLAY_SURFACE } from '@/components/ui/overlay';
import { cn } from '@/lib/utils';
import { Avatar } from './bits';
import { isAddress, nameOf, readPeople, unique, written } from './people';

/** How long to wait for the next letter before people are looked for. */
const CALM_MS = 150;

/**
 * The people a letter is for. An address is taken with Enter, a comma or by leaving the field, several
 * can be pasted, and people somebody wrote with before are suggested.
 */
export function RecipientsField({
  label,
  people,
  onChange,
  autoFocus,
  end,
}: {
  label: string;
  people: Person[];
  onChange: (people: Person[]) => void;
  autoFocus?: boolean;
  end?: ReactNode;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const taken = new Set(people.map((person) => person.address));
  const found = useContacts(text).filter((person) => !taken.has(person.address));
  const hasList = isOpen && text.trim() !== '' && found.length > 0;

  const add = (more: Person[]) => {
    if (more.length > 0) onChange(unique([...people, ...more]));
    setText('');
    setAt(0);
  };

  function press(event: KeyboardEvent) {
    const chosen = hasList ? found[at] : undefined;
    const isDown = event.key === 'ArrowDown';
    if (hasList && (isDown || event.key === 'ArrowUp')) {
      event.preventDefault();
      setAt((at + (isDown ? 1 : found.length - 1)) % found.length);
    } else if (event.key === 'Escape' && hasList) {
      // It closes the list, and not the letter.
      event.stopPropagation();
      setIsOpen(false);
    } else if (event.ctrlKey || event.metaKey) {
      return;
    } else if ((event.key === 'Enter' || event.key === 'Tab') && text.trim()) {
      event.preventDefault();
      // An address that is whole is meant as it is, whoever else would fit.
      add(chosen && !isAddress(text.trim()) ? [chosen] : readPeople(text));
    } else if (event.key === 'Enter') {
      event.preventDefault();
    } else if ((event.key === ',' || event.key === ';') && !text.includes('"')) {
      event.preventDefault();
      add(readPeople(text));
    } else if (event.key === 'Backspace' && !text) {
      onChange(people.slice(0, -1));
    }
  }

  return (
    <div className="relative flex items-start gap-2 border-b border-foreground/[0.08] px-4 py-1.5">
      <label htmlFor={id} className="w-9 shrink-0 pt-1 text-xs text-muted-foreground">
        {label}
      </label>
      <div
        className="flex min-w-0 flex-1 cursor-text flex-wrap items-center gap-1"
        onClick={(event) => event.target === event.currentTarget && input.current?.focus()}
      >
        {people.map((person) => (
          <PersonChip
            key={person.address}
            person={person}
            onRemove={() => {
              onChange(people.filter((one) => one !== person));
              input.current?.focus();
            }}
          />
        ))}
        <input
          ref={input}
          id={id}
          type="text"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus={autoFocus}
          role="combobox"
          aria-expanded={hasList}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={hasList ? `${id}-${at}` : undefined}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setIsOpen(true);
            setAt(0);
          }}
          onKeyDown={press}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData('text');
            if (!/[,;\n<]/.test(pasted.trim())) return;
            event.preventDefault();
            add(readPeople(text + pasted));
          }}
          onBlur={() => {
            setIsOpen(false);
            if (text.trim()) add(readPeople(text));
          }}
          className="h-7 min-w-32 flex-1 bg-transparent text-[13px] outline-none"
        />
      </div>
      {end}
      {hasList ? (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label="People"
          className={cn(OVERLAY_SURFACE, 'absolute left-12 right-4 top-full z-20 mt-1 p-1')}
        >
          {found.map((person, index) => (
            <li
              key={person.address}
              id={`${id}-${index}`}
              role="option"
              aria-selected={index === at}
              // Pressing must not leave the field, which would take what was typed.
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setAt(index)}
              onClick={() => add([person])}
              className={cn(
                'flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5',
                index === at && 'bg-foreground/[0.07]',
              )}
            >
              <Avatar person={person} className="size-7 text-xs" />
              <span className="min-w-0">
                <span className="block truncate text-[13px]">{nameOf(person)}</span>
                {person.name ? (
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {person.address}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function PersonChip({ person, onRemove }: { person: Person; onRemove: () => void }) {
  const isRight = isAddress(person.address);
  return (
    <span
      title={isRight ? written(person) : `${person.address} is not an address`}
      className={cn(
        'flex h-6 max-w-full items-center gap-1 rounded-full pl-2.5 pr-1 text-xs',
        isRight ? 'bg-foreground/[0.07]' : 'bg-destructive/12 text-destructive',
      )}
    >
      <span className="truncate">{nameOf(person)}</span>
      {isRight ? null : <span className="sr-only">(not an address)</span>}
      <button
        type="button"
        aria-label={`Remove ${nameOf(person)}`}
        onClick={onRemove}
        className="flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-2.5"
      >
        <X />
      </button>
    </span>
  );
}

const NOBODY: Person[] = [];

function useContacts(text: string): Person[] {
  const { client } = useMail();
  const [words, setWords] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setWords(text.trim()), CALM_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const { data } = useQuery({
    queryKey: [client.id, '/mail/contacts', words],
    queryFn: ({ signal }) => client.get<Person[]>('/mail/contacts', { q: words }, signal),
    enabled: words !== '',
    staleTime: 60_000,
  });
  return (words && data) || NOBODY;
}

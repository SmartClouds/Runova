import { Field, type MailboxDto } from '@runova/mail-ui';
import { type SubmitEvent, useEffect, useId, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Sliders } from '@/components/icons';
import { SearchPill } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useMailbox } from './data';
import { folderName } from './places';
import { EMPTY_QUERY, readQuery, type SearchParts, writeQuery } from './searchQuery';

const BOX = 'mail-search';

export const focusSearch = (): void => {
  const box = document.getElementById(BOX) as HTMLInputElement | null;
  box?.focus();
  box?.select();
};

/** Looks through all mail. The words may have parts such as `from:kim`, which the form writes as well. */
export function SearchBox() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const asked = pathname.startsWith('/mail/search') ? (params.get('q') ?? '') : '';
  const [words, setWords] = useState(asked);
  const [isOpen, setIsOpen] = useState(false);
  const mailbox = useMailbox().data;
  useEffect(() => setWords(asked), [asked]);

  function search(text: string) {
    const trimmed = text.trim();
    navigate(trimmed ? `/mail/search?${new URLSearchParams({ q: trimmed })}` : '/mail/inbox');
    setIsOpen(false);
  }

  return (
    <search className="min-w-0 max-w-xl flex-1">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          search(words);
        }}
      >
        <SearchPill
          id={BOX}
          label="Search mail"
          placeholder="Search mail"
          value={words}
          onValueChange={(next) => {
            setWords(next);
            // Emptying it ends the search.
            if (!next && asked) search('');
          }}
          trailing={
            <Popover open={isOpen} onOpenChange={setIsOpen}>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="icon-xs" aria-label="Search options">
                  <Sliders />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-96 max-w-[calc(100vw-1rem)] p-4">
                {mailbox ? (
                  <Options mailbox={mailbox} start={readQuery(words)} onSearch={search} />
                ) : null}
              </PopoverContent>
            </Popover>
          }
        />
      </form>
    </search>
  );
}

const TEXTS = [
  ['from', 'From'],
  ['to', 'To'],
  ['subject', 'Subject'],
  ['words', 'Has the words'],
] as const;

const CHECKS = [
  ['hasFile', 'Has files'],
  ['isUnread', 'Unread'],
  ['isStarred', 'Starred'],
] as const;

function Options({
  mailbox,
  start,
  onSearch,
}: {
  mailbox: MailboxDto;
  start: SearchParts;
  onSearch: (text: string) => void;
}) {
  const [parts, setParts] = useState(start);
  const id = useId();
  const set = (change: Partial<SearchParts>) => setParts({ ...parts, ...change });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    // The box around it is a form too, and React passes the event on.
    event.stopPropagation();
    onSearch(writeQuery(parts));
  }

  return (
    <form aria-label="Search options" onSubmit={submit} className="space-y-3">
      {TEXTS.map(([name, label]) => (
        <Field key={name} label={label}>
          {(control) => (
            <Input
              {...control}
              value={parts[name]}
              onChange={(event) => set({ [name]: event.target.value })}
            />
          )}
        </Field>
      ))}
      <div className="grid grid-cols-2 gap-3">
        {(
          [
            ['in', 'In', mailbox.folders.map((folder) => [folder.name, folderName(folder)])],
            ['label', 'Label', mailbox.labels.map((label) => [label.name, label.name])],
          ] as const
        ).map(([name, label, choices]) => (
          <Field key={name} label={label}>
            {(control) => (
              <select
                {...control}
                value={parts[name]}
                onChange={(event) => set({ [name]: event.target.value })}
                className="field-surface h-9 w-full cursor-pointer rounded-lg px-2.5 text-sm"
              >
                <option value="">{name === 'in' ? 'Anywhere' : 'Any'}</option>
                {choices.map(([value, shown]) => (
                  <option key={value} value={value}>
                    {shown}
                  </option>
                ))}
              </select>
            )}
          </Field>
        ))}
        {(
          [
            ['after', 'From this day'],
            ['before', 'Before this day'],
          ] as const
        ).map(([name, label]) => (
          <Field key={name} label={label}>
            {(control) => (
              <Input
                {...control}
                type="date"
                value={parts[name]}
                onChange={(event) => set({ [name]: event.target.value })}
              />
            )}
          </Field>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {CHECKS.map(([name, label]) => (
          <div key={name} className="flex items-center gap-2 text-sm">
            <Checkbox
              id={`${id}-${name}`}
              checked={parts[name]}
              onCheckedChange={(next) => set({ [name]: next === true })}
            />
            <label htmlFor={`${id}-${name}`} className="cursor-pointer">
              {label}
            </label>
          </div>
        ))}
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="soft" onClick={() => setParts(EMPTY_QUERY)} type="button">
          Clear
        </Button>
        <Button type="submit">Search</Button>
      </div>
    </form>
  );
}

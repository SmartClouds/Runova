import { Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { BOARD_LIMITS } from '@/lib/account/boards';
import { AppTextarea } from '../fields';
import { useBoardTools } from './context';

/** Several lines pasted at once are several cards. */
export const titlesIn = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean)
    .map((line) => line.slice(0, BOARD_LIMITS.cardTitle));

/** Where a list's next card is written. It stays open, so many can be added in a row. */
export function AddCard({
  listId,
  listName,
  atTop = false,
  onClose,
}: {
  listId: number;
  listName: string;
  atTop?: boolean;
  onClose: () => void;
}) {
  const { store } = useBoardTools();
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const titles = titlesIn(text);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.closest('li, div')?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  const add = () => {
    // At the top the last one added ends up first, so they go in backwards to keep their order.
    for (const title of atTop ? [...titles].reverse() : titles)
      void store.addCard(listId, { title }, atTop ? { place: 'top' } : {});
    setText('');
    ref.current?.focus();
  };

  return (
    <form
      className="px-2 py-1"
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <AppTextarea
        ref={ref}
        aria-label={`New card in ${listName}`}
        placeholder="What needs doing?"
        className="min-h-16 resize-none bg-card"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (titles.length > 0) add();
          }
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          }
        }}
      />
      <div className="mt-2 flex items-center gap-1">
        <Button type="submit" size="sm" disabled={titles.length === 0}>
          <Plus aria-hidden />
          {titles.length > 1 ? `Add ${titles.length} cards` : 'Add card'}
        </Button>
        <button
          type="button"
          aria-label="Stop adding cards"
          onClick={onClose}
          className="grid size-8 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/15 hover:text-white"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
    </form>
  );
}

/** The same at the end of the board, for a list. */
export function AddList() {
  const { store } = useBoardTools();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const form = useRef<HTMLFormElement>(null);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-11 w-64 shrink-0 items-center gap-2 rounded-box bg-white/10 px-4 font-medium text-sm text-white/90 transition-colors duration-[120ms] hover:bg-white/18 hover:text-white"
      >
        <Plus className="size-4" aria-hidden />
        Add a list
      </button>
    );
  return (
    <form
      ref={form}
      className="w-[17.5rem] shrink-0 rounded-box bg-black/45 p-2.5 ring-1 ring-white/10 ring-inset"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) return;
        void store.addList(name.trim());
        setName('');
        // The next list goes right after it, so the form follows the board to its end.
        requestAnimationFrame(() =>
          form.current?.scrollIntoView?.({ inline: 'end', block: 'nearest' }),
        );
      }}
    >
      <AppTextarea
        aria-label="New list"
        placeholder="Name the list"
        className="min-h-9 resize-none bg-card py-2"
        rows={1}
        maxLength={BOARD_LIMITS.listName}
        value={name}
        autoFocus
        onChange={(event) => setName(event.target.value.replace(/\r?\n/g, ' '))}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            form.current?.requestSubmit();
          }
          if (event.key === 'Escape') setOpen(false);
        }}
      />
      <div className="mt-2 flex items-center gap-1">
        <Button type="submit" size="sm" disabled={!name.trim()}>
          Add list
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

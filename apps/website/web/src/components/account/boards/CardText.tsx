import { AlignLeft } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { BOARD_LIMITS, type CardStore, type TextConflict } from '@/lib/account/boards';
import { cardMarkdown } from '@/lib/account/boards/markdown';
import { cn } from '@/lib/utils';
import { AppTextarea } from '../fields';
import { Section } from './Section';

/** Text from a card, rendered. It can hold nothing that runs or that reaches outside its box. */
export function CardMarkdown({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => cardMarkdown(text), [text]);
  return (
    <div
      className={cn('card-text', className)}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: cleaned by cardMarkdown
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** The title, which is a field as soon as it is clicked. */
export function CardTitle({
  title,
  version,
  cardStore,
  writable,
}: {
  title: string;
  version: string;
  cardStore: CardStore;
  writable: boolean;
}) {
  const [draft, setDraft] = useState<{ text: string; version: string } | null>(null);
  const style =
    'block w-full break-words rounded-inner text-left font-display font-semibold text-xl leading-snug tracking-tight';
  if (!writable) return <span className={style}>{title}</span>;
  if (!draft)
    return (
      <button
        type="button"
        aria-label={`Change the title ${title}`}
        className={cn(style, '-mx-2 px-2 py-1 transition-colors hover:bg-foreground/[0.06]')}
        onClick={() => setDraft({ text: title, version })}
      >
        {title}
      </button>
    );
  const save = () => {
    const text = draft.text.replace(/\s+/g, ' ').trim();
    setDraft(null);
    if (text && text !== title) void cardStore.saveText('title', text, draft.version);
  };
  return (
    <AppTextarea
      aria-label="Title"
      rows={1}
      className="-mx-2 min-h-0 w-[calc(100%+1rem)] resize-none px-2 py-1 font-display font-semibold text-xl leading-snug tracking-tight [field-sizing:content]"
      value={draft.text}
      maxLength={BOARD_LIMITS.cardTitle}
      autoFocus
      onFocus={(event) => event.target.select()}
      onChange={(event) => setDraft({ ...draft, text: event.target.value })}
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
  );
}

/** Descriptions that were begun and not saved, kept while the page is open. */
const drafts = new Map<number, { text: string; version: string }>();

export function CardDescription({
  description,
  version,
  cardStore,
  writable,
}: {
  description: string | null;
  version: string;
  cardStore: CardStore;
  writable: boolean;
}) {
  const [draft, setShown] = useState(() => drafts.get(cardStore.cardId) ?? null);
  const setDraft = (next: { text: string; version: string } | null) => {
    if (next) drafts.set(cardStore.cardId, next);
    else drafts.delete(cardStore.cardId);
    setShown(next);
  };
  const start = () => setDraft({ text: description ?? '', version });
  const save = async () => {
    if (!draft) return;
    setDraft(null);
    if (draft.text === (description ?? '')) return;
    const answer = await cardStore.saveText('description', draft.text, draft.version);
    // A conflict shows both texts itself. Anything else puts the words back where they were written.
    if (!answer.ok && answer.problem.status !== 412) setDraft(draft);
  };
  return (
    <Section
      icon={<AlignLeft />}
      title="Description"
      action={
        writable &&
        !draft &&
        description && (
          <Button size="sm" variant="ghost" onClick={start}>
            Edit
          </Button>
        )
      }
    >
      {draft ? (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <AppTextarea
            aria-label="Description"
            className="min-h-40 [field-sizing:content] max-h-[50dvh]"
            placeholder="What should someone know who picks this up? Markdown works here."
            value={draft.text}
            maxLength={BOARD_LIMITS.cardDescription}
            autoFocus
            onChange={(event) => setDraft({ ...draft, text: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void save();
              if (event.key === 'Escape') {
                event.stopPropagation();
                if (draft.text === (description ?? '')) setDraft(null);
              }
            }}
          />
          <div className="flex items-center gap-2">
            <Button type="submit" size="sm">
              Save
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>
              Discard
            </Button>
            <span className="ml-auto text-muted-foreground text-xs max-sm:hidden">
              Ctrl or ⌘ and Enter saves
            </span>
          </div>
        </form>
      ) : description ? (
        <CardMarkdown text={description} />
      ) : writable ? (
        <button
          type="button"
          onClick={start}
          className="w-full rounded-inner bg-foreground/[0.04] px-3.5 py-3 text-left text-muted-foreground text-sm transition-colors hover:bg-foreground/[0.08]"
        >
          Add a description
        </button>
      ) : (
        <p className="text-muted-foreground text-sm">No description.</p>
      )}
    </Section>
  );
}

/** Two people wrote at once. Both texts are there, and one is picked. */
export function ConflictChoice({
  conflict,
  cardStore,
}: {
  conflict: TextConflict;
  cardStore: CardStore;
}) {
  const what = conflict.field === 'title' ? 'title' : 'description';
  return (
    <section
      role="alert"
      className="rounded-inner bg-warning/10 p-4 text-sm ring-1 ring-warning/30 ring-inset"
    >
      <p className="font-medium">Someone else changed the {what} while you were writing.</p>
      <p className="mt-0.5 text-muted-foreground">Which one should the card have?</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {(
          [
            ['Yours', conflict.mine, conflict.mine],
            ['Theirs', conflict.theirs, null],
          ] as const
        ).map(([name, text, keep]) => (
          <div key={name} className="flex flex-col rounded-inner bg-card p-3">
            <p className="font-medium text-muted-foreground text-xs">{name}</p>
            <p className="board-scroll mt-1 max-h-40 flex-1 overflow-y-auto whitespace-pre-wrap break-words">
              {text || 'Empty'}
            </p>
            <Button
              size="sm"
              variant={keep === null ? 'outline' : 'default'}
              className="mt-3 self-start"
              onClick={() => void cardStore.resolve(keep)}
            >
              Keep {name.toLowerCase()}
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}

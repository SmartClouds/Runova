import { Archive, Search, SearchX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  addOperator,
  type BoardPageOf,
  type BoardProblem,
  type CardHit,
  cardHref,
  hasOperator,
  removeOperator,
  SEARCH_HINTS,
  searchWords,
  transport,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppInput } from '../fields';
import { Card, EmptyState, LoadFailure, PageHeader, relativeTime, Shimmer } from '../ui';
import { BoardsNav } from './BoardsNav';
import { DueChip, surface, useNow } from './parts';

const PAGE = 30;
/** Long enough that a word is written before it is looked for. */
const PAUSE_MS = 250;

/** A title with the words that were looked for marked in it. */
function Marked({ text, words }: { text: string; words: string[] }) {
  if (words.length === 0) return text;
  const escaped = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return text.split(new RegExp(`(${escaped.join('|')})`, 'gi')).map((part, index) =>
    index % 2 === 1 ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: pieces of one text, in their order
      <mark key={index} className="rounded-sm bg-primary/25 px-0.5 text-foreground">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

const readQuery = (): string => new URLSearchParams(window.location.search).get('q') ?? '';

/** Finds a card on any board, by its words and by what is on it. */
export default function SearchCards() {
  const [text, setText] = useState(readQuery);
  const [found, setFound] = useState<{ query: string; hits: CardHit[]; total: number } | null>(
    null,
  );
  const [problem, setProblem] = useState<BoardProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const now = useNow();
  const query = text.trim();
  // An answer to what was written before is of no use any more.
  const wanted = useRef(query);
  wanted.current = query;

  const read = useCallback(async (q: string, page: number) => {
    setBusy(true);
    const answer = await transport.request<BoardPageOf<CardHit>>(
      `/cards?${new URLSearchParams({ q, page: String(page), pageSize: String(PAGE) })}`,
    );
    if (wanted.current !== q) return;
    setBusy(false);
    if (!answer.ok) {
      setProblem(answer.problem);
      return;
    }
    setProblem(null);
    const { items, totalItems } = answer.value;
    setFound((before) => ({
      query: q,
      hits: page === 1 ? items : [...(before?.hits ?? []), ...items],
      total: totalItems,
    }));
  }, []);

  const first = useRef(true);
  useEffect(() => {
    const address = new URLSearchParams(query && { q: query }).toString();
    if (readQuery() !== query)
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${address ? `?${address}` : ''}`,
      );
    if (!query) {
      setFound(null);
      setProblem(null);
      setBusy(false);
      first.current = false;
      return;
    }
    const timer = setTimeout(() => void read(query, 1), first.current ? 0 : PAUSE_MS);
    first.current = false;
    return () => clearTimeout(timer);
  }, [query, read]);

  const words = searchWords(query);
  return (
    <TooltipProvider>
      <PageHeader
        title="Search"
        description="Finds cards on every board you can open, in their titles, descriptions, checklists and comments."
      />
      <BoardsNav page="search" />
      <search>
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <AppInput
            ref={field}
            type="search"
            aria-label="Search cards"
            placeholder='launch "press kit" @me due:week'
            autoFocus
            autoComplete="off"
            maxLength={500}
            className="h-12 pl-11 text-base"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <ul aria-label="Narrow it down" className="mt-3 flex flex-wrap gap-1.5">
          {SEARCH_HINTS.map(({ insert, label }) => {
            const on = hasOperator(query, insert);
            const open = insert.endsWith(':');
            return (
              <li key={insert}>
                <button
                  type="button"
                  aria-pressed={open ? undefined : on}
                  onClick={() => {
                    setText(on ? removeOperator(text, insert) : addOperator(text, insert));
                    field.current?.focus();
                  }}
                  className={cn(
                    'h-7 rounded-full px-3 font-medium text-xs transition-colors duration-[120ms]',
                    on
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-foreground/[0.06] text-muted-foreground hover:bg-foreground/[0.12] hover:text-foreground',
                  )}
                >
                  {label}
                  {open && <span aria-hidden>…</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </search>
      <div className="mt-6" aria-busy={busy}>
        {problem ? (
          <Card>
            <LoadFailure problem={problem} retry={() => void read(query, 1)} />
          </Card>
        ) : !query ? (
          <p className="max-w-2xl text-muted-foreground text-sm leading-relaxed">
            Write what you remember, or pick one above. A minus in front leaves something out, as in{' '}
            <code className="font-mono text-foreground text-xs">-label:idea</code>, and a name with
            a space goes in quotes, as in{' '}
            <code className="font-mono text-foreground text-xs">list:"To do"</code>.
          </p>
        ) : !found ? (
          <Card className="p-5">
            <Shimmer lines={4} />
          </Card>
        ) : found.hits.length === 0 ? (
          <Card>
            <EmptyState icon={<SearchX />} title="No card fits">
              Try fewer words. Archived cards are only found with "Archived" picked.
            </EmptyState>
          </Card>
        ) : (
          <>
            <p aria-live="polite" className="mb-2.5 text-muted-foreground text-sm">
              {found.total} card{found.total === 1 ? '' : 's'}
            </p>
            <Card className={cn('transition-opacity', busy && 'opacity-60')}>
              <ul className="divide-y divide-foreground/[0.06]">
                {found.hits.map(({ card, boardName, background, listName, teamName }) => (
                  <li key={card.id}>
                    <a
                      href={cardHref(card.boardId, card.id)}
                      className="flex items-center gap-3 px-4 py-3 outline-none transition-colors duration-[120ms] hover:bg-foreground/[0.035] focus-visible:bg-foreground/[0.06]"
                    >
                      <span
                        aria-hidden
                        className="size-8 shrink-0 rounded-inner ring-1 ring-foreground/10 ring-inset"
                        style={surface({ id: 0, background, backgroundFileId: null })}
                      />
                      <span className="min-w-0 flex-1">
                        <span
                          className={cn(
                            'block truncate font-medium text-sm',
                            card.completedAt && 'text-muted-foreground',
                          )}
                        >
                          <Marked text={card.title} words={words} />
                        </span>
                        <span className="mt-0.5 block truncate text-muted-foreground text-xs">
                          {boardName}, {listName} · {teamName} · #{card.number}, changed{' '}
                          {relativeTime(card.updatedAt, now)}
                        </span>
                      </span>
                      {card.archivedAt && (
                        <span className="flex shrink-0 items-center gap-1 text-muted-foreground text-xs">
                          <Archive className="size-3.5" aria-hidden />
                          Archived
                        </span>
                      )}
                      <DueChip card={card} now={now} className="max-sm:hidden" />
                    </a>
                  </li>
                ))}
              </ul>
            </Card>
            {found.hits.length < found.total && (
              <div className="mt-4 text-center">
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void read(query, Math.floor(found.hits.length / PAGE) + 1)}
                >
                  Show more
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </TooltipProvider>
  );
}

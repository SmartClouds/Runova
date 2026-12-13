import { Check, CircleCheckBig } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Toaster, toast } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  type AssignedWork,
  cardHref,
  problemText,
  transport,
  type WorkEntry,
  workGroups,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { connectHub } from '../hub';
import { Card, EmptyState, LoadFailure, PageHeader, Shimmer, useLoad } from '../ui';
import { BoardsNav } from './BoardsNav';
import { DueChip, surface, useNow } from './parts';

const keyOf = (entry: WorkEntry): string =>
  entry.kind === 'card' ? `card-${entry.hit.card.id}` : `item-${entry.item.id}`;

function Entry({ entry, now, onDone }: { entry: WorkEntry; now: number; onDone: () => void }) {
  const at =
    entry.kind === 'card'
      ? {
          title: entry.hit.card.title,
          href: cardHref(entry.hit.card.boardId, entry.hit.card.id),
          where: `${entry.hit.boardName}, ${entry.hit.listName}`,
          background: entry.hit.background,
          dates: entry.hit.card,
        }
      : {
          title: entry.item.text,
          href: cardHref(entry.item.boardId, entry.item.cardId),
          where: `${entry.item.boardName}, on "${entry.item.cardTitle}"`,
          background: entry.item.background,
          dates: { startAt: null, dueAt: entry.item.dueAt, completedAt: null },
        };
  return (
    <li className="flex items-center gap-3 px-4 py-2.5 transition-colors duration-[120ms] hover:bg-foreground/[0.03]">
      <button
        type="button"
        aria-label={`Mark ${at.title} as done`}
        onClick={onDone}
        className="grid size-5 shrink-0 place-items-center rounded-full border-[1.5px] border-foreground/35 text-transparent transition-colors duration-150 hover:border-success hover:text-success"
      >
        <Check className="size-3" strokeWidth={3} aria-hidden />
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-x-3 gap-y-1.5 sm:flex-row sm:items-center">
        <div className="min-w-0 sm:flex-1">
          <a
            href={at.href}
            className="block truncate font-medium text-sm transition-colors hover:text-primary"
          >
            {at.title}
          </a>
          <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-full ring-1 ring-white/20 ring-inset"
              style={surface({ id: 0, background: at.background, backgroundFileId: null })}
            />
            <span className="truncate">{at.where}</span>
          </p>
        </div>
        <div className="flex shrink-0">
          <DueChip card={at.dates} now={now} time />
        </div>
      </div>
    </li>
  );
}

/** What a person has to do, on every board they can open. */
export default function MyWork() {
  const { value, problem, loading, reload } = useLoad<AssignedWork>('/accounts/me/assignments');
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  /** Those the server has taken: from its next answer on, it knows best what is done. */
  const taken = useRef(new Set<string>());
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new answer, and not what is in it
  useEffect(() => {
    if (taken.current.size === 0) return;
    const known = taken.current;
    taken.current = new Set();
    setDone((before) => new Set([...before].filter((key) => !known.has(key))));
  }, [value]);
  const now = useNow();
  useEffect(
    () =>
      connectHub({
        on: { BoardChanged: () => void reload() },
        connected: (again) => {
          if (again) void reload();
        },
        state: () => undefined,
      }),
    [reload],
  );
  const groups = useMemo(
    () =>
      value
        ? workGroups(value, now)
            .map((group) => ({
              ...group,
              entries: group.entries.filter((entry) => !done.has(keyOf(entry))),
            }))
            .filter((group) => group.entries.length > 0)
        : [],
    [value, now, done],
  );

  const complete = async (entry: WorkEntry, completed: boolean): Promise<void> => {
    const key = keyOf(entry);
    const hide = (hidden: boolean) =>
      setDone((before) => {
        const next = new Set(before);
        if (hidden) next.add(key);
        else next.delete(key);
        return next;
      });
    hide(completed);
    const path =
      entry.kind === 'card' ? `/cards/${entry.hit.card.id}` : `/checklist-items/${entry.item.id}`;
    const answer = await transport.request(path, { method: 'PATCH', body: { completed } });
    if (!answer.ok) {
      hide(!completed);
      toast(problemText(answer.problem), { tone: 'problem' });
      return;
    }
    if (!completed) {
      await reload();
      return;
    }
    taken.current.add(key);
    toast(`"${entry.kind === 'card' ? entry.hit.card.title : entry.item.text}" is done.`, {
      action: { label: 'Undo', run: () => void complete(entry, false) },
    });
  };

  return (
    <TooltipProvider>
      <PageHeader
        title="My work"
        description="The cards you are on and the checklist items with your name, from every board."
      />
      <BoardsNav page="work" />
      {problem && !value ? (
        <Card>
          <LoadFailure problem={problem} retry={reload} />
        </Card>
      ) : !value && loading ? (
        <Card className="p-5">
          <Shimmer lines={5} />
        </Card>
      ) : groups.length === 0 ? (
        <Card>
          <EmptyState
            icon={<CircleCheckBig />}
            title="Nothing is waiting for you"
            action={
              <Button asChild variant="outline">
                <a href="/account/boards">See your boards</a>
              </Button>
            }
          >
            Cards show up here when you are put on them, or when an item of a checklist gets your
            name.
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-7">
          {groups.map((group) => (
            <section key={group.key} aria-label={group.label}>
              <h2
                className={cn(
                  'mb-2.5 flex items-baseline gap-2 font-sans font-semibold text-[0.95rem] tracking-normal',
                  group.key === 'overdue' && 'text-[hsl(4_90%_74%)]',
                )}
              >
                {group.label}
                <span className="font-normal text-muted-foreground text-sm tabular-nums">
                  {group.entries.length}
                </span>
              </h2>
              <Card>
                <ul className="divide-y divide-foreground/[0.06]">
                  {group.entries.map((entry) => (
                    <Entry
                      key={keyOf(entry)}
                      entry={entry}
                      now={now}
                      onDone={() => void complete(entry, true)}
                    />
                  ))}
                </ul>
              </Card>
            </section>
          ))}
        </div>
      )}
      <Toaster />
    </TooltipProvider>
  );
}

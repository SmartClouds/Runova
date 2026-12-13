import { BoardStore } from '@boards-shared/boardStore';
import { fieldText } from '@boards-shared/fields';
import type { BoardContent, BoardProblem, SharedCardDetail } from '@boards-shared/model';
import { inOrder } from '@boards-shared/order';
import { labelColor } from '@boards-shared/palette';
import { useAddress } from '@boards-shared/ui/address';
import { BoardBody, useShown } from '@boards-shared/ui/BoardBody';
import { type BoardTools, BoardToolsProvider } from '@boards-shared/ui/context';
import { FilterBar } from '@boards-shared/ui/FilterBar';
import { DueChip, LabelChip, Meter, surface, useNow } from '@boards-shared/ui/parts';
import { ViewSwitch } from '@boards-shared/ui/ViewSwitch';
import { Check, ExternalLink, Eye, Link2Off, SquareKanban } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { TooltipProvider } from '@/components/ui/tooltip';
import { apiRequest } from '@/lib/account/api';
import { SHARED_BOARD_ID, sharedPath, sharedTransport } from '@/lib/account/boards/shared';
import { cn } from '@/lib/utils';
import { AppCheckbox } from '../fields';
import { Card, EmptyState, LoadFailure, Shimmer } from '../ui';
import { CardMarkdown } from './kit';

/** Nobody is told about changes here, so the board is read again now and then while it is looked at. */
const POLL_MS = 60_000;
const apiUrl = (token: string): string => `/api/v1${sharedPath(token)}`;

/** One card of a shared board, to read. */
function SharedCardDialog({
  token,
  cardId,
  content,
  now,
  onClose,
}: {
  token: string;
  cardId: number;
  content: BoardContent;
  now: number;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<SharedCardDetail | null>(null);
  const [problem, setProblem] = useState<BoardProblem | null>(null);
  const [again, setAgain] = useState(0);
  const card = content.cards.find((each) => each.id === cardId);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `again` is a person asking once more, and a later revision can have changed the card
  useEffect(() => {
    void apiRequest<SharedCardDetail>(`${sharedPath(token)}/cards/${cardId}`).then((answer) => {
      if (answer.ok) setDetail(answer.value);
      setProblem(answer.ok ? null : answer.problem);
    });
  }, [token, cardId, again, content.board.revision]);
  const shown = card ?? detail?.card;
  const labels = inOrder(content.labels).filter((label) => shown?.labelIds.includes(label.id));
  const values = inOrder(content.fields).flatMap((field) => {
    const value = shown?.fields.find((each) => each.fieldId === field.id)?.value;
    const text = value === undefined ? null : fieldText(field, value);
    return text ? [{ id: field.id, name: field.name, text }] : [];
  });
  const heading = 'mb-2 font-sans font-semibold text-sm tracking-normal';
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent side="page" className="max-w-2xl">
        {shown?.coverColor && shown.coverFileId === null && (
          <div
            aria-hidden
            className="h-12 shrink-0"
            style={{ backgroundColor: labelColor(shown.coverColor).solid }}
          />
        )}
        <div className="flex items-start gap-3 pt-4 pr-3 pl-5 sm:pl-6">
          <div className="min-w-0 flex-1">
            <DialogTitle className="break-words text-xl">
              {shown?.title ?? (problem ? 'This card can not be shown' : 'Loading the card')}
            </DialogTitle>
            {shown && (
              <p className="mt-0.5 text-muted-foreground text-sm">
                #{shown.number} in{' '}
                {content.lists.find((list) => list.id === shown.listId)?.name ?? 'a list'}
              </p>
            )}
          </div>
          <DialogClose />
        </div>
        <div className="board-scroll min-h-0 flex-1 space-y-6 overflow-y-auto px-5 pt-4 pb-6 sm:px-6">
          {shown && (labels.length > 0 || shown.dueAt || shown.startAt || shown.completedAt) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {shown.completedAt && (
                <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2.5 py-1 font-medium text-success text-xs">
                  <Check className="size-3.5" strokeWidth={3} aria-hidden />
                  Done
                </span>
              )}
              <DueChip card={shown} now={now} time />
              {labels.map((label) => (
                <LabelChip key={label.id} label={label} size="md" />
              ))}
            </div>
          )}
          {values.length > 0 && (
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              {values.map(({ id, name, text }) => (
                <div key={id}>
                  <dt className="text-muted-foreground text-xs">{name}</dt>
                  <dd className="mt-0.5 break-words">{text}</dd>
                </div>
              ))}
            </dl>
          )}
          {problem && !detail ? (
            problem.status === 404 ? (
              <p className="text-muted-foreground text-sm">It is not on this board any more.</p>
            ) : (
              <LoadFailure problem={problem} retry={() => setAgain(again + 1)} />
            )
          ) : !detail ? (
            <Shimmer lines={4} />
          ) : (
            <>
              {detail.description ? (
                <CardMarkdown text={detail.description} />
              ) : (
                <p className="text-muted-foreground text-sm">No description.</p>
              )}
              {detail.checklists.map(({ name, items }, index) => {
                const done = items.filter((item) => item.completed).length;
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a checklist is sent without an id
                  <section key={index} aria-label={name}>
                    <h3 className={heading}>
                      {name}{' '}
                      <span className="font-normal text-muted-foreground text-xs tabular-nums">
                        {done}/{items.length}
                      </span>
                    </h3>
                    <Meter done={done} of={items.length} label={`${name}: done`} />
                    <ul className="mt-2.5 space-y-1.5 text-sm">
                      {items.map((item, at) => (
                        <li
                          // biome-ignore lint/suspicious/noArrayIndexKey: an item is sent without an id
                          key={at}
                          className="flex items-start gap-2.5"
                        >
                          <AppCheckbox
                            checked={item.completed}
                            disabled
                            aria-label={item.text}
                            className="mt-px"
                          />
                          <span
                            className={cn(
                              'min-w-0 break-words',
                              item.completed && 'text-muted-foreground',
                            )}
                          >
                            {item.text}
                          </span>
                          {item.dueAt && (
                            <DueChip
                              className="ml-auto"
                              now={now}
                              card={{
                                startAt: null,
                                dueAt: item.dueAt,
                                completedAt: item.completed ? item.dueAt : null,
                              }}
                            />
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
              {detail.pictures.length > 0 && (
                <section aria-label="Pictures">
                  <h3 className={heading}>Pictures</h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {detail.pictures.map((picture) => (
                      <img
                        key={picture.id}
                        src={`${apiUrl(token)}/previews/${picture.id}`}
                        alt={picture.name}
                        width={picture.previewWidth ?? undefined}
                        height={picture.previewHeight ?? undefined}
                        loading="lazy"
                        className="h-auto w-full rounded-inner bg-foreground/[0.05]"
                      />
                    ))}
                  </div>
                </section>
              )}
              {detail.links.length > 0 && (
                <section aria-label="Links">
                  <h3 className={heading}>Links</h3>
                  <ul className="space-y-1.5 text-sm">
                    {detail.links.map((link) => (
                      <li key={link.url} className="flex min-w-0 items-center gap-2">
                        <ExternalLink
                          className="size-3.5 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                        <a
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          className="link truncate"
                        >
                          {link.name}
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function OpenShared({
  token,
  store,
  content,
}: {
  token: string;
  store: BoardStore;
  content: BoardContent;
}) {
  const { board } = content;
  const { cardId, view, sort, filter, openCard, setFilter, setView, setSort } = useAddress();
  const now = useNow();
  const shown = useShown(content, filter, now);
  const search = useRef<HTMLInputElement>(null);
  const tools = useMemo<BoardTools>(
    () => ({
      store,
      me: 0,
      writable: false,
      manageable: false,
      openCard,
      announce: () => undefined,
      shared: true,
      cardLink: (id) => `?card=${id}`,
      previewLink: (id) => `${apiUrl(token)}/previews/${id}`,
    }),
    [store, openCard, token],
  );
  useEffect(() => {
    document.title = `${board.name} | Runova`;
  }, [board.name]);
  return (
    <BoardToolsProvider value={tools}>
      <div
        className="flex h-full flex-col overflow-hidden text-white"
        style={surface(board, `${apiUrl(token)}/backgrounds/current?v=${board.revision}`)}
      >
        <header className="flex flex-wrap items-center gap-2 bg-black/25 px-3 py-2 sm:px-4">
          <div className="min-w-0 max-w-[min(32rem,70vw)]">
            <h1 className="truncate font-bold font-display text-lg leading-tight tracking-tight sm:text-xl">
              {board.name}
            </h1>
            {board.description && (
              <p className="truncate text-white/70 text-xs">{board.description}</p>
            )}
          </div>
          <span className="flex items-center gap-1 rounded-full bg-white/10 px-2 py-1 font-medium text-xs">
            <Eye className="size-3" aria-hidden />
            Read only
          </span>
          <ViewSwitch view={view} onChange={setView} />
          <div className="ml-auto flex items-center gap-2">
            <FilterBar
              content={content}
              filter={filter}
              me={0}
              shown={shown.cards.length}
              onChange={setFilter}
              field={search}
            />
            <a
              href="/features"
              className="flex h-8 items-center gap-2 rounded-full bg-white/10 px-3 font-medium text-sm transition-colors hover:bg-white/20 max-sm:hidden"
            >
              <img src="/favicon-32.png" alt="" width="16" height="16" className="rounded-[4px]" />
              Made with Runova
            </a>
          </div>
        </header>
        <BoardBody
          view={view}
          sort={sort}
          filter={filter}
          now={now}
          shown={shown}
          setView={setView}
          setSort={setSort}
        />
      </div>
      {cardId !== null && (
        <SharedCardDialog
          key={cardId}
          token={token}
          cardId={cardId}
          content={content}
          now={now}
          onClose={() => openCard(null)}
        />
      )}
    </BoardToolsProvider>
  );
}

/** A board for whoever has its link (E142): signed out, and only to read. */
export default function SharedBoardPage({ token }: { token: string }) {
  const store = useMemo(() => new BoardStore(SHARED_BOARD_ID, sharedTransport(token)), [token]);
  const state = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => {
    void store.load();
    const read = () => document.visibilityState === 'visible' && void store.load();
    const timer = setInterval(read, POLL_MS);
    document.addEventListener('visibilitychange', read);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', read);
    };
  }, [store]);
  return (
    <TooltipProvider>
      {state.content ? (
        <OpenShared token={token} store={store} content={state.content} />
      ) : (
        <div className="grid h-full place-items-center p-4">
          {state.phase === 'loading' ? (
            <div role="status" className="text-muted-foreground">
              <SquareKanban
                className="size-8 animate-pulse motion-reduce:animate-none"
                aria-hidden
              />
              <span className="sr-only">Loading the board…</span>
            </div>
          ) : (
            <Card className="w-full max-w-lg">
              {state.phase === 'failed' && state.problem ? (
                <LoadFailure problem={state.problem} retry={() => void store.load()} />
              ) : (
                <EmptyState
                  icon={<Link2Off />}
                  title="This link does not work"
                  action={
                    <Button asChild variant="outline">
                      <a href="/">What is Runova?</a>
                    </Button>
                  }
                >
                  It was turned off, or a part of it is missing. Ask whoever sent it for a new one.
                </EmptyState>
              )}
            </Card>
          )}
        </div>
      )}
    </TooltipProvider>
  );
}

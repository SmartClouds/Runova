import {
  Archive,
  ArrowLeft,
  Clock,
  Lock,
  Plus,
  RotateCcw,
  Search,
  SquareKanban,
  Star,
  Upload,
  Users,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Toaster, toast } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { Team } from '@/lib/account/api';
import { type BoardSummary, cardHref, problemText, transport } from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppInput } from '../fields';
import { connectHub } from '../hub';
import { Card, EmptyState, LoadFailure, PageHeader, Pill, relativeTime, useLoad } from '../ui';
import { BoardsNav } from './BoardsNav';
import { useConfirm } from './Confirm';
import { ImportDialog } from './ImportDialog';
import { NewBoardDialog } from './NewBoardDialog';
import { IconButton, surface } from './parts';

const RECENT = 4;

function BoardTile({
  board,
  showTeam,
  onStar,
  onClaim,
}: {
  board: BoardSummary;
  showTeam: boolean;
  onStar: (board: BoardSummary) => void;
  onClaim: (board: BoardSummary) => void;
}) {
  const locked = board.access === 'name';
  const open =
    'line-clamp-2 min-w-0 break-words text-left font-semibold leading-snug outline-none after:absolute after:inset-0 after:rounded-box focus-visible:after:outline-2 focus-visible:after:outline-ring focus-visible:after:outline-offset-2';
  const cards = board.openCards ?? 0;
  return (
    <li className="group/board relative flex h-28 flex-col overflow-hidden rounded-box shadow-[0_8px_24px_-12px_hsl(0_0%_0%/0.7)] ring-1 ring-foreground/10 ring-inset transition-[box-shadow,translate] duration-[120ms] focus-within:ring-foreground/40 hover:-translate-y-0.5 hover:ring-foreground/30 motion-reduce:hover:translate-y-0">
      <div aria-hidden className="absolute inset-0 -z-10" style={surface(board)} />
      <div className="flex min-w-0 flex-1 items-start gap-2 p-3.5 pr-11 text-white">
        {locked ? (
          <button type="button" className={open} onClick={() => onClaim(board)}>
            {board.name}
          </button>
        ) : (
          <a href={cardHref(board.id)} className={open}>
            {board.name}
          </a>
        )}
      </div>
      <div className="flex items-center gap-2 px-3.5 pb-3 text-white/75 text-xs">
        {board.visibility === 'private' && (
          <span className="flex items-center gap-1">
            <Lock className="size-3" aria-hidden />
            <span className={cn(showTeam && 'sr-only')}>Private</span>
          </span>
        )}
        {board.isTemplate && (
          <span className="rounded-full bg-white/18 px-1.5 py-0.5 font-medium text-[0.65rem] text-white">
            Template
          </span>
        )}
        {showTeam && <span className="truncate">{board.teamName}</span>}
        <span className="ml-auto shrink-0">
          {board.openCards === null
            ? 'Not shared with you'
            : `${cards} card${cards === 1 ? '' : 's'}`}
        </span>
      </div>
      {!locked && (
        <div className="absolute top-2 right-2">
          <IconButton
            label={board.starred ? `Unstar ${board.name}` : `Star ${board.name}`}
            aria-pressed={board.starred}
            onClick={() => onStar(board)}
            className={cn(
              'text-white hover:bg-white/20',
              !board.starred &&
                'opacity-0 focus-visible:opacity-100 group-focus-within/board:opacity-100 group-hover/board:opacity-100 [@media(hover:none)]:opacity-70',
            )}
          >
            <Star className={cn(board.starred && 'fill-current text-[#f2c94c]')} />
          </IconButton>
        </div>
      )}
    </li>
  );
}

function Group({
  icon,
  name,
  children,
  action,
}: {
  icon: ReactNode;
  name: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section aria-label={name} className="mt-8 first:mt-0">
      <div className="mb-3 flex min-h-8 items-center gap-2 [&>svg]:size-4 [&>svg]:text-muted-foreground">
        {icon}
        <h2 className="min-w-0 truncate font-sans font-semibold text-[0.95rem] tracking-normal">
          {name}
        </h2>
        {action && <div className="ml-auto">{action}</div>}
      </div>
      <ul className="grid grid-cols-1 gap-3 min-[26rem]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {children}
      </ul>
    </section>
  );
}

const TILE_KEYS = ['a', 'b', 'c', 'd'];

function TilesLoading() {
  return (
    <div aria-hidden className="grid grid-cols-1 gap-3 min-[26rem]:grid-cols-2 lg:grid-cols-4">
      {TILE_KEYS.map((key) => (
        <div
          key={key}
          className="h-28 animate-pulse rounded-box bg-foreground/[0.06] motion-reduce:animate-none"
        />
      ))}
    </div>
  );
}

/** Every board of every team a person is in, and where new ones are made. */
export default function BoardsHome({
  navigate = (href) => window.location.assign(href),
}: {
  navigate?: (href: string) => void;
}) {
  const boards = useLoad<{ items: BoardSummary[] }>('/boards');
  const teams = useLoad<{ items: Team[] }>('/teams');
  const [closed, setClosed] = useState(false);
  const [making, setMaking] = useState<{ teamId: number | null } | null>(null);
  const [importing, setImporting] = useState(false);
  const [text, setText] = useState('');
  const { reload, setValue } = boards;
  const { ask, dialog } = useConfirm();

  // A message knows its card, and only the server knows the board that card is on today.
  const go = useRef(navigate);
  go.current = navigate;
  useEffect(() => {
    const card = Number(new URLSearchParams(window.location.search).get('card'));
    if (!Number.isInteger(card) || card <= 0) return;
    void transport.request<{ card: { boardId: number } }>(`/cards/${card}`).then((answer) => {
      if (answer.ok) go.current(cardHref(answer.value.card.boardId, card));
      else if (answer.problem.status === 404)
        toast('That card is gone, or on a board you can not open.', { tone: 'problem' });
      else toast(problemText(answer.problem), { tone: 'problem' });
    });
  }, []);

  const claim = async (board: BoardSummary) => {
    const yes = await ask({
      title: `Take over "${board.name}"?`,
      text: 'This board is private and you are not on it. As an Owner of the team you can make yourself its admin. Its people see that you did.',
      confirm: 'Take it over',
    });
    if (!yes) return;
    const answer = await transport.request(`/boards/${board.id}/claims`, { method: 'POST' });
    if (answer.ok) navigate(cardHref(board.id));
    else toast(problemText(answer.problem), { tone: 'problem' });
  };

  // A board made, renamed or opened to someone shows up here by itself.
  useEffect(
    () =>
      connectHub({
        on: { BoardChanged: (message: { home: boolean }) => message.home && void reload() },
        connected: (again) => {
          if (again) void reload();
        },
        state: () => undefined,
      }),
    [reload],
  );

  const star = useCallback(
    async (board: BoardSummary) => {
      const set = (starred: boolean) =>
        setValue(
          (value) =>
            value && {
              items: value.items.map((each) =>
                each.id === board.id ? { ...each, starred } : each,
              ),
            },
        );
      set(!board.starred);
      const answer = await transport.request(`/boards/${board.id}/stars/current`, {
        method: board.starred ? 'DELETE' : 'PUT',
      });
      if (answer.ok) return;
      set(board.starred);
      toast(problemText(answer.problem), { tone: 'problem' });
    },
    [setValue],
  );

  const writable = useMemo(
    () => (teams.value?.items ?? []).filter((team) => team.role !== 'viewer'),
    [teams.value],
  );
  const all = boards.value?.items ?? [];
  const wanted = text.trim().toLowerCase();
  const shown = all.filter((board) => board.name.toLowerCase().includes(wanted));
  const starred = shown.filter((board) => board.starred);
  const recent = all
    .filter((board) => board.lastOpenedAt !== null)
    .sort((a, b) => Date.parse(b.lastOpenedAt ?? '') - Date.parse(a.lastOpenedAt ?? ''))
    .slice(0, RECENT);
  const many = (teams.value?.items.length ?? 0) > 1;
  const tile = (board: BoardSummary, showTeam = many) => (
    <BoardTile key={board.id} board={board} showTeam={showTeam} onStar={star} onClaim={claim} />
  );
  const loading = (boards.loading && !boards.value) || (teams.loading && !teams.value);
  const problem = boards.value ? null : boards.problem;

  return (
    <TooltipProvider>
      <PageHeader
        title="Boards"
        description="Plan work with your team: lists of cards that everyone sees move."
        actions={
          writable.length > 0 &&
          !closed && (
            <>
              <Button variant="outline" onClick={() => setImporting(true)}>
                <Upload aria-hidden />
                Import
              </Button>
              <Button onClick={() => setMaking({ teamId: null })}>
                <Plus aria-hidden />
                New board
              </Button>
            </>
          )
        }
      />
      <BoardsNav page="boards" />
      {closed ? (
        <ClosedBoards
          onBack={() => {
            setClosed(false);
            void reload();
          }}
        />
      ) : problem ? (
        <Card>
          <LoadFailure problem={problem} retry={reload} />
        </Card>
      ) : loading ? (
        <TilesLoading />
      ) : teams.value?.items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Users />}
            title="Boards belong to a team"
            action={
              <Button asChild>
                <a href="/account/teams">Make a team</a>
              </Button>
            }
          >
            Make one first, even if it is only you for now. It is free, and you can invite people
            later.
          </EmptyState>
        </Card>
      ) : (
        <>
          {all.length > 8 && (
            <div className="relative mb-6 max-w-sm">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <AppInput
                type="search"
                aria-label="Find a board"
                placeholder="Find a board"
                className="pl-9"
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </div>
          )}
          {starred.length > 0 && (
            <Group icon={<Star />} name="Starred">
              {starred.map((board) => tile(board))}
            </Group>
          )}
          {!wanted && recent.length > 0 && all.length > RECENT && (
            <Group icon={<Clock />} name="Recent">
              {recent.map((board) => tile(board))}
            </Group>
          )}
          {(teams.value?.items ?? []).map((team) => {
            const own = shown.filter((board) => board.teamId === team.id);
            if (wanted && own.length === 0) return null;
            const canMake = team.role !== 'viewer';
            return (
              <Group key={team.id} icon={<Users />} name={team.name}>
                {own.map((board) => tile(board, false))}
                {canMake && !wanted && (
                  <li>
                    <button
                      type="button"
                      onClick={() => setMaking({ teamId: team.id })}
                      className="flex h-28 w-full flex-col items-center justify-center gap-1.5 rounded-box bg-foreground/[0.03] font-medium text-muted-foreground text-sm ring-1 ring-foreground/10 ring-inset transition-colors duration-[120ms] hover:bg-foreground/[0.06] hover:text-foreground"
                    >
                      <Plus className="size-5" aria-hidden />
                      {own.length === 0 ? 'Make the first board' : 'New board'}
                    </button>
                  </li>
                )}
                {own.length === 0 && !canMake && (
                  <li className="col-span-full text-muted-foreground text-sm">
                    No boards here yet. A Viewer reads boards, and Members make them.
                  </li>
                )}
              </Group>
            );
          })}
          {wanted && shown.length === 0 && (
            <EmptyState icon={<SquareKanban />} title="No board with that name">
              It may be closed. Closed boards are listed below.
            </EmptyState>
          )}
          <div className="mt-8">
            <Button variant="ghost" size="sm" onClick={() => setClosed(true)}>
              <Archive aria-hidden />
              Closed boards
            </Button>
          </div>
        </>
      )}
      <NewBoardDialog
        open={making !== null}
        teams={writable}
        teamId={making?.teamId ?? null}
        onClose={() => setMaking(null)}
        navigate={navigate}
      />
      <ImportDialog
        open={importing}
        teams={writable}
        onClose={(made) => {
          setImporting(false);
          if (made) void reload();
        }}
      />
      {dialog}
      <Toaster />
    </TooltipProvider>
  );
}

function ClosedBoards({ onBack }: { onBack: () => void }) {
  const { value, problem, reload } = useLoad<{ items: BoardSummary[] }>('/boards?state=closed');
  const reopen = async (board: BoardSummary) => {
    const answer = await transport.request(`/boards/${board.id}`, {
      method: 'PATCH',
      body: { closed: false },
    });
    if (answer.ok) toast(`"${board.name}" is open again.`);
    else toast(problemText(answer.problem), { tone: 'problem' });
    await reload();
  };
  return (
    <>
      <Button variant="ghost" size="sm" className="mb-3 -ml-2" onClick={onBack}>
        <ArrowLeft aria-hidden />
        Open boards
      </Button>
      <Card>
        {problem && !value ? (
          <LoadFailure problem={problem} retry={reload} />
        ) : value?.items.length === 0 ? (
          <EmptyState icon={<Archive />} title="No closed boards">
            Closing a board puts it away without deleting anything. It waits here.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-foreground/[0.07]">
            {(value?.items ?? []).map((board) => (
              <li key={board.id} className="flex items-center gap-3 p-4">
                <span
                  aria-hidden
                  className="size-9 shrink-0 rounded-inner ring-1 ring-foreground/10 ring-inset"
                  style={surface(board)}
                />
                <div className="min-w-0 flex-1">
                  <a
                    href={cardHref(board.id)}
                    className="block truncate font-medium text-sm transition-colors hover:text-primary"
                  >
                    {board.name}
                  </a>
                  <p className="truncate text-muted-foreground text-xs">
                    {board.teamName}
                    {board.closedAt && `, closed ${relativeTime(board.closedAt)}`}
                  </p>
                </div>
                {board.access === 'manage' ? (
                  <Button size="sm" variant="outline" onClick={() => void reopen(board)}>
                    <RotateCcw aria-hidden />
                    Reopen
                  </Button>
                ) : (
                  <Pill>Closed</Pill>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

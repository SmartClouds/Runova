import {
  Archive,
  ArrowLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  History,
  Image,
  Info,
  Keyboard,
  LayoutTemplate,
  Link2,
  LogOut,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
  Users,
  Zap,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';
import {
  BOARD_LIMITS,
  type BoardCard,
  type BoardList,
  type BoardPageOf,
  type BoardRole,
  type BoardSummary,
  cardHref,
  problemText,
  transport,
  upload,
} from '@/lib/account/boards';
import { AppCheckbox, AppInput, AppSelect, AppTextarea, FilePicker } from '../fields';
import { relativeTime, Shimmer } from '../ui';
import { BackgroundPicker } from './BackgroundPicker';
import { BoardFields } from './BoardFields';
import { ActivityFeed } from './CardComments';
import { CardMarkdown } from './CardText';
import { useConfirm } from './Confirm';
import { useBoard } from './context';
import { LabelList } from './Labels';
import { VisibilityChoice } from './NewBoardDialog';
import { Avatar, PartLabel } from './parts';
import { ExportBoard, ShareBoard } from './ShareBoard';

type Part =
  | 'about'
  | 'people'
  | 'look'
  | 'labels'
  | 'fields'
  | 'archive'
  | 'activity'
  | 'share'
  | 'export'
  | 'copy'
  | 'keys';

const PARTS: { part: Part; title: string; icon: ReactNode }[] = [
  { part: 'about', title: 'About this board', icon: <Info /> },
  { part: 'people', title: 'People', icon: <Users /> },
  { part: 'look', title: 'Background', icon: <Image /> },
  { part: 'labels', title: 'Labels', icon: <Tag /> },
  { part: 'fields', title: 'Fields', icon: <SlidersHorizontal /> },
  { part: 'archive', title: 'Archive', icon: <Archive /> },
  { part: 'activity', title: 'Activity', icon: <History /> },
  { part: 'share', title: 'Share with a link', icon: <Link2 /> },
  { part: 'export', title: 'Export', icon: <Download /> },
  { part: 'copy', title: 'Copy the board', icon: <Copy /> },
  { part: 'keys', title: 'Keyboard', icon: <Keyboard /> },
];

const ROW =
  'flex w-full items-center gap-3 rounded-inner px-3 py-2.5 text-left font-medium text-sm transition-colors duration-[120ms] hover:bg-foreground/[0.06] [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground';

/** Everything about the board that is not a card. */
export function BoardMenu({
  open,
  onClose,
  onRules,
}: {
  open: boolean;
  onClose: () => void;
  /** The rules have a window of their own, since they need the width. */
  onRules: () => void;
}) {
  const { content, store, openCard, writable } = useBoard();
  const [part, setPart] = useState<Part | null>(null);
  const { board } = content;
  useEffect(() => {
    if (!open) setPart(null);
  }, [open]);
  const at = PARTS.find((each) => each.part === part);
  const manages = board.access === 'manage' && board.closedAt === null;
  const parts = PARTS.filter(
    (each) =>
      manages ||
      !['look', 'share'].includes(each.part) ||
      // A link can be turned off on a closed board too, without opening it first.
      (each.part === 'share' && board.shared && board.access === 'manage'),
  );
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent side="right">
        <div className="flex items-center gap-1 border-foreground/[0.07] border-b py-2.5 pr-2.5 pl-4">
          {at && (
            <button
              type="button"
              aria-label="Back to the board menu"
              onClick={() => setPart(null)}
              className="-ml-2 grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden />
            </button>
          )}
          <DialogTitle className="min-w-0 flex-1 truncate text-base">
            {at?.title ?? 'Board menu'}
          </DialogTitle>
          <DialogClose />
        </div>
        <div className="board-scroll min-h-0 flex-1 overflow-y-auto p-4">
          {part === null && (
            <>
              <ul className="-mx-2">
                <li>
                  <button
                    type="button"
                    className={ROW}
                    onClick={() => {
                      onClose();
                      onRules();
                    }}
                  >
                    <Zap />
                    <span className="flex-1">Automation</span>
                    <ChevronRight aria-hidden />
                  </button>
                </li>
                {parts.map((each) => (
                  <li key={each.part}>
                    <button type="button" className={ROW} onClick={() => setPart(each.part)}>
                      {each.icon}
                      <span className="flex-1">{each.title}</span>
                      <ChevronRight aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="my-2 h-px bg-foreground/[0.08]" />
              <div className="-mx-2">
                <button
                  type="button"
                  className={ROW}
                  aria-pressed={board.watching}
                  onClick={() => void store.watch(!board.watching)}
                >
                  {board.watching ? <EyeOff /> : <Eye />}
                  <span>
                    {board.watching ? 'Stop watching' : 'Watch this board'}
                    <span className="block font-normal text-muted-foreground text-xs">
                      {board.watching
                        ? 'You are told what happens to its cards.'
                        : 'Be told when cards are made, moved or done.'}
                    </span>
                  </span>
                </button>
                <ManageRows onClose={onClose} />
              </div>
            </>
          )}
          {part === 'about' && <About />}
          {part === 'people' && <People />}
          {part === 'look' && <Look />}
          {part === 'labels' && <LabelList />}
          {part === 'fields' && <BoardFields writable={writable} />}
          {part === 'archive' && <Archived />}
          {part === 'activity' && (
            <ActivityFeed
              path={`/boards/${board.id}/activities`}
              revision={board.revision}
              onCard={(id) => {
                onClose();
                openCard(id);
              }}
            />
          )}
          {part === 'share' && <ShareBoard />}
          {part === 'export' && <ExportBoard />}
          {part === 'copy' && <CopyBoard />}
          {part === 'keys' && <Keys />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ManageRows({ onClose }: { onClose: () => void }) {
  const { content, store, me, manageable } = useBoard();
  const { board } = content;
  const { ask, dialog } = useConfirm();
  const mine = content.people.find((person) => person.userId === me);
  const leave = async () => {
    const yes = await ask({
      title: `Leave "${board.name}"?`,
      text: 'It is private, so you will not see it any more until someone adds you again.',
      confirm: 'Leave it',
      danger: true,
    });
    if (!yes) return;
    const answer = await store.removeMember(me);
    if (answer.ok) window.location.assign('/account/boards');
  };
  const close = async () => {
    const yes = await ask({
      title: `Close "${board.name}"?`,
      text: 'It leaves everyone\'s list and nothing on it can be changed. You can reopen it at any time under "Closed boards".',
      confirm: 'Close it',
    });
    if (!yes) return;
    onClose();
    void store.patchBoard({ closed: true });
  };
  const remove = async () => {
    const yes = await ask({
      title: `Delete "${board.name}"?`,
      text: 'Every list, card, comment and file on it goes, for everyone. This can not be undone.',
      confirm: 'Delete the board',
      danger: true,
    });
    if (!yes) return;
    const answer = await transport.request(`/boards/${board.id}`, { method: 'DELETE' });
    if (answer.ok) window.location.assign('/account/boards');
    else toast(problemText(answer.problem), { tone: 'problem' });
  };
  return (
    <>
      {manageable && board.closedAt === null && (
        <button
          type="button"
          className={ROW}
          aria-pressed={board.isTemplate}
          onClick={() => void store.patchBoard({ isTemplate: !board.isTemplate })}
        >
          <LayoutTemplate />
          <span>
            {board.isTemplate ? 'Make it a plain board' : 'Make it a template'}
            <span className="block font-normal text-muted-foreground text-xs">
              {board.isTemplate
                ? 'Reminders and rules on a schedule run again.'
                : 'For copying: nothing on it reminds anyone or runs by itself.'}
            </span>
          </span>
        </button>
      )}
      {board.visibility === 'private' && mine?.boardRole && (
        <button type="button" className={ROW} onClick={() => void leave()}>
          <LogOut />
          Leave the board
        </button>
      )}
      {manageable &&
        (board.closedAt === null ? (
          <button type="button" className={ROW} onClick={() => void close()}>
            <Archive />
            Close the board
          </button>
        ) : (
          <button
            type="button"
            className={`${ROW} text-destructive [&_svg]:text-destructive`}
            onClick={() => void remove()}
          >
            <Trash2 />
            Delete the board
          </button>
        ))}
      {dialog}
    </>
  );
}

function About() {
  const { content, store, manageable } = useBoard();
  const { board } = content;
  const ids = { name: useId(), text: useId() };
  const [name, setName] = useState(board.name);
  const [text, setText] = useState(board.description ?? '');
  const open = manageable && board.closedAt === null;
  if (!open)
    return (
      <div className="space-y-4 text-sm">
        <p className="text-muted-foreground">
          In the team <span className="font-medium text-foreground">{board.teamName}</span>, made{' '}
          {relativeTime(board.createdAt)}.
        </p>
        {board.description ? (
          <CardMarkdown text={board.description} />
        ) : (
          <p className="text-muted-foreground">Nobody has written what this board is for.</p>
        )}
      </div>
    );
  const changed = name.trim() !== board.name || text.trim() !== (board.description ?? '');
  return (
    <div className="space-y-6">
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim() || !changed) return;
          void store
            .patchBoard({ name: name.trim(), description: text.trim() || null })
            .then((answer) => answer.ok && toast('Saved.'));
        }}
      >
        <div>
          <PartLabel htmlFor={ids.name}>Name</PartLabel>
          <AppInput
            id={ids.name}
            value={name}
            maxLength={BOARD_LIMITS.boardName}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div>
          <PartLabel htmlFor={ids.text}>What it is for</PartLabel>
          <AppTextarea
            id={ids.text}
            value={text}
            maxLength={BOARD_LIMITS.boardDescription}
            className="min-h-28"
            placeholder="Markdown works here."
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <Button type="submit" size="sm" disabled={!name.trim() || !changed}>
          Save
        </Button>
      </form>
      <VisibilityChoice
        value={board.visibility}
        onChange={(visibility) => void store.patchBoard({ visibility })}
      />
    </div>
  );
}

const ROLES: { value: BoardRole; label: string }[] = [
  { value: 'admin', label: 'Admin' },
  { value: 'member', label: 'Member' },
  { value: 'viewer', label: 'Viewer' },
];
const ACCESS_WORDS = {
  manage: 'Manages the board',
  write: 'Changes cards',
  read: 'Reads only',
  name: 'Sees only its name',
} as const;

interface TeamPerson {
  userId: number;
  displayName: string;
}

/** Who can open the board, and as what. On a private one, whoever is added. */
function People() {
  const { content, store, me, manageable } = useBoard();
  const { board } = content;
  const [team, setTeam] = useState<TeamPerson[]>([]);
  const add = useId();
  const isPrivate = board.visibility === 'private';
  const open = manageable && board.closedAt === null;
  useEffect(() => {
    if (!open || !isPrivate) return;
    void transport
      .request<{ items: TeamPerson[] }>(`/teams/${board.teamId}/members`)
      .then((answer) => answer.ok && setTeam(answer.value.items));
  }, [open, isPrivate, board.teamId]);
  const people = content.people.filter((person) => !isPrivate || person.boardRole !== null);
  const others = team.filter((person) => !people.some((each) => each.userId === person.userId));
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        {isPrivate
          ? 'Only these people can open this board.'
          : `Everyone in ${board.teamName} can open this board. A role here can raise or lower what a Member may do.`}
      </p>
      {open && isPrivate && others.length > 0 && (
        <div>
          <PartLabel htmlFor={add}>Add someone from the team</PartLabel>
          <AppSelect
            id={add}
            value=""
            onChange={(event) => {
              const userId = Number(event.target.value);
              if (userId) void store.setMember(userId, 'member');
            }}
          >
            <option value="">Pick a person</option>
            {others.map((person) => (
              <option key={person.userId} value={person.userId}>
                {person.displayName}
              </option>
            ))}
          </AppSelect>
        </div>
      )}
      <ul className="space-y-1">
        {people.map((person) => (
          <li key={person.userId} className="flex items-center gap-3 py-1">
            <Avatar person={person} size="md" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-sm">
                {person.displayName}
                {person.userId === me && ' (you)'}
              </p>
              <p className="text-muted-foreground text-xs">{ACCESS_WORDS[person.access]}</p>
            </div>
            {open && (
              <AppSelect
                size="sm"
                aria-label={`Role of ${person.displayName}`}
                value={person.boardRole ?? ''}
                onChange={(event) => {
                  const role = event.target.value;
                  if (role) void store.setMember(person.userId, role as BoardRole);
                  else void store.removeMember(person.userId);
                }}
              >
                <option value="">{isPrivate ? 'Take off the board' : 'As in the team'}</option>
                {ROLES.map((role) => (
                  <option key={role.value} value={role.value}>
                    {role.label}
                  </option>
                ))}
              </AppSelect>
            )}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-xs">
        People are invited to the team itself under{' '}
        <a className="link" href={`/account/teams/${board.teamId}`}>
          Teams
        </a>
        .
      </p>
    </div>
  );
}

function Look() {
  const { content, store } = useBoard();
  const { board } = content;
  const [busy, setBusy] = useState(false);
  const send = async (file: File) => {
    if (file.size > BOARD_LIMITS.fileBytes) {
      toast('That picture is over 25 MB.', { tone: 'problem' });
      return;
    }
    setBusy(true);
    const answer = await upload<BoardSummary>(
      `/boards/${board.id}/backgrounds/current`,
      'PUT',
      file,
    );
    setBusy(false);
    if (answer.ok) await store.refresh();
    else toast(problemText(answer.problem), { tone: 'problem' });
  };
  return (
    <div className="space-y-5">
      <div>
        <PartLabel>Colors</PartLabel>
        <BackgroundPicker
          value={board.backgroundFileId === null ? board.background : null}
          onChange={async (background) => {
            if (board.backgroundFileId !== null)
              await transport.request(`/boards/${board.id}/backgrounds/current`, {
                method: 'DELETE',
              });
            void store.patchBoard({ background });
          }}
        />
      </div>
      <div>
        <PartLabel>Your own picture</PartLabel>
        <FilePicker
          label={busy ? 'Sending it…' : 'Choose a picture'}
          accept="image/png,image/jpeg,image/webp"
          multiple={false}
          disabled={busy}
          onPick={([file]) => file && void send(file)}
        />
        <p className="mt-1.5 text-muted-foreground text-xs">
          PNG, JPEG or WebP. It is darkened a little, so the board stays easy to read.
        </p>
      </div>
    </div>
  );
}

/** Lists and cards that were put away. */
function Archived() {
  const { content, store, writable, openCard } = useBoard();
  const { board } = content;
  const { ask, dialog } = useConfirm();
  const [kind, setKind] = useState<'cards' | 'lists'>('cards');
  const [text, setText] = useState('');
  const [cards, setCards] = useState<BoardPageOf<BoardCard> | null>(null);
  const [lists, setLists] = useState<BoardList[] | null>(null);
  const [size, setSize] = useState(25);
  const { id, revision } = board;

  const read = useCallback(async () => {
    if (kind === 'lists') {
      const answer = await transport.request<{ items: BoardList[] }>(
        `/boards/${id}/archived-lists`,
      );
      if (answer.ok) setLists(answer.value.items);
      return;
    }
    const answer = await transport.request<BoardPageOf<BoardCard>>(
      `/boards/${id}/archived-cards?q=${encodeURIComponent(text)}&page=1&pageSize=${size}`,
    );
    if (answer.ok) setCards(answer.value);
  }, [id, kind, text, size]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a later revision can have archived or restored something
  useEffect(() => {
    const timer = setTimeout(() => void read(), text ? 250 : 0);
    return () => clearTimeout(timer);
  }, [read, revision]);

  const removeList = async (list: BoardList) => {
    const yes = await ask({
      title: `Delete the list "${list.name}"?`,
      text: 'Its cards go with it, with everything on them. This can not be undone.',
      confirm: 'Delete it',
      danger: true,
    });
    if (!yes) return;
    const answer = await transport.request(`/board-lists/${list.id}`, { method: 'DELETE' });
    if (!answer.ok) toast(problemText(answer.problem), { tone: 'problem' });
    await store.refresh();
  };
  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Archive"
        className="flex gap-1 rounded-full bg-foreground/[0.05] p-1"
      >
        {(['cards', 'lists'] as const).map((each) => (
          <button
            key={each}
            type="button"
            role="tab"
            aria-selected={kind === each}
            onClick={() => setKind(each)}
            className="h-7 flex-1 rounded-full font-medium text-muted-foreground text-sm transition-colors hover:text-foreground aria-selected:bg-foreground/[0.12] aria-selected:text-foreground"
          >
            {each === 'cards' ? 'Cards' : 'Lists'}
          </button>
        ))}
      </div>
      {kind === 'cards' ? (
        <>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <AppInput
              type="search"
              aria-label="Find an archived card"
              placeholder="Find a card"
              className="pl-9"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </div>
          {!cards ? (
            <Shimmer />
          ) : cards.items.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {text ? 'No archived card has those words.' : 'No archived cards.'}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {cards.items.map((card) => (
                <li
                  key={card.id}
                  className="flex items-center gap-2 rounded-inner bg-foreground/[0.04] py-1.5 pr-1.5 pl-3"
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left transition-colors hover:text-primary"
                    onClick={() => openCard(card.id)}
                  >
                    <span className="block truncate text-sm">{card.title}</span>
                    <span className="block text-muted-foreground text-xs">
                      #{card.number}
                      {card.archivedAt && `, archived ${relativeTime(card.archivedAt)}`}
                    </span>
                  </button>
                  {writable && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Bring back ${card.title}`}
                      onClick={() => void store.patchCard(card.id, { archived: false })}
                    >
                      <RotateCcw aria-hidden />
                      Bring back
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {cards && cards.totalItems > cards.items.length && size < 100 && (
            <Button size="sm" variant="ghost" onClick={() => setSize(Math.min(100, size + 25))}>
              Show more
            </Button>
          )}
        </>
      ) : !lists ? (
        <Shimmer />
      ) : lists.length === 0 ? (
        <p className="text-muted-foreground text-sm">No archived lists.</p>
      ) : (
        <ul className="space-y-1.5">
          {lists.map((list) => (
            <li
              key={list.id}
              className="flex items-center gap-1 rounded-inner bg-foreground/[0.04] py-1.5 pr-1.5 pl-3"
            >
              <span className="min-w-0 flex-1 truncate text-sm">{list.name}</span>
              {writable && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Bring back the list ${list.name}`}
                    onClick={() => void store.patchList(list.id, { archived: false })}
                  >
                    <RotateCcw aria-hidden />
                    Bring back
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Delete the list ${list.name}`}
                    className="text-destructive hover:text-destructive"
                    onClick={() => void removeList(list)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {dialog}
    </div>
  );
}

function CopyBoard() {
  const { content } = useBoard();
  const { board } = content;
  const ids = { name: useId(), team: useId(), cards: useId() };
  const [teams, setTeams] = useState<{ id: number; name: string; role: string }[]>([]);
  const [name, setName] = useState(board.isTemplate ? board.name : `${board.name} (copy)`);
  const [teamId, setTeamId] = useState(board.teamId);
  const [visibility, setVisibility] = useState(board.visibility);
  const [cards, setCards] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void transport
      .request<{ items: { id: number; name: string; role: string }[] }>('/teams')
      .then((answer) => {
        if (!answer.ok) return;
        const writable = answer.value.items.filter((team) => team.role !== 'viewer');
        setTeams(writable);
        setTeamId((now) =>
          writable.some((team) => team.id === now) ? now : (writable[0]?.id ?? now),
        );
      });
  }, []);
  return (
    <form
      className="space-y-4"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        const answer = await transport.request<BoardSummary>(`/boards/${board.id}/copies`, {
          method: 'POST',
          body: { name: name.trim(), teamId, visibility, cards },
        });
        setBusy(false);
        if (answer.ok) window.location.assign(cardHref(answer.value.id));
        else toast(problemText(answer.problem), { tone: 'problem' });
      }}
    >
      <div>
        <PartLabel htmlFor={ids.name}>Name of the copy</PartLabel>
        <AppInput
          id={ids.name}
          value={name}
          maxLength={BOARD_LIMITS.boardName}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      {teams.length > 1 && (
        <div>
          <PartLabel htmlFor={ids.team}>Team</PartLabel>
          <AppSelect
            id={ids.team}
            value={teamId}
            onChange={(event) => setTeamId(Number(event.target.value))}
          >
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </AppSelect>
        </div>
      )}
      <VisibilityChoice value={visibility} onChange={setVisibility} />
      <label htmlFor={ids.cards} className="flex cursor-pointer items-center gap-2.5 text-sm">
        <AppCheckbox
          id={ids.cards}
          checked={cards}
          onChange={(event) => setCards(event.target.checked)}
        />
        With its cards
      </label>
      <p className="text-muted-foreground text-xs leading-relaxed">
        Lists, labels, fields and rules always come along. Comments, votes and what was archived
        stay here.
      </p>
      <Button type="submit" size="sm" disabled={busy || !name.trim() || teams.length === 0}>
        <Copy aria-hidden />
        {busy ? 'Copying…' : 'Make the copy'}
      </Button>
    </form>
  );
}

const KEYS: [string[], string][] = [
  [['/'], 'Find cards'],
  [['N'], 'New card, in the list you are in'],
  [['M'], 'This menu'],
  [['Enter'], 'Open the card that has the focus'],
  [['Alt', '↑ ↓'], 'Move that card up or down'],
  [['Alt', '← →'], 'Move it to the list beside'],
  [['Esc'], 'Close what is open'],
];

function Keys() {
  return (
    <dl className="space-y-3 text-sm">
      {KEYS.map(([keys, what]) => (
        <div key={what} className="flex items-center justify-between gap-4">
          <dt className="text-muted-foreground">{what}</dt>
          <dd className="flex shrink-0 gap-1">
            {keys.map((key) => (
              <kbd
                key={key}
                className="rounded-inner bg-foreground/[0.08] px-2 py-0.5 font-medium text-xs ring-1 ring-foreground/10 ring-inset"
              >
                {key}
              </kbd>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

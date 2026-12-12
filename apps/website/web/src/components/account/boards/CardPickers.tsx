import { Ban, Search } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  BOARD_LIMITS,
  type BoardCard,
  type BoardContent,
  type BoardPageOf,
  type BoardSummary,
  type CardDetail,
  type CardStore,
  canWrite,
  fromFields,
  inOrder,
  placeAt,
  previewUrl,
  problemText,
  REMINDERS,
  type RepeatUnit,
  toFields,
  transport,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppCheckbox, AppInput, AppSelect } from '../fields';
import { Spinner } from '../ui';
import { readers, useBoard } from './context';
import { ColorPicker } from './ListSettings';
import { cardsOf } from './moves';
import { Avatar, PartLabel } from './parts';

/** Who is on the card. */
export function PeoplePicker({
  picked,
  onPick,
}: {
  picked: readonly number[];
  onPick: (userId: number, on: boolean) => void;
}) {
  const { content, me } = useBoard();
  const field = useId();
  const [text, setText] = useState('');
  const people = readers(content)
    .filter((person) => person.displayName.toLowerCase().includes(text.trim().toLowerCase()))
    .sort((a, b) => Number(b.userId === me) - Number(a.userId === me));
  return (
    <div className="space-y-2">
      {readers(content).length > 7 && (
        <AppInput
          type="search"
          aria-label="Find a person"
          placeholder="Find a person"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      )}
      <ul className="space-y-0.5">
        {people.map((person) => (
          <li key={person.userId}>
            <label
              htmlFor={`${field}-${person.userId}`}
              className="flex cursor-pointer items-center gap-2.5 rounded-inner px-1.5 py-1.5 text-sm transition-colors hover:bg-foreground/[0.06]"
            >
              <AppCheckbox
                id={`${field}-${person.userId}`}
                checked={picked.includes(person.userId)}
                onChange={(event) => onPick(person.userId, event.target.checked)}
              />
              <Avatar person={person} />
              <span className="min-w-0 truncate">
                {person.displayName}
                {person.userId === me && ' (you)'}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {content.board.visibility === 'private' && (
        <p className="px-1.5 text-muted-foreground text-xs leading-relaxed">
          This board is private. Someone who is not listed has to be added to it first.
        </p>
      )}
    </div>
  );
}

const REPEATS: { unit: RepeatUnit; one: string; many: string }[] = [
  { unit: 'day', one: 'Every day', many: 'days' },
  { unit: 'weekday', one: 'Every weekday', many: 'weekdays' },
  { unit: 'week', one: 'Every week', many: 'weeks' },
  { unit: 'month', one: 'Every month', many: 'months' },
  { unit: 'year', one: 'Every year', many: 'years' },
];

/** "Every 2 weeks". */
export const repeatText = ({ unit, every }: { unit: RepeatUnit; every: number }): string => {
  const words = REPEATS.find((each) => each.unit === unit);
  return every === 1 ? (words?.one ?? 'Repeats') : `Every ${every} ${words?.many ?? ''}`;
};

/** When the card starts and is due, the reminder before it, and how it comes back. */
export function DatesForm({
  card,
  detail,
  cardStore,
  onDone,
}: {
  card: BoardCard;
  detail: CardDetail;
  cardStore: CardStore;
  onDone: () => void;
}) {
  const { store } = useBoard();
  const ids = {
    start: useId(),
    due: useId(),
    time: useId(),
    remind: useId(),
    repeat: useId(),
    every: useId(),
  };
  const tomorrow = () => toFields(new Date(Date.now() + 86_400_000).toISOString()).date;
  const [start, setStart] = useState(card.startAt ? toFields(card.startAt).date : '');
  const [due, setDue] = useState(card.dueAt ? toFields(card.dueAt).date : tomorrow);
  const [time, setTime] = useState(card.dueAt ? toFields(card.dueAt).time : '17:00');
  const [remind, setRemind] = useState(
    detail.remindMinutes === null ? '' : String(detail.remindMinutes),
  );
  const [unit, setUnit] = useState<RepeatUnit | ''>(detail.repeat?.unit ?? '');
  const [every, setEvery] = useState(String(detail.repeat?.every ?? 1));
  const dueAt = fromFields(due, time);
  const startAt = fromFields(start, '00:00');
  const backwards = Boolean(startAt && dueAt && startAt > dueAt);
  const times = Math.min(99, Math.max(1, Math.trunc(Number(every)) || 1));

  const save = async () => {
    onDone();
    const answer = await store.patchCard(card.id, { startAt, dueAt });
    if (!answer.ok) return;
    const minutes = dueAt && remind !== '' ? Number(remind) : null;
    if (minutes !== detail.remindMinutes) await cardStore.setReminder(minutes);
    const repeat = dueAt && unit ? { unit, every: times } : null;
    if (repeat?.unit !== detail.repeat?.unit || repeat?.every !== detail.repeat?.every)
      await cardStore.setRepeat(repeat, -new Date().getTimezoneOffset());
  };
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!backwards) void save();
      }}
    >
      <div>
        <PartLabel htmlFor={ids.start}>Start</PartLabel>
        <AppInput
          id={ids.start}
          type="date"
          value={start}
          onChange={(event) => setStart(event.target.value)}
        />
      </div>
      <div className="grid grid-cols-[1fr_8.25rem] gap-2">
        <div>
          <PartLabel htmlFor={ids.due}>Due</PartLabel>
          <AppInput
            id={ids.due}
            type="date"
            value={due}
            aria-invalid={backwards || undefined}
            onChange={(event) => setDue(event.target.value)}
          />
        </div>
        <div>
          <PartLabel htmlFor={ids.time}>Time</PartLabel>
          <AppInput
            id={ids.time}
            type="time"
            value={time}
            disabled={!due}
            onChange={(event) => setTime(event.target.value)}
          />
        </div>
      </div>
      {backwards && (
        <p role="alert" className="text-destructive text-xs">
          The card would be due before it starts.
        </p>
      )}
      <div>
        <PartLabel htmlFor={ids.remind}>Remind people on the card</PartLabel>
        <AppSelect
          id={ids.remind}
          value={remind}
          disabled={!due}
          onChange={(event) => setRemind(event.target.value)}
        >
          <option value="">No reminder</option>
          {REMINDERS.map(({ minutes, label }) => (
            <option key={minutes} value={minutes}>
              {label}
            </option>
          ))}
        </AppSelect>
      </div>
      <div className={cn(unit && 'grid grid-cols-[1fr_5rem] gap-2')}>
        <div>
          <PartLabel htmlFor={ids.repeat}>Repeat</PartLabel>
          <AppSelect
            id={ids.repeat}
            value={unit}
            disabled={!due}
            onChange={(event) => setUnit(event.target.value as RepeatUnit | '')}
          >
            <option value="">Does not repeat</option>
            {REPEATS.map((each) => (
              <option key={each.unit} value={each.unit}>
                {times > 1 && each.unit === unit ? repeatText({ unit, every: times }) : each.one}
              </option>
            ))}
          </AppSelect>
        </div>
        {unit && (
          <div>
            <PartLabel htmlFor={ids.every}>Every</PartLabel>
            <AppInput
              id={ids.every}
              type="number"
              min={1}
              max={99}
              value={every}
              onChange={(event) => setEvery(event.target.value)}
            />
          </div>
        )}
      </div>
      {unit && (
        <p className="text-muted-foreground text-xs leading-relaxed">
          When the card is marked as done, the next one is made with its new date.
        </p>
      )}
      <div className="flex gap-2 pt-1">
        <Button type="submit" size="sm" disabled={backwards || (!dueAt && !startAt)}>
          Save
        </Button>
        {(card.dueAt || card.startAt) && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              onDone();
              void store.patchCard(card.id, { startAt: null, dueAt: null });
            }}
          >
            Remove the dates
          </Button>
        )}
      </div>
    </form>
  );
}

/** What the card carries on top: a color, or one of its pictures. */
export function CoverPicker({ card, detail }: { card: BoardCard; detail: CardDetail }) {
  const { store } = useBoard();
  const pictures = detail.attachments.filter((each) => each.previewWidth !== null);
  return (
    <div className="space-y-3">
      <div>
        <PartLabel>Color</PartLabel>
        <ColorPicker
          value={card.coverColor}
          none={false}
          onChange={(coverColor) =>
            void store.patchCard(card.id, { coverColor, coverFileId: null })
          }
        />
      </div>
      {pictures.length > 0 ? (
        <div>
          <PartLabel>Pictures on this card</PartLabel>
          <div className="grid grid-cols-3 gap-2">
            {pictures.map((picture) => (
              <button
                key={picture.id}
                type="button"
                aria-label={`Use ${picture.name} as the cover`}
                aria-pressed={card.coverFileId === picture.id}
                onClick={() =>
                  void store.patchCard(card.id, { coverFileId: picture.id, coverColor: null })
                }
                className={cn(
                  'h-14 overflow-hidden rounded-inner ring-1 ring-foreground/15 transition-shadow hover:ring-foreground/50',
                  card.coverFileId === picture.id && 'ring-2 ring-white',
                )}
              >
                <img
                  src={previewUrl(picture.id)}
                  alt=""
                  loading="lazy"
                  className="size-full object-cover"
                />
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-muted-foreground text-xs">
          A picture you add to the card can be its cover too.
        </p>
      )}
      <Button
        size="sm"
        variant="ghost"
        disabled={card.coverColor === null && card.coverFileId === null}
        onClick={() => void store.patchCard(card.id, { coverColor: null, coverFileId: null })}
      >
        <Ban aria-hidden />
        No cover
      </Button>
    </div>
  );
}

/** A board, a list on it and a place in that list. Other boards are read when one is picked. */
export function PlaceForm({
  card,
  mode,
  onDone,
}: {
  card: BoardCard;
  mode: 'move' | 'copy';
  /** True when the card is not on this board any more. */
  onDone: (left: boolean) => void;
}) {
  const { store, content } = useBoard();
  const ids = { board: useId(), list: useId(), at: useId(), title: useId() };
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [boardId, setBoardId] = useState(content.board.id);
  const [other, setOther] = useState<BoardContent | null>(null);
  const [listId, setListId] = useState(card.listId);
  const [at, setAt] = useState<string>('');
  const [title, setTitle] = useState(card.title);
  const here = boardId === content.board.id;
  const target = here ? content : other;
  const lists = inOrder(target?.lists ?? []);
  const list = lists.find((each) => each.id === listId) ?? lists[0];
  const others =
    target && list ? cardsOf(target, list.id).filter((each) => each.id !== card.id) : [];

  useEffect(() => {
    void transport.request<{ items: BoardSummary[] }>('/boards').then((answer) => {
      if (answer.ok) setBoards(answer.value.items.filter((board) => canWrite(board.access)));
    });
  }, []);
  useEffect(() => {
    setOther(null);
    if (here) return;
    let wanted = true;
    void transport.request<BoardContent>(`/boards/${boardId}`).then((answer) => {
      if (wanted && answer.ok) setOther(answer.value);
    });
    return () => {
      wanted = false;
    };
  }, [boardId, here]);

  const save = async () => {
    if (!list) return;
    if (mode === 'copy') {
      onDone(false);
      await store.copyCard(card.id, list.id, title.trim() || undefined);
      return;
    }
    if (here) {
      onDone(false);
      void store.moveCard(card.id, list.id, at === '' ? {} : placeAt(others, Number(at)));
      return;
    }
    const answer = await store.moveCardToBoard(card.id, list.id);
    if (answer.ok) onDone(true);
  };
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {mode === 'copy' && (
        <div>
          <PartLabel htmlFor={ids.title}>Title of the copy</PartLabel>
          <AppInput
            id={ids.title}
            value={title}
            maxLength={BOARD_LIMITS.cardTitle}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>
      )}
      <div>
        <PartLabel htmlFor={ids.board}>Board</PartLabel>
        <AppSelect
          id={ids.board}
          value={boardId}
          onChange={(event) => setBoardId(Number(event.target.value))}
        >
          {(boards.length > 0 ? boards : [content.board]).map((board) => (
            <option key={board.id} value={board.id}>
              {board.name}
            </option>
          ))}
        </AppSelect>
      </div>
      {target === null ? (
        <Spinner label="Reading its lists…" />
      ) : lists.length === 0 ? (
        <p className="text-muted-foreground text-sm">That board has no lists yet.</p>
      ) : (
        <div className={cn(mode === 'move' && here && 'grid grid-cols-[1fr_6rem] gap-2')}>
          <div>
            <PartLabel htmlFor={ids.list}>List</PartLabel>
            <AppSelect
              id={ids.list}
              value={list?.id ?? ''}
              onChange={(event) => {
                setListId(Number(event.target.value));
                setAt('');
              }}
            >
              {lists.map((each) => (
                <option key={each.id} value={each.id}>
                  {each.name}
                </option>
              ))}
            </AppSelect>
          </div>
          {mode === 'move' && here && (
            <div>
              <PartLabel htmlFor={ids.at}>Place</PartLabel>
              <AppSelect id={ids.at} value={at} onChange={(event) => setAt(event.target.value)}>
                <option value="">Last</option>
                {others.map((each, index) => (
                  <option key={each.id} value={index}>
                    {index + 1}
                  </option>
                ))}
              </AppSelect>
            </div>
          )}
        </div>
      )}
      <Button type="submit" size="sm" disabled={!list}>
        {mode === 'move' ? 'Move the card' : 'Make the copy'}
      </Button>
    </form>
  );
}

/** Finds another card and says how the two belong together. */
export function RelateForm({ cardStore, onDone }: { cardStore: CardStore; onDone: () => void }) {
  const { content } = useBoard();
  const ids = { kind: useId(), text: useId() };
  const [kind, setKind] = useState<'relates' | 'blocks'>('relates');
  const [text, setText] = useState('');
  const [hits, setHits] = useState<{ card: BoardCard; boardName: string }[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!text.trim()) {
      setHits(null);
      return;
    }
    let wanted = true;
    const timer = setTimeout(async () => {
      const answer = await transport.request<BoardPageOf<{ card: BoardCard; boardName: string }>>(
        `/cards?q=${encodeURIComponent(text)}&pageSize=8`,
      );
      if (!wanted) return;
      setProblem(answer.ok ? null : problemText(answer.problem));
      if (answer.ok) setHits(answer.value.items.filter(({ card }) => card.id !== cardStore.cardId));
    }, 250);
    return () => {
      wanted = false;
      clearTimeout(timer);
    };
  }, [text, cardStore]);

  return (
    <div className="space-y-3">
      <div>
        <PartLabel htmlFor={ids.kind}>This card</PartLabel>
        <AppSelect
          id={ids.kind}
          value={kind}
          onChange={(event) => setKind(event.target.value as 'relates' | 'blocks')}
        >
          <option value="relates">belongs together with</option>
          <option value="blocks">has to be done before</option>
        </AppSelect>
      </div>
      <div>
        <PartLabel htmlFor={ids.text}>Which card</PartLabel>
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <AppInput
            id={ids.text}
            type="search"
            className="pl-9"
            placeholder="Find it by its words"
            value={text}
            onChange={(event) => setText(event.target.value)}
            autoFocus
          />
        </div>
      </div>
      {problem && (
        <p role="alert" className="text-destructive text-xs">
          {problem}
        </p>
      )}
      {hits && (
        <ul className="space-y-0.5">
          {hits.map(({ card, boardName }) => (
            <li key={card.id}>
              <button
                type="button"
                className="w-full rounded-inner px-2 py-1.5 text-left transition-colors hover:bg-foreground/[0.06]"
                onClick={() => {
                  void cardStore.relate(card.id, kind);
                  onDone();
                }}
              >
                <span className="block truncate text-sm">{card.title}</span>
                <span className="block truncate text-muted-foreground text-xs">
                  #{card.number}
                  {card.boardId !== content.board.id && ` on ${boardName}`}
                </span>
              </button>
            </li>
          ))}
          {hits.length === 0 && (
            <li className="px-2 py-1.5 text-muted-foreground text-sm">No card with those words.</li>
          )}
        </ul>
      )}
    </div>
  );
}

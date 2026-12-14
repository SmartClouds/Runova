import { Loaded, type MailboxDto, type ThreadDto } from '@runova/mail-ui';
import { useCallback, useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Mail } from '@/components/icons';
import { EmptyState, GLASS_PANEL } from '@/components/pageKit';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { type ActionName, undoLast, useAct } from './act';
import { ComposeProvider, useCompose } from './compose';
import { useMailbox, useThreads } from './data';
import { canIn, DeskProvider, starAction, useDesk } from './desk';
import { Help } from './Help';
import { useKeys } from './keys';
import { useLive } from './live';
import { useNews } from './news';
import { findPlace } from './places';
import { focusSearch } from './SearchBox';
import { Sidebar } from './Sidebar';
import type { OpenMenu } from './ThreadActions';
import { ThreadList } from './ThreadList';
import { ThreadView } from './ThreadView';

/** Reading, sorting and writing mail (E162). The address bar says what is open. */
export function Webmail() {
  const box = useMailbox();
  useLive();
  useNews(box.data);
  return (
    <div className="h-full p-2 pt-0">
      <Loaded of={box} rows={8}>
        {(data) => (
          <ComposeProvider>
            <Places box={data} />
          </ComposeProvider>
        )}
      </Loaded>
    </div>
  );
}

function Places({ box }: { box: MailboxDto }) {
  const { place: slug = 'inbox', thread } = useParams();
  const [params] = useSearchParams();
  const { write } = useCompose();
  const { run } = useAct();
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const words = params.get('q') ?? '';
  const place = findPlace(slug, box, words);

  const unread = box.folders.find((folder) => folder.kind === 'inbox')?.unread ?? 0;
  const title = place?.title ?? 'Mail';
  useEffect(() => {
    document.title = `${unread > 0 ? `(${unread}) ` : ''}${title} - Runova Mail`;
  }, [unread, title]);

  if (!place) return <Navigate to="/mail/inbox" replace />;

  const sidebar = (
    <Sidebar
      box={box}
      slug={slug}
      onCompose={() => write()}
      onDropped={(drop, threadIds) =>
        run({
          ...drop,
          threadIds,
          ...(drop.action === 'move' && place.folder && { inFolderId: place.folder.id }),
        })
      }
      onChosen={() => setIsDrawerOpen(false)}
    />
  );
  return (
    <div className="flex h-full min-h-0 gap-2">
      <div className={cn(GLASS_PANEL, 'hidden w-56 shrink-0 md:flex')}>{sidebar}</div>
      <Dialog open={isDrawerOpen} onOpenChange={setIsDrawerOpen}>
        <DialogContent className="inset-y-0 left-0 top-0 block h-full max-h-none w-72 max-w-[85vw] translate-x-0 translate-y-0 rounded-none rounded-r-2xl p-2 pt-12 data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left">
          <DialogHeader className="sr-only">
            <DialogTitle>Folders and labels</DialogTitle>
            <DialogDescription>Choose what to look at.</DialogDescription>
          </DialogHeader>
          {sidebar}
        </DialogContent>
      </Dialog>
      <DeskProvider box={box} place={place} openId={thread}>
        <PlaceView key={`${slug} ${words}`} onPlaces={() => setIsDrawerOpen(true)} />
      </DeskProvider>
    </div>
  );
}

/** The list of a place next to the conversation that is open, and the keys for both. */
function PlaceView({ onPlaces }: { onPlaces: () => void }) {
  const { place, openId, open, act } = useDesk();
  const { write, answer } = useCompose();
  const [params] = useSearchParams();
  const view = place.query.view ?? params.get('view');
  const list = useThreads({ ...place.query, ...(view && { view: String(view) }) });
  const threads = list.data ?? [];

  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [lastChosen, setLastChosen] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [menu, setMenu] = useState<OpenMenu>(null);
  const [answerable, setAnswerable] = useState<string | null>(null);
  const [hasHelp, setHasHelp] = useState(false);

  const at = threads.findIndex((thread) => thread.id === (openId ?? cursor));
  // The one that takes the place of a conversation that went away.
  const [lastAt, setLastAt] = useState(0);
  if (at >= 0 && at !== lastAt) setLastAt(at);

  const select = useCallback(
    (ids: string[], isOn: boolean, upTo?: string) => {
      const order = threads.map((thread) => thread.id);
      const [from, to] = [order.indexOf(lastChosen ?? ''), order.indexOf(upTo ?? '')];
      const all =
        from >= 0 && to >= 0 ? order.slice(Math.min(from, to), Math.max(from, to) + 1) : ids;
      setSelected((before) => {
        const next = new Set(before);
        for (const id of all) {
          if (isOn) next.add(id);
          else next.delete(id);
        }
        return next;
      });
      setLastChosen(ids[0] ?? null);
    },
    [threads, lastChosen],
  );

  function step(by: number) {
    const next = threads[at >= 0 ? at + by : by > 0 ? lastAt : lastAt - 1] ?? threads[at];
    if (!next) return;
    setCursor(next.id);
    if (openId) open(next.id);
    if (by > 0 && at >= threads.length - 3) list.more?.();
  }

  /** What a key is about: what is chosen, or what is open, or where the cursor is. */
  const chosen = threads.filter((thread) => selected.has(thread.id));
  const current = threads[at];
  const meant: ThreadDto[] = chosen.length > 0 ? chosen : current ? [current] : [];
  const can = canIn(place);

  async function does(action: ActionName, isPossible = true) {
    if (!isPossible) return;
    const ids = meant.map((thread) => thread.id);
    if (ids.length === 0 && openId) ids.push(openId);
    if (await act(action, ids)) setSelected(new Set());
  }

  function openMenu(which: 'move' | 'label', isPossible: boolean) {
    if (!isPossible || meant.length === 0) return;
    // A menu hangs on its button, which is there for what is chosen or open.
    if (!openId && chosen.length === 0) select([meant[0]?.id ?? ''], true);
    setMenu(which);
  }

  const close = () => {
    if (chosen.length > 0) setSelected(new Set());
    else if (openId) {
      setCursor(openId);
      open(null);
    }
  };
  const navigate = useNavigate();
  const go = (slug: string) => navigate(`/mail/${slug}`);
  const enter = (event: KeyboardEvent) => {
    // On a button it presses that.
    if (event.key === 'Enter' && (event.target as Element).matches?.('button, a, [role]')) {
      (event.target as HTMLElement).click();
      return;
    }
    if (cursor && !openId) open(cursor);
  };

  useKeys({
    c: () => write(),
    '/': focusSearch,
    '?': () => setHasHelp(true),
    j: () => step(1),
    k: () => step(-1),
    ArrowDown: () => step(1),
    ArrowUp: () => step(-1),
    o: enter,
    Enter: enter,
    u: close,
    Escape: close,
    x: () => current && select([current.id], !selected.has(current.id)),
    e: () => does('archive', can.archive),
    '#': () => does(can.back ? 'delete' : 'trash'),
    Delete: () => does(can.back ? 'delete' : 'trash'),
    '!': () => does('spam', can.spam),
    s: () => does(starAction(meant), can.mark),
    I: () => does('read', can.mark),
    U: () => does('unread', can.mark),
    v: () => openMenu('move', can.move),
    l: () => openMenu('label', can.mark),
    z: undoLast,
    r: () => answerable && answer(answerable, 'reply'),
    a: () => answerable && answer(answerable, 'replyAll'),
    f: () => answerable && answer(answerable, 'forward'),
    'g i': () => go('inbox'),
    'g s': () => go('starred'),
    'g t': () => go('sent'),
    'g d': () => go('drafts'),
    'g e': () => go('archive'),
    'g a': () => go('all'),
  });

  return (
    <>
      <div
        className={cn(
          GLASS_PANEL,
          'min-w-0 flex-1 lg:max-w-96 lg:shrink-0 lg:basis-96',
          openId && 'hidden lg:flex',
        )}
      >
        <ThreadList
          list={list}
          selected={selected}
          cursor={openId ? null : cursor}
          menu={openId && chosen.length === 0 ? null : menu}
          onMenu={setMenu}
          onSelect={select}
          onPlaces={onPlaces}
        />
      </div>
      <div
        className={cn(GLASS_PANEL, 'min-w-0 flex-1', openId ? 'flex' : 'hidden lg:flex')}
        data-testid="reading"
      >
        {openId ? (
          <ThreadView
            key={openId}
            id={openId}
            menu={chosen.length > 0 ? null : menu}
            onMenu={setMenu}
            onAnswerable={setAnswerable}
          />
        ) : (
          <EmptyState
            className="h-full"
            icon={Mail}
            title="Nothing is open"
            description="Choose a conversation to read it. Press ? for the keys."
          />
        )}
      </div>
      {hasHelp ? <Help onClose={() => setHasHelp(false)} /> : null}
    </>
  );
}

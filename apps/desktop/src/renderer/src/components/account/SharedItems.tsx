import type { ShareableGroup } from '@shared/syncTypes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ChevronDown, Layers, LinkOff, Plus, Search, Spinner, Users } from '@/components/icons';
import { FilterChip, SearchPill } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { errorText } from '@/hooks/useAccount';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { iconOf, tintOf } from './shareKinds';

/** From this many items on, the list gets a search box and a filter per kind. */
const TOOLS_FROM = 7;
/**
 * A kind shows this many items until it is opened, so one big kind can't bury the others. It
 * divides by every column count the tile grid uses, so the last row of a closed kind is full.
 */
const PREVIEW = 12;

type Item = ShareableGroup['items'][number];

/**
 * What a team shares, one card per kind (servers, monitors, Vault entries...) with its items as a
 * grid of tiles, two to four across as the room allows. A long list gets a search box and kind
 * filters, and a big kind shows its first dozen items until it is opened.
 */
export function SharedItems({
  teamId,
  canShare,
  onShare,
}: {
  teamId: number;
  /** Whether this person may share and stop sharing in the team. */
  canShare: boolean;
  onShare: () => void;
}): React.JSX.Element {
  const client = useQueryClient();
  const shareable = useQuery({
    queryKey: queryKeys.syncShareable,
    queryFn: () => window.runova.sync.shareable(),
  });
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState<string | null>(null);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Set<string>>(new Set());

  const shared = useMemo<ShareableGroup[]>(
    () =>
      (shareable.data ?? [])
        .map((g) => ({ ...g, items: g.items.filter((i) => i.teamId === teamId) }))
        .filter((g) => g.items.length > 0),
    [shareable.data, teamId],
  );
  const total = shared.reduce((sum, g) => sum + g.items.length, 0);
  const tools = total >= TOOLS_FROM;
  const needle = tools ? filter.trim().toLowerCase() : '';
  const activeKind = tools && shared.some((g) => g.collection === kind) ? kind : null;
  const shown = useMemo<ShareableGroup[]>(
    () =>
      shared
        .filter((g) => activeKind === null || g.collection === activeKind)
        .map((g) => ({
          ...g,
          items: g.items.filter((i) => i.title.toLowerCase().includes(needle)),
        }))
        .filter((g) => g.items.length > 0),
    [shared, activeKind, needle],
  );

  const refresh = () => client.invalidateQueries({ queryKey: queryKeys.syncShareable });
  const move = (collection: string, item: Item, to: number | null) =>
    window.runova.sync.share({ collection, itemId: item.id, teamId: to });

  const unshare = async (collection: string, item: Item) => {
    const key = `${collection}/${item.id}`;
    setPending((current) => new Set(current).add(key));
    try {
      await move(collection, item, null);
      toast.success(`Stopped sharing ${item.title}.`, {
        action: {
          label: 'Undo',
          onClick: () =>
            void move(collection, item, teamId).then(refresh, (error: unknown) =>
              toast.error(errorText(error)),
            ),
        },
      });
      await refresh();
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setPending((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  };

  const toggleOpen = (collection: string) =>
    setOpened((current) => {
      const next = new Set(current);
      if (next.has(collection)) next.delete(collection);
      else next.add(collection);
      return next;
    });

  return (
    <div className="@container grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <p className="text-sm font-medium">Shared items</p>
          {total > 0 && (
            <span
              aria-label={`${total} shared ${total === 1 ? 'item' : 'items'}`}
              className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary/12 px-1.5 text-[11px] font-semibold text-primary tabular-nums"
            >
              {total}
            </span>
          )}
        </div>
        {canShare && total > 0 && (
          <Button shape="pill" size="sm" onClick={onShare}>
            <Plus /> Share something
          </Button>
        )}
      </div>

      {tools && (
        <div className="flex flex-wrap items-center gap-2">
          <SearchPill
            label="Find a shared item"
            clearLabel="Clear filter"
            placeholder="Find a shared item"
            value={filter}
            onValueChange={setFilter}
            className="w-full @lg:w-56"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <FilterChip
              active={activeKind === null}
              onClick={() => setKind(null)}
              icon={<Layers />}
            >
              All <Count>{total}</Count>
            </FilterChip>
            {shared.map((g) => {
              const Icon = iconOf(g.collection);
              return (
                <FilterChip
                  key={g.collection}
                  active={activeKind === g.collection}
                  onClick={() => setKind(activeKind === g.collection ? null : g.collection)}
                  icon={<Icon />}
                >
                  {g.label} <Count>{g.items.length}</Count>
                </FilterChip>
              );
            })}
          </div>
        </div>
      )}

      {shareable.isLoading ? (
        <LoadingCards />
      ) : total === 0 ? (
        <Empty
          icon={<Users />}
          title="Nothing shared yet"
          hint="Servers, passwords, environments and monitors you share show up on every member’s computer."
          action={
            canShare && (
              <Button shape="pill" size="sm" onClick={onShare}>
                <Plus /> Share something
              </Button>
            )
          }
        />
      ) : shown.length === 0 ? (
        <Empty
          icon={<Search />}
          title={`Nothing matches “${filter.trim()}”`}
          hint={activeKind === null ? 'Try another name.' : 'Try another name, or pick All above.'}
          action={
            <Button shape="pill" size="sm" variant="soft" onClick={() => setFilter('')}>
              Clear the search
            </Button>
          }
        />
      ) : (
        <div className="grid gap-3">
          {shown.map((g) => (
            <KindCard
              key={g.collection}
              group={g}
              needle={needle}
              open={needle !== '' || opened.has(g.collection)}
              onToggle={() => toggleOpen(g.collection)}
              pending={pending}
              onUnshare={canShare ? (item) => unshare(g.collection, item) : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function Count({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <span className="tabular-nums opacity-60">{children}</span>;
}

function KindCard({
  group,
  needle,
  open,
  onToggle,
  pending,
  onUnshare,
}: {
  group: ShareableGroup;
  needle: string;
  open: boolean;
  onToggle: () => void;
  pending: Set<string>;
  onUnshare?: (item: Item) => void;
}): React.JSX.Element {
  const Icon = iconOf(group.collection);
  const visible = open ? group.items : group.items.slice(0, PREVIEW);
  const hidden = group.items.length - PREVIEW;
  return (
    <section
      aria-label={group.label}
      className="rounded-xl bg-foreground/[0.025] p-2 ring-1 ring-inset ring-foreground/[0.07]"
    >
      <div className="flex items-center gap-2.5 px-1 pt-0.5 pb-2">
        <span
          aria-hidden="true"
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-lg [&_svg]:size-3.5',
            tintOf(group.collection),
          )}
        >
          <Icon />
        </span>
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold">{group.label}</h3>
        <span className="rounded-full bg-foreground/[0.06] px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
          {group.items.length}
        </span>
      </div>
      <ul className="grid gap-1.5 @md:grid-cols-2 @2xl:grid-cols-3 @5xl:grid-cols-4">
        {visible.map((item) => {
          const busy = pending.has(`${group.collection}/${item.id}`);
          return (
            <li
              key={item.id}
              data-testid="shared-item"
              data-title={item.title}
              className="group/row flex h-9 min-w-0 items-center gap-2 rounded-lg bg-foreground/[0.03] pr-1 pl-2.5 ring-1 ring-inset ring-foreground/[0.05] transition-colors hover:bg-foreground/[0.06] hover:ring-foreground/[0.1]"
            >
              <span
                aria-hidden="true"
                className="size-1.5 shrink-0 rounded-full bg-foreground/20 transition-colors group-hover/row:bg-primary/70"
              />
              <span
                title={item.title}
                className="min-w-0 flex-1 truncate text-[13px] text-foreground/90"
              >
                <Highlight text={item.title} needle={needle} />
              </span>
              {onUnshare && (
                <button
                  type="button"
                  aria-label={`Stop sharing ${item.title}`}
                  title="Stop sharing"
                  disabled={busy}
                  onClick={() => onUnshare(item)}
                  className={cn(
                    'flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-all hover:bg-destructive/15 hover:text-destructive focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default [&_svg]:size-3.5',
                    busy ? 'opacity-100' : 'opacity-0 group-hover/row:opacity-100',
                  )}
                >
                  {busy ? <Spinner className="animate-spin" /> : <LinkOff />}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {hidden > 0 && needle === '' && (
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="mt-1 flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground [&_svg]:size-3"
        >
          {open ? 'Show fewer' : `Show ${hidden} more`}
          <ChevronDown className={cn('transition-transform', open && 'rotate-180')} />
        </button>
      )}
    </section>
  );
}

/** The title with the searched part picked out, so a hit is easy to spot in a long list. */
function Highlight({ text, needle }: { text: string; needle: string }): React.JSX.Element {
  const at = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-[3px] bg-primary/20 px-px text-foreground">
        {text.slice(at, at + needle.length)}
      </mark>
      {text.slice(at + needle.length)}
    </>
  );
}

function Empty({
  icon,
  title,
  hint,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  action?: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl bg-foreground/[0.02] px-6 py-8 text-center ring-1 ring-inset ring-foreground/[0.06]">
      <div className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20 [&_svg]:size-4">
        {icon}
      </div>
      <div className="grid gap-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="max-w-sm text-xs text-muted-foreground">{hint}</p>
      </div>
      {action}
    </div>
  );
}

function LoadingCards(): React.JSX.Element {
  return (
    <div className="grid gap-3 @2xl:grid-cols-2" aria-label="Loading">
      {[0, 1].map((card) => (
        <div
          key={card}
          className="grid gap-2 rounded-xl p-3 ring-1 ring-inset ring-foreground/[0.07]"
        >
          <Skeleton className="h-6 w-32 rounded-lg" />
          {[70, 52, 61].map((width) => (
            <Skeleton key={width} className="h-3.5 rounded-full" style={{ width: `${width}%` }} />
          ))}
        </div>
      ))}
    </div>
  );
}

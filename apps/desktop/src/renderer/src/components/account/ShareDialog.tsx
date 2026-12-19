import type { ShareableGroup, TeamView } from '@shared/syncTypes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  Blocks,
  Bolt,
  Bug,
  Database,
  File,
  FileCog,
  FolderKanban,
  Key,
  Monitor,
  Search,
  Send,
  SettingsIcon,
  Sparkles,
  Spinner,
  TerminalSquare,
  Users,
  X,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { errorText } from '@/hooks/useAccount';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';

type Glyph = typeof File;

/** The glyph of each shareable collection, so a long mixed list scans by kind at a glance. */
const KIND_ICON: Record<string, Glyph> = {
  projects: FolderKanban,
  environments: FileCog,
  'ssh-servers': TerminalSquare,
  'rdp-servers': Monitor,
  'database-connections': Database,
  'vault-entries': Key,
  'health-targets': Bolt,
  'api-collections': Send,
  'error-tracking': Bug,
  'prompt-templates': Sparkles,
  blueprints: Blocks,
  settings: SettingsIcon,
};

const iconOf = (collection: string): Glyph => KIND_ICON[collection] ?? File;

/** One key per item across collections; the NUL can't appear in a collection id. */
const keyOf = (collection: string, itemId: string) => `${collection}\u0000${itemId}`;

/** Pick items from any shareable collection and move them into the team. */
export function ShareDialog({
  team,
  onClose,
}: {
  team: TeamView;
  onClose: () => void;
}): React.JSX.Element {
  const client = useQueryClient();
  const shareable = useQuery({
    queryKey: queryKeys.syncShareable,
    queryFn: () => window.runova.sync.shareable(),
  });
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  // Everything that is still the person's own, before the search and the kind tab narrow it.
  const own = useMemo<ShareableGroup[]>(
    () =>
      (shareable.data ?? [])
        .map((g) => ({ ...g, items: g.items.filter((i) => i.teamId === null) }))
        .filter((g) => g.items.length > 0),
    [shareable.data],
  );
  const total = own.reduce((sum, g) => sum + g.items.length, 0);
  const activeKind = own.some((g) => g.collection === kind) ? kind : null;
  const groups = useMemo<ShareableGroup[]>(() => {
    const needle = filter.trim().toLowerCase();
    return own
      .filter((g) => activeKind === null || g.collection === activeKind)
      .map((g) => ({
        ...g,
        items: g.items.filter((i) => i.title.toLowerCase().includes(needle)),
      }))
      .filter((g) => g.items.length > 0);
  }, [own, filter, activeKind]);

  const toggle = (key: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const setGroup = (group: ShareableGroup, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      for (const i of group.items) {
        const key = keyOf(group.collection, i.id);
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });

  const share = async () => {
    setBusy(true);
    try {
      for (const key of picked) {
        const [collection, itemId] = key.split('\u0000') as [string, string];
        await window.runova.sync.share({ collection, itemId, teamId: team.id });
      }
      toast.success(
        `Shared ${picked.size} ${picked.size === 1 ? 'item' : 'items'} with ${team.name}.`,
      );
      void client.invalidateQueries({ queryKey: queryKeys.syncShareable });
      onClose();
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl gap-0 overflow-hidden p-0">
        {/* A soft green glow behind the header, the one flourish of the dialog. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 h-48 w-[120%] -translate-x-1/2 rounded-[100%] bg-[radial-gradient(closest-side,hsl(var(--primary)/0.16),transparent)]"
        />
        <DialogHeader className="relative flex-row items-start gap-4 px-6 pt-6 pb-5">
          <div className="relative flex size-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/30 to-primary/5 text-primary shadow-[0_0_24px_-6px_hsl(var(--primary)/0.6)] ring-1 ring-primary/30 ring-inset">
            <Users className="size-5" />
          </div>
          <div className="grid min-w-0 gap-1.5 pr-6">
            <DialogTitle className="truncate text-[17px] leading-tight tracking-tight">
              Share with <span className="text-primary">{team.name}</span>
            </DialogTitle>
            <DialogDescription className="text-[13px] leading-relaxed">
              Shared items move into the team: every member gets them, and they leave your own list.
              Stop sharing to bring one back.
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="relative flex min-h-0 flex-col">
          <div className="grid gap-3 px-6 pb-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Find"
                placeholder="Find a project, server, key..."
                className="h-10 pr-9 pl-9"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              {filter && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setFilter('')}
                  className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>
            {own.length > 1 && (
              <div
                role="tablist"
                aria-label="Kinds"
                className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pr-8 pb-0.5 [mask-image:linear-gradient(to_right,#000_calc(100%-2.5rem),transparent)] [scrollbar-width:none]"
              >
                <KindTab
                  label="All"
                  count={total}
                  selected={activeKind === null}
                  onSelect={() => setKind(null)}
                />
                {own.map((g) => (
                  <KindTab
                    key={g.collection}
                    label={g.label}
                    count={g.items.length}
                    icon={iconOf(g.collection)}
                    selected={activeKind === g.collection}
                    onSelect={() => setKind(g.collection)}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="relative min-h-0 border-y border-foreground/[0.06] bg-foreground/[0.015]">
            <div className="h-[19rem] overflow-y-auto px-3 pb-3">
              {shareable.isLoading ? (
                <LoadingRows />
              ) : total === 0 ? (
                <EmptyState
                  title="Everything is shared already"
                  hint="New projects, servers and keys you add show up here."
                />
              ) : groups.length === 0 ? (
                <EmptyState
                  title={`Nothing matches “${filter.trim()}”`}
                  hint={
                    activeKind === null
                      ? 'Try another name.'
                      : 'Try another name, or pick All above.'
                  }
                />
              ) : (
                groups.map((g) => (
                  <Group
                    key={g.collection}
                    group={g}
                    picked={picked}
                    onToggle={toggle}
                    onGroup={(on) => setGroup(g, on)}
                  />
                ))
              )}
            </div>
          </div>
        </div>

        <DialogFooter className="items-center gap-3 px-6 py-4 sm:justify-between">
          <div className="flex min-w-0 items-center gap-2 text-[13px]" aria-live="polite">
            {picked.size > 0 ? (
              <>
                <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-primary/15 px-2 font-semibold text-primary tabular-nums">
                  {picked.size}
                </span>
                <span className="sr-only">{`${picked.size} selected`}</span>
                <span aria-hidden="true" className="text-foreground/80">
                  selected
                </span>
                <button
                  type="button"
                  aria-label="Clear selection"
                  onClick={() => setPicked(new Set())}
                  className="ml-1 cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
                >
                  Clear
                </button>
              </>
            ) : (
              <span className="text-muted-foreground">Pick what to share</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button shape="pill" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              shape="pill"
              className="min-w-28"
              disabled={busy || picked.size === 0}
              onClick={share}
            >
              {busy ? <Spinner className="animate-spin" /> : <Send />}
              {busy ? 'Sharing…' : `Share ${picked.size || ''}`.trim()}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function KindTab({
  label,
  count,
  icon: Icon,
  selected,
  onSelect,
}: {
  label: string;
  count: number;
  icon?: Glyph;
  selected: boolean;
  onSelect: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onSelect}
      className={cn(
        'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-all duration-150 [&_svg]:size-3',
        selected
          ? 'bg-primary/15 text-primary ring-1 ring-primary/35 ring-inset'
          : 'bg-foreground/[0.04] text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground',
      )}
    >
      {Icon && <Icon />}
      {label}
      <span
        className={cn('tabular-nums', selected ? 'text-primary/70' : 'text-muted-foreground/60')}
      >
        {count}
      </span>
    </button>
  );
}

function Group({
  group,
  picked,
  onToggle,
  onGroup,
}: {
  group: ShareableGroup;
  picked: Set<string>;
  onToggle: (key: string) => void;
  onGroup: (on: boolean) => void;
}): React.JSX.Element {
  const Icon = iconOf(group.collection);
  const keys = group.items.map((i) => keyOf(group.collection, i.id));
  const pickedHere = keys.filter((k) => picked.has(k)).length;
  const all = pickedHere === keys.length;
  return (
    <section aria-label={group.label}>
      <div className="sticky top-0 z-10 -mx-3 flex items-center gap-2 bg-popover px-5 pt-3 pb-2 shadow-[0_6px_8px_-6px_hsl(var(--popover))]">
        <Icon className="size-3 text-muted-foreground/70" />
        <h3 className="text-[10.5px] font-semibold tracking-[0.09em] text-muted-foreground/80 uppercase">
          {group.label}
        </h3>
        <span className="text-[10.5px] text-muted-foreground/50 tabular-nums">
          {pickedHere > 0 ? `${pickedHere} of ${keys.length}` : keys.length}
        </span>
        <button
          type="button"
          aria-label={`${all ? 'Clear' : 'Select all'} ${group.label}`}
          onClick={() => onGroup(!all)}
          className="ml-auto cursor-pointer rounded-full px-2 py-0.5 text-[11px] font-medium text-primary/80 transition-colors hover:bg-primary/10 hover:text-primary"
        >
          {all ? 'Clear' : 'Select all'}
        </button>
      </div>
      <ul className="grid gap-1">
        {group.items.map((i) => {
          const key = keyOf(group.collection, i.id);
          const on = picked.has(key);
          return (
            <li key={key}>
              <label
                className={cn(
                  'group/row flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-all duration-150',
                  on
                    ? 'bg-primary/[0.08] ring-1 ring-primary/25 ring-inset'
                    : 'hover:bg-foreground/[0.04]',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors [&_svg]:size-3.5',
                    on
                      ? 'bg-primary/20 text-primary'
                      : 'bg-foreground/[0.05] text-muted-foreground group-hover/row:text-foreground/80',
                  )}
                >
                  <Icon />
                </span>
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate text-sm transition-colors',
                    on ? 'font-medium text-foreground' : 'text-foreground/85',
                  )}
                >
                  {i.title}
                </span>
                <Checkbox checked={on} onCheckedChange={() => onToggle(key)} />
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function EmptyState({ title, hint }: { title: string; hint: string }): React.JSX.Element {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl bg-foreground/[0.04] text-muted-foreground ring-1 ring-foreground/[0.06] ring-inset">
        <Search className="size-4" />
      </div>
      <div className="grid gap-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
    </div>
  );
}

function LoadingRows(): React.JSX.Element {
  return (
    <div className="grid gap-1.5 pt-4" aria-label="Loading">
      {[72, 56, 64, 48, 60].map((width) => (
        <div key={width} className="flex items-center gap-3 px-2.5 py-2">
          <Skeleton className="size-8 rounded-lg" />
          <Skeleton className="h-3.5 rounded-full" style={{ width: `${width}%` }} />
        </div>
      ))}
    </div>
  );
}

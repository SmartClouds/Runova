import type { Project } from '@runova/core';
import type { GitStashEntry, WorkspaceGitState } from '@shared/apiTypes';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Archive, Copy, Spinner, Trash2, Undo } from '@/components/icons';
import { Chip, EmptyState } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { StashMenu, useStashes } from '../StashesSection';
import type { GitActions } from '../useWorkspaceGit';
import { CommitFiles } from './CommitFiles';
import { ListHeading, LocalSplit } from './localParts';

/**
 * A stash's message without git's prefix: "WIP on main: abc1234 Fix it" reads "Fix it", and
 * "On main: my note" reads "my note". The branch it was made on comes back separately.
 */
export function stashTitle(message: string): { title: string; branch: string | null } {
  const match = /^(?:WIP on|On) ([^:]+): (?:[0-9a-f]{7,40} )?(.*)$/i.exec(message);
  if (!match) return { title: message, branch: null };
  return { title: match[2]?.trim() || message, branch: match[1] ?? null };
}

/** Every stash on the left; the picked one's files and diffs on the right, with pop, apply, drop. */
export function StashesTab({
  project,
  state,
  actions,
}: {
  project: Project;
  state: WorkspaceGitState;
  actions: GitActions;
}): React.JSX.Element {
  const stashes = useStashes(project.id, state.isRepo);
  const [pickedRef, setPickedRef] = useState<string | null>(null);
  const entries = stashes.data ?? [];
  const picked = entries.find((s) => s.ref === pickedRef) ?? entries[0] ?? null;

  if (stashes.isPending) {
    return (
      <LocalSplit
        list={
          <div className="space-y-1.5 p-3" aria-busy>
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-12 rounded-lg" />
            ))}
          </div>
        }
        detail={null}
      />
    );
  }

  if (entries.length === 0) {
    return (
      <EmptyState
        icon={Archive}
        title="Nothing stashed"
        description={
          <span className="block max-w-sm">
            Stash work in progress to get a clean tree for a quick fix, then pop it back when you
            are ready.
          </span>
        }
        action={<StashMenu project={project} state={state} actions={actions} />}
        className="flex-1"
      />
    );
  }

  return (
    <LocalSplit
      list={
        <>
          <ListHeading
            icon={Archive}
            title="Stashes"
            meta={`${entries.length} ${entries.length === 1 ? 'stash' : 'stashes'}, newest first`}
            actions={<StashMenu project={project} state={state} actions={actions} />}
          />
          <ul aria-label="Stashes" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
            {entries.map((stash) => (
              <li key={stash.ref}>
                <StashButton
                  stash={stash}
                  selected={stash.ref === picked?.ref}
                  onSelect={() => setPickedRef(stash.ref)}
                />
              </li>
            ))}
          </ul>
        </>
      }
      detail={
        picked ? (
          <StashDetails key={picked.hash} project={project} stash={picked} actions={actions} />
        ) : null
      }
    />
  );
}

function StashButton({
  stash,
  selected,
  onSelect,
}: {
  stash: GitStashEntry;
  selected: boolean;
  onSelect: () => void;
}): React.JSX.Element {
  const { title, branch } = stashTitle(stash.message);
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      onClick={onSelect}
      className={cn(
        'flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60',
        selected
          ? 'bg-foreground/[0.09] ring-1 ring-inset ring-foreground/[0.14]'
          : 'hover:bg-foreground/[0.06]',
      )}
    >
      <span
        className={cn(
          'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md',
          stash.index === 0
            ? 'bg-primary/12 text-primary'
            : 'bg-foreground/[0.06] text-muted-foreground',
        )}
      >
        <Archive className="h-3 w-3" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] font-medium">{title}</span>
        <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
          <span className="font-mono">{stash.ref}</span>
          {branch ? (
            <>
              {' · on '}
              <span className="font-mono">{branch}</span>
            </>
          ) : null}
        </span>
      </span>
    </button>
  );
}

function StashDetails({
  project,
  stash,
  actions,
}: {
  project: Project;
  stash: GitStashEntry;
  actions: GitActions;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const [running, setRunning] = useState<'pop' | 'apply' | 'drop' | null>(null);
  const { title, branch } = stashTitle(stash.message);

  async function run(kind: 'pop' | 'apply' | 'drop', fn: () => Promise<void>): Promise<void> {
    if (running) return;
    setRunning(kind);
    try {
      await fn();
      void queryClient.invalidateQueries({ queryKey: queryKeys.gitWorkspaceState(project.id) });
    } finally {
      setRunning(null);
    }
  }

  async function drop(): Promise<void> {
    const ok = await confirmDialog({
      title: `Drop ${stash.ref}?`,
      description: stash.message,
      confirmLabel: 'Drop stash',
      variant: 'destructive',
    });
    if (ok) await run('drop', () => actions.stashDrop(stash.ref));
  }

  const spinner = <Spinner className="animate-spin motion-reduce:animate-none" />;

  return (
    <section aria-label={`Stash ${stash.ref}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-start gap-3 px-6 pb-4 pt-5 shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)]">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold tracking-tight">{title}</h2>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Chip className="font-mono">{stash.ref}</Chip>
            {branch ? (
              <span>
                Made on <span className="font-mono text-foreground/80">{branch}</span>
              </span>
            ) : null}
            {stash.untrackedHash ? <Chip tone="primary">With untracked files</Chip> : null}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <SimpleTooltip label="Restore it and drop the stash">
            <Button
              size="sm"
              shape="pill"
              disabled={running !== null}
              onClick={() => void run('pop', () => actions.stashRestore('pop', stash.ref))}
            >
              {running === 'pop' ? spinner : <Undo />}
              Pop
            </Button>
          </SimpleTooltip>
          <SimpleTooltip label="Restore it but keep the stash">
            <Button
              size="sm"
              shape="pill"
              variant="soft"
              disabled={running !== null}
              onClick={() => void run('apply', () => actions.stashRestore('apply', stash.ref))}
            >
              {running === 'apply' ? spinner : <Copy />}
              Apply
            </Button>
          </SimpleTooltip>
          <SimpleTooltip label="Throw it away without restoring it">
            <Button
              size="sm"
              shape="pill"
              variant="ghost"
              disabled={running !== null}
              onClick={() => void drop()}
              className="hover:bg-destructive/10 hover:text-destructive"
            >
              {running === 'drop' ? spinner : <Trash2 />}
              Drop
            </Button>
          </SimpleTooltip>
        </div>
      </div>
      <CommitFiles
        project={project}
        groups={[
          { hash: stash.hash, label: `Files in ${stash.ref}`, title: 'Changes' },
          ...(stash.untrackedHash
            ? [
                {
                  hash: stash.untrackedHash,
                  label: `Untracked files in ${stash.ref}`,
                  title: 'Untracked files',
                },
              ]
            : []),
        ]}
      />
    </section>
  );
}

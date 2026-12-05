import { type Project, parseScopeId, type WorktreeInfo } from '@runova/core';
import { useQuery } from '@tanstack/react-query';
import { type ComponentType, type ReactNode, useMemo, useState } from 'react';
import { FolderTree, Plus } from '@/components/icons';
import { Chip, EmptyState } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { useWorktrees } from '@/hooks/useWorktrees';
import { queryKeys } from '@/lib/queryKeys';
import { timeAgo } from '@/lib/time';
import { cn } from '@/lib/utils';
import { worktreeLabel } from '@/lib/workspace/scope';
import { useWorktreeCommands, type WorktreeCommands } from '../../worktrees/useWorktreeCommands';
import { WorktreeMenuItems } from '../../worktrees/WorktreeMenuItems';
import { WorktreesSection } from '../../worktrees/WorktreesSection';
import { HeaderButton } from '../HeaderButton';
import { ListHeading, LocalSplit, PickHint } from './localParts';

/**
 * The worktree commands, but every one that lands in a workspace closes the dialog first, since
 * that workspace is behind it.
 */
function useLeavingCommands(onLeave: () => void): WorktreeCommands {
  const base = useWorktreeCommands();
  return useMemo(() => {
    const leave =
      <A extends unknown[]>(run: (...args: A) => void) =>
      (...args: A): void => {
        onLeave();
        run(...args);
      };
    return {
      ...base,
      open: leave(base.open),
      openMain: leave(base.openMain),
      pullRequest: leave(base.pullRequest),
      newAgent: leave(base.newAgent),
      newShell: leave(base.newShell),
    };
  }, [base, onLeave]);
}

/** Every worktree on the left, the picked one's state and actions on the right. */
export function WorktreesTab({
  project,
  onLeave,
}: {
  project: Project;
  /** Closes the dialog, for anything that opens a workspace. */
  onLeave: () => void;
}): React.JSX.Element {
  const { projectId, worktreeId } = parseScopeId(project.id);
  const commands = useLeavingCommands(onLeave);
  const worktrees = useWorktrees(projectId).data;
  const projects = useQuery({
    queryKey: queryKeys.projects,
    queryFn: () => window.runova.projects.list(),
  }).data;
  // Commands need the project itself; inside a worktree `project` is the worktree's view of it.
  const parent = projects?.find((p) => p.id === projectId) ?? (worktreeId ? null : project);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const list = worktrees ?? [];
  const picked = list.find((w) => w.id === pickedId) ?? list[0] ?? null;
  const dirty = list.filter((w) => (w.status?.changes ?? 0) > 0).length;

  // Inside a worktree the list still has the main checkout to offer, so only the main checkout
  // with none at all gets the one large explanation.
  if (worktrees && list.length === 0 && !worktreeId) {
    return (
      <EmptyState
        icon={FolderTree}
        title="No worktrees yet"
        description={
          <span className="block max-w-md">
            Work on several branches at once. Each worktree gets its own folder, terminals and
            agents, so parallel tasks never touch each other's files.
          </span>
        }
        action={
          <Button size="sm" shape="pill" onClick={() => commands.create({ projectId })}>
            <Plus />
            New worktree
          </Button>
        }
        className="flex-1"
      />
    );
  }

  return (
    <LocalSplit
      list={
        <>
          <ListHeading
            icon={FolderTree}
            title="Worktrees"
            meta={
              worktrees
                ? `${list.length} worktree${list.length === 1 ? '' : 's'}${dirty > 0 ? ` · ${dirty} with changes` : ''}`
                : 'Reading worktrees…'
            }
            actions={
              <HeaderButton label="New worktree" onClick={() => commands.create({ projectId })}>
                <Plus className="h-3 w-3" />
              </HeaderButton>
            }
          />
          <div className="min-h-0 flex-1 overflow-y-auto pt-1.5">
            <WorktreesSection
              project={project}
              commands={commands}
              selection={{
                selected: picked?.id ?? null,
                onSelect: (worktree) => setPickedId(worktree.id),
              }}
            />
          </div>
        </>
      }
      detail={
        picked && parent ? (
          <WorktreeDetails
            key={picked.id}
            project={parent}
            worktree={picked}
            current={picked.id === worktreeId}
            commands={commands}
          />
        ) : worktrees ? (
          <PickHint
            icon={FolderTree}
            title="One folder per task"
            description="Each worktree is its own checkout with its own terminals and agents, so parallel work never collides."
          />
        ) : null
      }
    />
  );
}

/** A worktree action as a pill button, so the shared menu items work outside a menu too. */
function ActionItem({
  onSelect,
  disabled,
  tone,
  children,
}: {
  onSelect?: (event: Event) => void;
  disabled?: boolean;
  tone?: 'default' | 'danger';
  children?: ReactNode;
}): React.JSX.Element {
  return (
    <Button
      size="sm"
      shape="pill"
      variant="soft"
      disabled={disabled}
      onClick={(event) => onSelect?.(event.nativeEvent)}
      className={cn(
        tone === 'danger' && 'text-destructive hover:bg-destructive/10 hover:text-destructive',
      )}
    >
      {children}
    </Button>
  );
}

function ActionBreak(): React.JSX.Element {
  return <span aria-hidden className="basis-full" />;
}

function StatTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: ReactNode;
  tone?: 'warning' | 'primary' | 'success';
}): React.JSX.Element {
  return (
    <li className="rounded-xl bg-foreground/[0.035] px-4 py-3 ring-1 ring-inset ring-foreground/[0.06]">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p
        className={cn(
          'mt-1 text-2xl font-semibold tabular-nums tracking-tight',
          tone === 'warning' && 'text-warning',
          tone === 'primary' && 'text-primary',
          tone === 'success' && 'text-success',
        )}
      >
        {value}
      </p>
    </li>
  );
}

function WorktreeDetails({
  project,
  worktree,
  current,
  commands,
}: {
  project: Project;
  worktree: WorktreeInfo;
  current: boolean;
  commands: WorktreeCommands;
}): React.JSX.Element {
  const label = worktreeLabel(worktree);
  const base = worktree.baseBranch ?? 'base';
  const status = worktree.status;
  return (
    <section
      aria-label={`Worktree ${label}`}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="flex items-start gap-3 px-6 pb-4 pt-5 shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)]">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/20 to-primary/5 text-primary ring-1 ring-inset ring-primary/20">
          <FolderTree className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 truncate font-mono text-lg font-semibold tracking-tight">
              {label}
            </h2>
            {current ? <Chip tone="primary">This workspace</Chip> : null}
            {worktree.missing ? <Chip tone="warning">Folder missing</Chip> : null}
            {worktree.locked ? (
              <SimpleTooltip label={worktree.lockReason ?? 'Locked with git worktree lock'}>
                <Chip>Locked</Chip>
              </SimpleTooltip>
            ) : null}
            {!worktree.createdByApp ? <Chip>Added outside Runova</Chip> : null}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {worktree.baseBranch ? (
              <>
                From <span className="font-mono text-foreground/80">{worktree.baseBranch}</span>
                {' · '}
              </>
            ) : null}
            Created {timeAgo(worktree.createdAt)}
          </p>
          <p className="mt-1.5 truncate font-mono text-[11px] text-muted-foreground" dir="rtl">
            <bdi>{worktree.path}</bdi>
          </p>
        </div>
      </div>

      <div className="space-y-6 px-6 py-5">
        {status ? (
          <ul
            aria-label={`Where ${label} stands`}
            className="grid grid-cols-2 gap-2.5 lg:grid-cols-4"
          >
            <StatTile
              label="Uncommitted"
              value={status.changes}
              tone={status.changes > 0 ? 'warning' : undefined}
            />
            <StatTile
              label={`Ahead of ${base}`}
              value={status.ahead}
              tone={status.ahead > 0 ? 'primary' : undefined}
            />
            <StatTile label={`Behind ${base}`} value={status.behind} />
            <StatTile
              label="Merged"
              value={status.merged ? 'Yes' : 'Not yet'}
              tone={status.merged ? 'success' : undefined}
            />
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            Git could not read this worktree{worktree.missing ? ': its folder is gone.' : '.'}
          </p>
        )}
        <div className="flex flex-wrap gap-1.5 [&_svg]:size-3.5">
          <WorktreeMenuItems
            project={project}
            worktree={worktree}
            commands={commands}
            Item={ActionItem as ComponentType<Parameters<typeof ActionItem>[0]>}
            Separator={ActionBreak}
            showOpen={!current}
          />
        </div>
      </div>
    </section>
  );
}

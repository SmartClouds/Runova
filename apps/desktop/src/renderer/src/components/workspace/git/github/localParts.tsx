import type { Project } from '@runova/core';
import type { GitDiffSide } from '@shared/apiTypes';
import { lazy, Suspense, useMemo } from 'react';
import { EmptyState } from '@/components/pageKit';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { WorkspaceDiffTab } from '@/stores/workspaceStore';
import type { DiffHost } from '../DiffTab';

/**
 * Pieces the GitHub view's local sections share: the list-and-detail split the GitHub sections
 * use too, the heading over a list, and a diff shown right in the dialog.
 */

const DiffTab = lazy(() => import('../DiffTab'));

const HAIRLINE_RIGHT = 'md:shadow-[inset_-1px_0_0_hsl(var(--border)/0.6)]';
const HAIRLINE_BELOW = 'shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)]';

/** A list on the left and what is picked in it on the right; stacked when the dialog is narrow. */
export function LocalSplit({
  list,
  detail,
  listClassName,
}: {
  list: React.ReactNode;
  detail: React.ReactNode;
  listClassName?: string;
}): React.JSX.Element {
  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <div
        className={cn(
          'flex max-h-[45%] min-h-0 shrink-0 flex-col md:max-h-none md:w-[22rem]',
          HAIRLINE_BELOW,
          'md:shadow-none',
          HAIRLINE_RIGHT,
          listClassName,
        )}
      >
        {list}
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{detail}</div>
    </div>
  );
}

/** The title row over a list: what it is, a line about it, and its buttons. */
export function ListHeading({
  icon: Icon,
  title,
  meta,
  actions,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className={cn('flex h-14 shrink-0 items-center gap-2.5 px-4', HAIRLINE_BELOW)}>
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-foreground/[0.06] text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[13px] font-semibold leading-tight">{title}</h2>
        {meta ? (
          <p className="mt-0.5 truncate text-[11px] leading-tight text-muted-foreground">{meta}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-0.5">{actions}</div> : null}
    </div>
  );
}

/** What the detail side says before anything is picked. */
export function PickHint({
  icon,
  title,
  description,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
}): React.JSX.Element {
  return (
    <EmptyState
      size="sm"
      icon={icon}
      title={title}
      description={<span className="block max-w-xs text-xs">{description}</span>}
      className="flex-1"
    />
  );
}

/** One file's diff, as a workspace diff tab would show it, but inside the dialog. */
export function DiffPane({
  project,
  path,
  side,
  origPath,
  commit,
  host,
}: {
  project: Project;
  path: string;
  side: GitDiffSide;
  origPath?: string;
  /** A past commit's version of the file, rather than the working tree's. */
  commit?: string;
  host: DiffHost;
}): React.JSX.Element {
  const tab = useMemo<WorkspaceDiffTab>(
    () => ({
      kind: 'diff',
      id: `github-hub:${commit ?? side}:${path}`,
      path,
      side,
      origPath,
      commit,
      preview: false,
    }),
    [path, side, origPath, commit],
  );
  return (
    <Suspense fallback={<DiffSkeleton />}>
      <DiffTab project={project} tab={tab} focused host={host} />
    </Suspense>
  );
}

function DiffSkeleton(): React.JSX.Element {
  return (
    <div className="space-y-2 p-4" aria-busy>
      {Array.from({ length: 10 }, (_, i) => (
        <Skeleton
          key={i}
          className="h-3.5 rounded-full"
          style={{ width: `${40 + ((i * 37) % 55)}%` }}
        />
      ))}
    </div>
  );
}

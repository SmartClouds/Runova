import type { Project } from '@runova/core';
import type { GithubPrListItem, GithubPrListState, PullRequestStatus } from '@shared/apiTypes';
import { useState } from 'react';
import { useForge } from '@/components/forge/ForgeProvider';
import {
  ExternalLink,
  GitBranch,
  GitMerge,
  GitPullRequest,
  MessageSquare,
} from '@/components/icons';
import { Chip, EmptyState, PillTabs, SearchPill } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { timeAgo } from '@/lib/time';
import { cn } from '@/lib/utils';
import { PrSurfaceLeaveContext } from '../pr/PrCard';
import { PullRequestSection } from '../pr/PullRequestSection';
import { HubNotice, LabelChip, ListSkeleton, ListToolbar } from './parts';
import { useDebouncedValue, usePrList } from './useGithubHub';

type PrView = 'branch' | GithubPrListState;

const VIEW_ITEMS: { value: PrView; label: string }[] = [
  { value: 'branch', label: 'This branch' },
  { value: 'open', label: 'Open' },
  { value: 'merged', label: 'Merged' },
  { value: 'closed', label: 'Closed' },
];

function StateIcon({ pr }: { pr: GithubPrListItem }): React.JSX.Element {
  if (pr.state === 'MERGED') return <GitMerge className="h-4 w-4 text-primary" />;
  return (
    <GitPullRequest
      className={cn(
        'h-4 w-4',
        pr.state === 'CLOSED'
          ? 'text-destructive'
          : pr.isDraft
            ? 'text-muted-foreground'
            : 'text-success',
      )}
    />
  );
}

function ReviewChip({ decision }: { decision: GithubPrListItem['reviewDecision'] }) {
  if (decision === 'APPROVED') return <Chip tone="success">Approved</Chip>;
  if (decision === 'CHANGES_REQUESTED') return <Chip tone="destructive">Changes requested</Chip>;
  if (decision === 'REVIEW_REQUIRED') return <Chip tone="warning">Review required</Chip>;
  return null;
}

function PrRow({
  pr,
  ownBranch,
  onOpenOwn,
}: {
  pr: GithubPrListItem;
  /** True for the open PR of the checked-out branch, which opens in place instead. */
  ownBranch: boolean;
  onOpenOwn: () => void;
}): React.JSX.Element {
  const { words } = useForge();
  const open = () => void window.runova.shell.openExternal(pr.url);
  return (
    <li className="group flex items-start gap-1 rounded-xl transition-colors hover:bg-foreground/[0.04]">
      <button
        type="button"
        aria-label={`${words.sigil}${pr.number} ${pr.title}`}
        onClick={ownBranch ? onOpenOwn : open}
        className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <span className="mt-0.5 shrink-0">
          <StateIcon pr={pr} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="min-w-0 text-[13px] font-medium leading-snug">{pr.title}</span>
            {pr.isDraft ? <Chip>Draft</Chip> : null}
            {ownBranch ? (
              <Chip tone="primary">
                <GitBranch />
                This branch
              </Chip>
            ) : null}
            {pr.labels.map((label) => (
              <LabelChip key={label.name} label={label} />
            ))}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted-foreground">
            <span>
              {words.sigil}
              {pr.number}
              {pr.author ? ` by ${pr.author}` : ''}
            </span>
            <span aria-hidden>·</span>
            <span className="max-w-48 truncate font-mono">{pr.headRefName}</span>
            <span aria-hidden>→</span>
            <span className="max-w-32 truncate font-mono">{pr.baseRefName}</span>
            <span aria-hidden>·</span>
            <span>updated {timeAgo(pr.updatedAt)}</span>
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1.5 pt-0.5">
          <ReviewChip decision={pr.reviewDecision} />
          <span className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
            {pr.additions !== null && pr.deletions !== null ? (
              <>
                <span className="text-success">+{pr.additions}</span>
                <span className="text-destructive">−{pr.deletions}</span>
              </>
            ) : null}
            {pr.comments > 0 ? (
              <span
                className="inline-flex items-center gap-1 text-muted-foreground"
                aria-label={`${pr.comments} comment${pr.comments === 1 ? '' : 's'}`}
              >
                <MessageSquare className="h-3 w-3" />
                {pr.comments}
              </span>
            ) : null}
          </span>
        </span>
      </button>
      <SimpleTooltip label={`Open on ${words.name}`}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Open ${words.sigil}${pr.number} on ${words.name}`}
          className="mr-1.5 mt-2 shrink-0 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
          onClick={open}
        >
          <ExternalLink />
        </Button>
      </SimpleTooltip>
    </li>
  );
}

function PrList({
  project,
  state,
  search,
  branch,
  onOpenOwn,
}: {
  project: Project;
  state: GithubPrListState;
  search: string;
  branch: string | null;
  onOpenOwn: () => void;
}): React.JSX.Element {
  const { words } = useForge();
  const query = usePrList(project.id, state, search);
  const result = query.data;
  if (query.isPending) return <ListSkeleton />;
  if (!result?.ok || !result.data) {
    return (
      <HubNotice
        result={result ?? { onGithub: true, cliAvailable: true, authenticated: true }}
        what={words.changes}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (result.data.length === 0) {
    return (
      <EmptyState
        icon={GitPullRequest}
        title={search ? `No ${words.changes} match` : `No ${state} ${words.changes}`}
        description={search ? `Nothing ${state} matches "${search}".` : undefined}
        className="flex-1"
      />
    );
  }
  return (
    <ul
      aria-label={words.changesTitle}
      className={cn(
        'min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2 transition-opacity',
        query.isPlaceholderData && 'opacity-60',
      )}
    >
      {result.data.map((pr) => (
        <PrRow
          key={pr.number}
          pr={pr}
          ownBranch={pr.state === 'OPEN' && branch !== null && pr.headRefName === branch}
          onOpenOwn={onOpenOwn}
        />
      ))}
    </ul>
  );
}

/**
 * Pull requests: the checked-out branch's own, with everything the panel can do with it, and the
 * rest of the repository's by state and by search.
 */
export function PullRequestsTab({
  project,
  status,
  loading,
  onRetry,
  onNewBranch,
  onLeave,
}: {
  project: Project;
  status: PullRequestStatus | undefined;
  loading: boolean;
  onRetry: () => void;
  onNewBranch: () => void;
  /** Closes the GitHub view, for anything in it that points back at the panel. */
  onLeave: () => void;
}): React.JSX.Element {
  const { words } = useForge();
  const noBranchPr = status !== undefined && (status.onDefaultBranch || !status.branch);
  const [view, setView] = useState<PrView>(noBranchPr ? 'open' : 'branch');
  const [search, setSearch] = useState('');
  const settledSearch = useDebouncedValue(search.trim(), 350);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <PillTabs
          id="github-pr-views"
          label={`Which ${words.changes}`}
          kind="toggle"
          items={VIEW_ITEMS}
          value={view}
          onChange={setView}
        />
        {view !== 'branch' ? (
          <SearchPill
            type="search"
            label={`Search ${words.changes}`}
            placeholder={`Search ${words.changes}`}
            value={search}
            onValueChange={setSearch}
            className="ml-auto w-full max-w-64"
          />
        ) : null}
      </ListToolbar>
      {view === 'branch' ? (
        <PrSurfaceLeaveContext.Provider value={onLeave}>
          <div className="flex min-h-0 flex-1 flex-col">
            <PullRequestSection
              project={project}
              status={status}
              loading={loading}
              onRetry={onRetry}
              onNewBranch={() => {
                onLeave();
                onNewBranch();
              }}
              wide
            />
          </div>
        </PrSurfaceLeaveContext.Provider>
      ) : (
        <PrList
          project={project}
          state={view}
          search={settledSearch}
          branch={status?.branch ?? null}
          onOpenOwn={() => setView('branch')}
        />
      )}
    </div>
  );
}

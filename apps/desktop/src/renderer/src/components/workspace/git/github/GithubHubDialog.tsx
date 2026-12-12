import * as TabsPrimitive from '@radix-ui/react-tabs';
import { type ForgeWords, type Project, parseScopeId } from '@runova/core';
import type { PullRequestStatus, WorkspaceGitState } from '@shared/apiTypes';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { ForgeIcon } from '@/components/forge/ForgeIcon';
import { ForgeProvider, forgeOf, useForge } from '@/components/forge/ForgeProvider';
import {
  Archive,
  Bell,
  CircleDot,
  CodeCompare,
  ExternalLink,
  Eye,
  FolderTree,
  GitBranch,
  GitCommit,
  GitPullRequest,
  LayoutDashboard,
  Play,
  RefreshCw,
  Tag,
  WindowMaximize,
  WindowRestore,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { useWorktrees } from '@/hooks/useWorktrees';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { useGithubHubStore } from '@/stores/githubHubStore';
import { SyncControls } from '../BranchBar';
import { OperationNotice } from '../OperationNotice';
import { PipelinesBody } from '../PipelinesDialog';
import { useStashes } from '../StashesSection';
import type { PipelinesState } from '../usePipelineStatus';
import { useGitActions } from '../useWorkspaceGit';
import { BranchesTab } from './BranchesTab';
import { ChangesTab } from './ChangesTab';
import { CommitsTab } from './CommitsTab';
import { formatCompact } from './format';
import { IssuesTab } from './IssuesTab';
import { NotificationsTab } from './NotificationsTab';
import { OverviewTab } from './OverviewTab';
import { PullRequestsTab } from './PullRequestsTab';
import { ReleasesTab } from './ReleasesTab';
import { ReviewRequestsTab } from './reviews/ReviewRequestsTab';
import { StashesTab } from './StashesTab';
import {
  type GithubHubTab,
  sameRepo,
  useNotifications,
  useRepoOverview,
  useReviewRequests,
} from './useGithubHub';
import { WorktreesTab } from './WorktreesTab';

export type { GithubHubTab } from './useGithubHub';

type Health = 'failing' | 'running' | 'passing' | null;

interface Section {
  value: GithubHubTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

/** The rail, in two groups: the local repository first, then what its host holds. */
function railGroups(words: ForgeWords): { label: string; sections: Section[] }[] {
  return [
    {
      label: 'Local',
      sections: [
        { value: 'changes', label: 'Changes', icon: CodeCompare },
        { value: 'branches', label: 'Branches', icon: GitBranch },
        { value: 'worktrees', label: 'Worktrees', icon: FolderTree },
        { value: 'stashes', label: 'Stashes', icon: Archive },
        { value: 'commits', label: 'Commits', icon: GitCommit },
      ],
    },
    {
      label: words.name,
      sections: [
        { value: 'overview', label: 'Overview', icon: LayoutDashboard },
        { value: 'pullRequests', label: words.changesTitle, icon: GitPullRequest },
        { value: 'reviews', label: 'Reviews', icon: Eye },
        { value: 'issues', label: 'Issues', icon: CircleDot },
        { value: 'actions', label: words.ciTab, icon: Play },
        { value: 'releases', label: 'Releases', icon: Tag },
        { value: 'notifications', label: words.notifications, icon: Bell },
      ],
    },
  ];
}

/** What a rail entry shows on its right: a count, or a word like `↑3`, with a reading for screen readers. */
interface RailBadge {
  text: string;
  tone?: 'neutral' | 'destructive';
  /** Read out in place of the text, when the text alone says too little. */
  spoken?: string;
}

function countBadge(count: number | undefined): RailBadge | undefined {
  return count !== undefined && count > 0 ? { text: formatCompact(count) } : undefined;
}

/** How the pipelines are doing as a whole, for the dot next to Actions in the rail. */
function pipelineHealth(pipelines: PipelinesState): Health {
  if (pipelines.view.kind !== 'ready' || pipelines.view.rows.length === 0) return null;
  const outcomes = pipelines.view.rows.map((row) => row.tone?.outcome);
  if (outcomes.includes('failed')) return 'failing';
  if (outcomes.includes('running') || outcomes.includes('queued')) return 'running';
  return 'passing';
}

function RailTab({
  value,
  label,
  icon: Icon,
  active,
  badge,
  health,
}: {
  value: GithubHubTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  active: boolean;
  badge?: RailBadge;
  health?: Health;
}): React.JSX.Element {
  const reduceMotion = useReducedMotion();
  return (
    <TabsPrimitive.Trigger
      value={value}
      data-value={value}
      className={cn(
        // `isolate` keeps the sliding pill behind the label without lifting every child.
        'relative isolate flex h-9 shrink-0 cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 md:w-full',
        active
          ? 'font-medium text-primary'
          : 'text-foreground/80 hover:bg-foreground/[0.06] hover:text-foreground',
      )}
    >
      {active ? (
        <motion.span
          aria-hidden
          layoutId="github-hub-active"
          transition={
            reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 32 }
          }
          className="absolute inset-0 -z-10 rounded-lg bg-primary/12"
        >
          <span className="absolute left-0 top-1/2 hidden h-4 w-[3px] -translate-y-1/2 rounded-full bg-primary shadow-[0_0_8px_hsl(var(--primary)/0.7)] md:block" />
        </motion.span>
      ) : null}
      <Icon
        className={cn('h-3.5 w-3.5 shrink-0', active ? 'text-primary' : 'text-muted-foreground')}
      />
      <span className="min-w-0 flex-1 truncate whitespace-nowrap">{label}</span>
      {badge ? (
        <span
          className={cn(
            'shrink-0 rounded-full px-1.5 text-[10px] leading-4 tabular-nums',
            badge.tone === 'destructive'
              ? 'bg-destructive/15 font-medium text-destructive'
              : active
                ? 'bg-primary/15 text-primary'
                : 'bg-foreground/[0.06] text-muted-foreground',
          )}
        >
          <span aria-hidden={badge.spoken ? true : undefined}>{badge.text}</span>
          {badge.spoken ? <span className="sr-only">{badge.spoken}</span> : null}
        </span>
      ) : null}
      {health ? (
        <span className="flex shrink-0 items-center">
          <span
            aria-hidden
            className={cn(
              'h-2 w-2 rounded-full',
              health === 'failing' && 'bg-destructive shadow-[0_0_8px_hsl(var(--destructive)/0.8)]',
              health === 'running' && 'bg-warning motion-safe:animate-pulse',
              health === 'passing' && 'bg-success',
            )}
          />
          <span className="sr-only">{health}</span>
        </span>
      ) : null}
    </TabsPrimitive.Trigger>
  );
}

/** A heading over a run of rail entries. Shown on the vertical rail; the narrow one keeps a gap. */
function RailGroup({
  label,
  first,
  children,
}: {
  label: string;
  first: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  const id = `github-hub-group-${label.toLowerCase()}`;
  return (
    <div
      role="group"
      aria-labelledby={id}
      className={cn(
        'flex shrink-0 gap-1 md:flex-col',
        !first &&
          'ml-1 border-l border-border/60 pl-1 md:ml-0 md:mt-3 md:border-l-0 md:border-t md:pl-0 md:pt-3',
      )}
    >
      <span
        id={id}
        className="sr-only select-none px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/70 md:not-sr-only"
      >
        {label}
      </span>
      {children}
    </div>
  );
}

interface HubProps {
  project: Project;
  /** The section to open on. Left out, the view comes back to the one this project had open. */
  initialTab?: GithubHubTab;
  /** The panel's live working tree state, so the panel and this view never disagree. */
  gitState: WorkspaceGitState;
  status: PullRequestStatus | undefined;
  loading: boolean;
  fetching: boolean;
  onRetry: () => void;
  pipelines: PipelinesState;
  onClose: () => void;
}

/** The checked-out branch, as a chip next to the repository. A click shows the branches. */
function BranchChip({
  state,
  onOpenBranches,
}: {
  state: WorkspaceGitState;
  onOpenBranches: () => void;
}): React.JSX.Element {
  const name = state.detached ? `detached ${state.head ?? ''}` : (state.branch ?? 'no branch');
  return (
    <SimpleTooltip
      label={
        state.upstream
          ? `Tracking ${state.upstream}. Show branches`
          : state.hasRemote
            ? 'Not published yet. Show branches'
            : 'Show branches'
      }
    >
      <button
        type="button"
        onClick={onOpenBranches}
        className="hidden h-7 min-w-0 shrink cursor-pointer items-center gap-1.5 rounded-full bg-foreground/[0.05] px-2.5 text-xs outline-none ring-1 ring-inset ring-foreground/[0.08] transition-colors hover:bg-foreground/[0.09] focus-visible:ring-2 focus-visible:ring-ring/60 sm:flex"
      >
        <GitBranch className="h-3 w-3 shrink-0 text-primary" />
        <span className="max-w-[14rem] truncate font-mono font-medium">{name}</span>
      </button>
    </SimpleTooltip>
  );
}

/** Each section's panel takes what the rail leaves. */
const PANEL = 'flex min-h-0 min-w-0 flex-1 flex-col outline-none';

/** Everything inside the dialog. Mounted only while open, so it starts afresh every time. */
function HubBody({
  project,
  initialTab,
  gitState,
  status,
  loading,
  fetching,
  onRetry,
  pipelines,
  onClose,
}: HubProps): React.JSX.Element {
  const { words, kind, forge } = useForge();
  // A worktree is the same repository on GitHub, so it shares its project's section.
  const { projectId } = parseScopeId(project.id);
  const [tab, setTab] = useState<GithubHubTab>(
    () => initialTab ?? useGithubHubStore.getState().lastTabs[projectId] ?? 'overview',
  );
  const setLastTab = useGithubHubStore((state) => state.setLastTab);
  useEffect(() => setLastTab(projectId, tab), [projectId, tab, setLastTab]);
  const [creatingBranch, setCreatingBranch] = useState(false);
  const [fetchingRemote, setFetchingRemote] = useState(false);
  const actions = useGitActions(project.id);
  const worktreeCount = useWorktrees(projectId).data?.length;
  const stashCount = useStashes(project.id, gitState.isRepo).data?.length;
  const queryClient = useQueryClient();
  const overview = useRepoOverview(project.id).data;
  const notifications = useNotifications(project.id, forge).data;
  const reviewRequests = useReviewRequests(project.id, 'repo', 'waiting', '').data;
  const hubFetching = useIsFetching({ queryKey: queryKeys.githubHub(project.id) }) > 0;
  const busy = hubFetching || fetching || pipelines.fetching || fetchingRemote;
  const maximized = useGithubHubStore((state) => state.maximized);
  const setMaximized = useGithubHubStore((state) => state.setMaximized);

  const repoData = overview?.ok ? overview.data : undefined;
  const repo = repoData?.fullName ?? forge?.label ?? null;
  const repoUrl = repoData?.url ?? forge?.url ?? null;
  const unread =
    notifications?.ok && repo
      ? notifications.notifications.filter((item) => item.unread && sameRepo(item.repo, repo))
          .length
      : 0;
  const health = pipelineHealth(pipelines);

  const changed =
    gitState.staged.length +
    gitState.unstaged.length +
    gitState.untracked.length +
    gitState.conflicts.length;
  const conflicts = gitState.conflicts.length;
  const badges: Partial<Record<GithubHubTab, RailBadge>> = {
    changes:
      changed > 0
        ? {
            text: formatCompact(changed),
            tone: conflicts > 0 ? 'destructive' : 'neutral',
            spoken:
              conflicts > 0
                ? `${changed} changed, ${conflicts} conflict${conflicts === 1 ? '' : 's'}`
                : undefined,
          }
        : undefined,
    worktrees: countBadge(worktreeCount),
    stashes: countBadge(stashCount),
    commits:
      gitState.ahead > 0
        ? { text: `↑${gitState.ahead}`, spoken: `${gitState.ahead} unpushed` }
        : undefined,
    pullRequests: countBadge(repoData?.openPullRequests),
    reviews: countBadge(reviewRequests?.ok ? reviewRequests.data?.length : undefined),
    issues: countBadge(repoData?.openIssues),
    notifications: countBadge(unread),
  };

  function newBranch(): void {
    setTab('branches');
    setCreatingBranch(true);
  }

  function rereadLocal(): void {
    for (const queryKey of [
      queryKeys.gitWorkspaceState(project.id),
      queryKeys.gitStatus(project.id),
      queryKeys.gitStashList(project.id),
      queryKeys.worktrees(projectId),
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  }

  /** Reads everything again: GitHub, and the local repository after fetching from its remote. */
  function refresh(): void {
    onRetry();
    pipelines.refresh();
    rereadLocal();
    if (gitState.hasRemote) {
      setFetchingRemote(true);
      void window.runova.git
        .fetch(project.id)
        .then(rereadLocal)
        .finally(() => setFetchingRemote(false));
    }
    void queryClient.invalidateQueries({ queryKey: queryKeys.githubHub(project.id) });
    void queryClient.invalidateQueries({
      queryKey:
        forge?.kind === 'gitlab'
          ? queryKeys.gitlabTodos(forge.baseUrl)
          : queryKeys.githubNotifications,
    });
    void queryClient.invalidateQueries({ queryKey: queryKeys.runDetailsAll });
  }

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-2.5 pl-5 pr-14 shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)]">
        <span
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ring-1 ring-inset',
            kind === 'gitlab'
              ? 'from-gitlab/25 to-gitlab/5 shadow-[0_0_24px_-8px_hsl(var(--gitlab)/0.8)] ring-gitlab/20'
              : 'from-primary/25 to-primary/5 text-primary shadow-[0_0_24px_-8px_hsl(var(--primary)/0.8)] ring-primary/20',
          )}
        >
          <ForgeIcon kind={kind} className="h-4 w-4" />
        </span>
        <DialogTitle className="text-sm font-semibold">{words.name}</DialogTitle>
        {repo ? (
          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{repo}</span>
        ) : null}
        {gitState.isRepo ? (
          <BranchChip state={gitState} onOpenBranches={() => setTab('branches')} />
        ) : null}
        <DialogDescription className="sr-only">
          The project's repository: its changes, branches, worktrees, stashes and commits, and on{' '}
          {words.name} its {words.changes}, the reviews asked of you, issues, pipelines, releases
          and {words.notifications.toLowerCase()}.
        </DialogDescription>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <SyncControls projectId={project.id} state={gitState} showFetch={false} />
          <span aria-hidden className="mx-1.5 h-4 w-px bg-foreground/10" />
          <SimpleTooltip label="Refresh">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Refresh"
              onClick={refresh}
              disabled={busy}
            >
              <RefreshCw className={cn(busy && 'animate-spin motion-reduce:animate-none')} />
            </Button>
          </SimpleTooltip>
          {repo && repoUrl ? (
            <SimpleTooltip label={`Open on ${words.name}`}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Open ${repo} on ${words.name}`}
                onClick={() => void window.runova.shell.openExternal(repoUrl)}
              >
                <ExternalLink />
              </Button>
            </SimpleTooltip>
          ) : null}
          <SimpleTooltip label={maximized ? 'Restore size' : 'Maximize'}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={maximized ? 'Restore size' : 'Maximize'}
              aria-pressed={maximized}
              onClick={() => setMaximized(!maximized)}
            >
              {maximized ? <WindowRestore /> : <WindowMaximize />}
            </Button>
          </SimpleTooltip>
        </div>
      </header>
      <OperationNotice
        project={project}
        state={gitState}
        actions={actions}
        className="mx-4 mb-1 mt-3"
      />
      <TabsPrimitive.Root
        orientation="vertical"
        value={tab}
        onValueChange={(value) => setTab(value as GithubHubTab)}
        className="flex min-h-0 flex-1 flex-col md:flex-row"
      >
        <TabsPrimitive.List
          aria-label="Sections"
          className="flex shrink-0 gap-1 overflow-x-auto p-2 shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)] [scrollbar-width:none] md:w-56 md:flex-col md:gap-0 md:overflow-x-visible md:overflow-y-auto md:p-3 md:shadow-[inset_-1px_0_0_hsl(var(--border)/0.6)] [&::-webkit-scrollbar]:hidden"
        >
          {railGroups(words).map((group, index) => (
            <RailGroup key={group.label} label={group.label} first={index === 0}>
              {group.sections.map((section) => (
                <RailTab
                  key={section.value}
                  {...section}
                  active={tab === section.value}
                  badge={badges[section.value]}
                  health={section.value === 'actions' ? health : undefined}
                />
              ))}
            </RailGroup>
          ))}
        </TabsPrimitive.List>
        <TabsPrimitive.Content value="changes" className={PANEL}>
          <ChangesTab project={project} state={gitState} actions={actions} onLeave={onClose} />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content value="branches" className={PANEL}>
          <BranchesTab
            project={project}
            state={gitState}
            creating={creatingBranch}
            onCreatingChange={setCreatingBranch}
            onLeave={onClose}
          />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content value="worktrees" className={PANEL}>
          <WorktreesTab project={project} onLeave={onClose} />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content value="stashes" className={PANEL}>
          <StashesTab project={project} state={gitState} actions={actions} />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content value="commits" className={PANEL}>
          <CommitsTab project={project} state={gitState} />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content value="overview" className={PANEL}>
          <OverviewTab
            project={project}
            status={status}
            pipelines={pipelines}
            onNavigate={setTab}
          />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content value="pullRequests" className={PANEL}>
          <PullRequestsTab
            project={project}
            status={status}
            loading={loading}
            onRetry={onRetry}
            onNewBranch={newBranch}
            onLeave={onClose}
          />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content value="reviews" className={PANEL}>
          <ReviewRequestsTab project={project} />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content value="issues" className={PANEL}>
          <IssuesTab project={project} />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content value="actions" className={PANEL}>
          <PipelinesBody
            project={project}
            state={pipelines}
            initialWorkflowId={null}
            onLeave={onClose}
          />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content value="releases" className={PANEL}>
          <ReleasesTab project={project} />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content value="notifications" className={PANEL}>
          <NotificationsTab projectId={project.id} repo={repo} />
        </TabsPrimitive.Content>
      </TabsPrimitive.Root>
    </>
  );
}

/**
 * Everything the project's host (GitHub or GitLab) knows about it in one place: the repository at a glance, its pull
 * requests and issues, the Actions pipelines, releases and notifications. It reads the panel's own
 * pull request and pipeline state, so the panel and this view never disagree.
 */
export function GithubHubDialog({
  open,
  onOpenChange,
  ...props
}: Omit<HubProps, 'onClose'> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): React.JSX.Element {
  const maximized = useGithubHubStore((state) => state.maximized);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        tabIndex={-1}
        data-maximized={maximized || undefined}
        // Focus the dialog itself: landing on the first toolbar button would pop its tooltip.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        className={cn(
          'flex flex-col gap-0 overflow-hidden p-0 outline-none transition-[width,height,max-width,max-height] duration-200 ease-out motion-reduce:transition-none sm:rounded-2xl',
          maximized
            ? // Fills the window, with a thin margin so it still reads as a layer over the app.
              'h-[calc(100vh-1rem)] max-h-[calc(100vh-1rem)] w-[calc(100vw-1rem)] max-w-none'
            : 'h-[min(56rem,90vh)] max-h-[90vh] w-[calc(100vw-2rem)] max-w-6xl',
        )}
      >
        <ForgeProvider forge={forgeOf(props.status)}>
          <HubBody {...props} onClose={() => onOpenChange(false)} />
        </ForgeProvider>
      </DialogContent>
    </Dialog>
  );
}

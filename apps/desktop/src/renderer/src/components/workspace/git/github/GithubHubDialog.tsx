import * as TabsPrimitive from '@radix-ui/react-tabs';
import type { Project } from '@runova/core';
import type { PullRequestStatus } from '@shared/apiTypes';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'framer-motion';
import { useState } from 'react';
import {
  Bell,
  CircleDot,
  ExternalLink,
  Github,
  GitPullRequest,
  LayoutDashboard,
  Play,
  RefreshCw,
  Tag,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { PipelinesBody } from '../PipelinesDialog';
import type { PipelinesState } from '../usePipelineStatus';
import { formatCompact } from './format';
import { IssuesTab } from './IssuesTab';
import { NotificationsTab } from './NotificationsTab';
import { OverviewTab } from './OverviewTab';
import { PullRequestsTab } from './PullRequestsTab';
import { ReleasesTab } from './ReleasesTab';
import { type GithubHubTab, sameRepo, useNotifications, useRepoOverview } from './useGithubHub';

export type { GithubHubTab } from './useGithubHub';

type Health = 'failing' | 'running' | 'passing' | null;

const SECTIONS: {
  value: GithubHubTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { value: 'overview', label: 'Overview', icon: LayoutDashboard },
  { value: 'pullRequests', label: 'Pull requests', icon: GitPullRequest },
  { value: 'issues', label: 'Issues', icon: CircleDot },
  { value: 'actions', label: 'Actions', icon: Play },
  { value: 'releases', label: 'Releases', icon: Tag },
  { value: 'notifications', label: 'Notifications', icon: Bell },
];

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
  count,
  health,
}: {
  value: GithubHubTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  active: boolean;
  count?: number;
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
      {count !== undefined && count > 0 ? (
        <span
          className={cn(
            'shrink-0 rounded-full px-1.5 text-[10px] leading-4 tabular-nums',
            active ? 'bg-primary/15 text-primary' : 'bg-foreground/[0.06] text-muted-foreground',
          )}
        >
          {formatCompact(count)}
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

interface HubProps {
  project: Project;
  initialTab: GithubHubTab;
  status: PullRequestStatus | undefined;
  loading: boolean;
  fetching: boolean;
  onRetry: () => void;
  pipelines: PipelinesState;
  onNewBranch: () => void;
  onClose: () => void;
}

/** Everything inside the dialog. Mounted only while open, so it starts afresh every time. */
function HubBody({
  project,
  initialTab,
  status,
  loading,
  fetching,
  onRetry,
  pipelines,
  onNewBranch,
  onClose,
}: HubProps): React.JSX.Element {
  const [tab, setTab] = useState<GithubHubTab>(initialTab);
  const queryClient = useQueryClient();
  const overview = useRepoOverview(project.id).data;
  const notifications = useNotifications().data;
  const hubFetching = useIsFetching({ queryKey: queryKeys.githubHub(project.id) }) > 0;
  const busy = hubFetching || fetching || pipelines.fetching;

  const repoData = overview?.ok ? overview.data : undefined;
  const repo =
    repoData?.fullName ?? (status?.github ? `${status.github.owner}/${status.github.repo}` : null);
  const repoUrl = repoData?.url ?? (repo ? `https://github.com/${repo}` : null);
  const unread =
    notifications?.ok && repo
      ? notifications.notifications.filter((item) => item.unread && sameRepo(item.repo, repo))
          .length
      : 0;
  const health = pipelineHealth(pipelines);

  const counts: Partial<Record<GithubHubTab, number>> = {
    pullRequests: repoData?.openPullRequests,
    issues: repoData?.openIssues,
    notifications: unread,
  };

  function refresh(): void {
    onRetry();
    pipelines.refresh();
    void queryClient.invalidateQueries({ queryKey: queryKeys.githubHub(project.id) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.githubNotifications });
    void queryClient.invalidateQueries({ queryKey: queryKeys.runDetailsAll });
  }

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-2.5 pl-5 pr-14 shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)]">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/25 to-primary/5 text-primary shadow-[0_0_24px_-8px_hsl(var(--primary)/0.8)] ring-1 ring-inset ring-primary/20">
          <Github className="h-4 w-4" />
        </span>
        <DialogTitle className="text-sm font-semibold">GitHub</DialogTitle>
        {repo ? (
          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{repo}</span>
        ) : null}
        <DialogDescription className="sr-only">
          The project's GitHub repository: its pull requests, issues, pipelines, releases and
          notifications.
        </DialogDescription>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <SimpleTooltip label="Refresh from GitHub">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Refresh from GitHub"
              onClick={refresh}
              disabled={busy}
            >
              <RefreshCw className={cn(busy && 'animate-spin motion-reduce:animate-none')} />
            </Button>
          </SimpleTooltip>
          {repo && repoUrl ? (
            <SimpleTooltip label="Open on GitHub">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Open ${repo} on GitHub`}
                onClick={() => void window.runova.shell.openExternal(repoUrl)}
              >
                <ExternalLink />
              </Button>
            </SimpleTooltip>
          ) : null}
        </div>
      </header>
      <TabsPrimitive.Root
        orientation="vertical"
        value={tab}
        onValueChange={(value) => setTab(value as GithubHubTab)}
        className="flex min-h-0 flex-1 flex-col md:flex-row"
      >
        <TabsPrimitive.List
          aria-label="GitHub sections"
          className="flex shrink-0 gap-1 overflow-x-auto p-2 shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)] [scrollbar-width:none] md:w-56 md:flex-col md:overflow-x-visible md:overflow-y-auto md:p-3 md:shadow-[inset_-1px_0_0_hsl(var(--border)/0.6)] [&::-webkit-scrollbar]:hidden"
        >
          {SECTIONS.map((section) => (
            <RailTab
              key={section.value}
              {...section}
              active={tab === section.value}
              count={counts[section.value]}
              health={section.value === 'actions' ? health : undefined}
            />
          ))}
        </TabsPrimitive.List>
        <TabsPrimitive.Content
          value="overview"
          className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
        >
          <OverviewTab
            project={project}
            status={status}
            pipelines={pipelines}
            onNavigate={setTab}
          />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content
          value="pullRequests"
          className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
        >
          <PullRequestsTab
            project={project}
            status={status}
            loading={loading}
            onRetry={onRetry}
            onNewBranch={onNewBranch}
            onLeave={onClose}
          />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content
          value="issues"
          className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
        >
          <IssuesTab project={project} />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content
          value="actions"
          className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
        >
          <PipelinesBody
            project={project}
            state={pipelines}
            initialWorkflowId={null}
            onLeave={onClose}
          />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content
          value="releases"
          className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
        >
          <ReleasesTab project={project} />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content
          value="notifications"
          className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
        >
          <NotificationsTab repo={repo} />
        </TabsPrimitive.Content>
      </TabsPrimitive.Root>
    </>
  );
}

/**
 * Everything GitHub knows about the project in one place: the repository at a glance, its pull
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
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        tabIndex={-1}
        // Focus the dialog itself: landing on the first toolbar button would pop its tooltip.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        className="flex h-[min(56rem,90vh)] max-h-[90vh] w-[calc(100vw-2rem)] max-w-6xl flex-col gap-0 overflow-hidden p-0 outline-none sm:rounded-2xl"
      >
        <HubBody {...props} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

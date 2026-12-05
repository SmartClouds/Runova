import type { GitOpResult, WorkspaceGitState } from '@shared/apiTypes';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowDown,
  ArrowUp,
  ChartSimple,
  GitBranch,
  Github,
  RefreshCw,
  Spinner,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { HeaderButton } from './HeaderButton';
import { HAIRLINE_BELOW } from './PanelTabs';
import { BranchPrPill } from './pr/BranchPrPill';
import { announcePublishedBranch } from './pr/usePullRequest';

type SyncKind = 'sync' | 'push' | 'pull' | 'publish' | 'fetch';

export function SyncControls({
  projectId,
  state,
  showFetch = true,
}: {
  projectId: string;
  state: WorkspaceGitState;
  /** Off where a refresh button nearby already fetches, so two alike icons don't sit together. */
  showFetch?: boolean;
}): React.JSX.Element | null {
  const queryClient = useQueryClient();
  const [running, setRunning] = useState<SyncKind | null>(null);

  async function run(kind: SyncKind): Promise<void> {
    if (running) return;
    setRunning(kind);
    const git = window.runova.git;
    let result: GitOpResult;
    try {
      result =
        kind === 'fetch'
          ? await git.fetch(projectId)
          : kind === 'pull'
            ? await git.pull(projectId)
            : kind === 'sync'
              ? await git.sync(projectId)
              : await git.push(projectId);
    } finally {
      setRunning(null);
    }
    void queryClient.invalidateQueries({ queryKey: queryKeys.gitWorkspaceState(projectId) });
    const outcome: Record<SyncKind, [done: string, failed: string]> = {
      fetch: ['Fetched', 'Fetch failed'],
      pull: ['Pulled', 'Pull failed'],
      push: ['Pushed', 'Push failed'],
      publish: ['Branch published', 'Could not publish the branch'],
      sync: ['Synced', 'Sync failed'],
    };
    if (!result.ok) toast.error(outcome[kind][1], { description: result.message });
    else if (kind === 'publish') announcePublishedBranch(queryClient, projectId, state.branch);
    else toast.success(outcome[kind][0]);
  }

  if (!state.hasRemote) return null;

  const kind: Exclude<SyncKind, 'fetch'> | null = !state.upstream
    ? state.branch
      ? 'publish'
      : null
    : state.ahead > 0 && state.behind > 0
      ? 'sync'
      : state.ahead > 0
        ? 'push'
        : state.behind > 0
          ? 'pull'
          : null;

  const label: Record<Exclude<SyncKind, 'fetch'>, string> = {
    sync: 'Sync',
    push: 'Push',
    pull: 'Pull',
    publish: 'Publish',
  };
  const hint: Record<Exclude<SyncKind, 'fetch'>, string> = {
    sync: `Pull ${state.behind} and push ${state.ahead} commit${state.ahead === 1 ? '' : 's'}`,
    push: `Push ${state.ahead} commit${state.ahead === 1 ? '' : 's'} to ${state.upstream}`,
    pull: `Pull ${state.behind} commit${state.behind === 1 ? '' : 's'} from ${state.upstream}`,
    publish: `Push ${state.branch} and start tracking it`,
  };

  return (
    <div className="flex items-center gap-0.5">
      {kind ? (
        <SimpleTooltip label={hint[kind]}>
          <Button
            type="button"
            variant="tint"
            size="xs"
            onClick={() => void run(kind)}
            disabled={running !== null}
            className="mr-0.5 [&_svg]:size-2.5"
          >
            {running === kind ? (
              <Spinner className="h-2.5 w-2.5 animate-spin motion-reduce:animate-none" />
            ) : null}
            {label[kind]}
            {state.behind > 0 ? (
              <span className="inline-flex items-center tabular-nums">
                <ArrowDown className="h-2 w-2" />
                {state.behind}
              </span>
            ) : null}
            {state.ahead > 0 ? (
              <span className="inline-flex items-center tabular-nums">
                <ArrowUp className="h-2 w-2" />
                {state.ahead}
              </span>
            ) : null}
          </Button>
        </SimpleTooltip>
      ) : null}
      {showFetch ? (
        <HeaderButton
          label={running === 'fetch' ? 'Fetching…' : 'Fetch from remote'}
          onClick={() => void run('fetch')}
          disabled={running !== null}
        >
          <RefreshCw
            className={cn(
              'h-3 w-3',
              running === 'fetch' && 'animate-spin motion-reduce:animate-none',
            )}
          />
        </HeaderButton>
      ) : null}
    </div>
  );
}

/** Branch, tracking state and the one button that matters right now (sync, push, publish). */
export function BranchBar({
  projectId,
  state,
  onOpenGithub,
}: {
  projectId: string;
  state: WorkspaceGitState;
  /** Opens the GitHub view. Only there when the repository has a remote to look at. */
  onOpenGithub?: () => void;
}): React.JSX.Element {
  const setGitPanel = useWorkspaceStore((s) => s.setGitPanel);
  const revealPanelSection = useWorkspaceStore((s) => s.revealPanelSection);
  const showLineStats = useWorkspaceStore((s) => s.gitPanel.showLineStats);
  return (
    <div className={cn('flex h-9 shrink-0 items-center gap-1 pl-1.5 pr-1.5', HAIRLINE_BELOW)}>
      <SimpleTooltip
        label={
          state.detached
            ? `Detached at ${state.head}`
            : state.upstream
              ? `Tracking ${state.upstream}. Click to switch branch`
              : state.hasRemote
                ? 'This branch is not published yet. Click to switch branch'
                : 'No remote configured. Click to switch branch'
        }
      >
        <button
          type="button"
          onClick={() => revealPanelSection('branches')}
          className="flex h-6 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-full px-2 text-left text-xs outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <GitBranch className="h-3 w-3 shrink-0 text-primary" />
          <span className="truncate font-mono font-medium">
            {state.detached ? `detached ${state.head ?? ''}` : (state.branch ?? 'no branch')}
          </span>
        </button>
      </SimpleTooltip>
      <BranchPrPill projectId={projectId} />
      <SyncControls projectId={projectId} state={state} />
      <HeaderButton
        label={showLineStats ? 'Hide line totals' : 'Show line totals'}
        active={showLineStats}
        onClick={() => setGitPanel({ showLineStats: !showLineStats })}
      >
        <ChartSimple className="h-3 w-3" />
      </HeaderButton>
      {onOpenGithub ? (
        <HeaderButton label="Open the GitHub view" onClick={onOpenGithub}>
          <Github className="h-3 w-3" />
        </HeaderButton>
      ) : null}
    </div>
  );
}

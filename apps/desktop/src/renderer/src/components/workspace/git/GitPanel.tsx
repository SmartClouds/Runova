import type { Project } from '@runova/core';
import { baseName, forgeWords, parseScopeId } from '@runova/core';
import type { WorkspaceGitState } from '@shared/apiTypes';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { vscodeMark } from '@/components/brandMarks';
import { ForgeProvider, forgeOf } from '@/components/forge/ForgeProvider';
import { useProjectHost } from '@/components/forge/useGitlabConnections';
import {
  AnglesLeft,
  AnglesRight,
  CollapseAll,
  Expand,
  FilePlus,
  Flask,
  FolderPlus,
  FolderTree,
  GitBranch,
  History,
  ListTodo,
  Plus,
  RefreshCw,
} from '@/components/icons';
import { EmptyState } from '@/components/pageKit';
import { RelayTrack } from '@/components/relay/RelayTrack';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { useWorktrees } from '@/hooks/useWorktrees';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { useShortcutLabel } from '@/stores/shortcutStore';
import { ensureTestRunSubscription } from '@/stores/testsStore';
import {
  GIT_PANEL_DEFAULT_WIDTH,
  GIT_PANEL_MAX_WIDTH,
  GIT_PANEL_MIN_WIDTH,
  SOURCE_CONTROL_SECTIONS,
  type SourceControlSection,
  useWorkspaceStore,
} from '@/stores/workspaceStore';
import { useWorktreeDialogStore } from '@/stores/worktreeDialogStore';
import { TestsSection, TestsTabActions, useTestsFailedCount } from '../tests/TestsSection';
import { WorktreeFinishSlot } from '../worktrees/WorktreeFinishCard';
import { WorktreesSection } from '../worktrees/WorktreesSection';
import { BranchBar } from './BranchBar';
import { BranchesSection } from './BranchesSection';
import { ChangesBody } from './ChangesView';
import { CommitsSection } from './CommitsSection';
import { ExplorerSection } from './ExplorerSection';
import { collapseAll, startCreateAtFocus } from './explorer/actions';
import { ExplorerSearchToggle } from './explorer/ExplorerSearchToggle';
import { GithubHubDialog, type GithubHubTab } from './github/GithubHubDialog';
import type { GithubHubLocalTab } from './github/useGithubHub';
import { HistorySection } from './HistorySection';
import { OperationNotice } from './OperationNotice';
import { PanelNotice } from './PanelNotice';
import { PanelIconButton, type PanelTabDef, PanelTabs } from './PanelTabs';
import { PipelinesDialog } from './PipelinesDialog';
import { PipelinesSection } from './PipelinesSection';
import { pullRequestAttention } from './pr/BranchPrPill';
import { PullRequestDialog } from './pr/PullRequestDialog';
import { PullRequestSection } from './pr/PullRequestSection';
import { usePullRequest } from './pr/usePullRequest';
import { SourceSection, SourceSectionSplitter } from './SourceSection';
import { StashesSection, StashMenu, useStashes } from './StashesSection';
import { usePipelineStatus } from './usePipelineStatus';
import { useGitActions, useWorkspaceGitState } from './useWorkspaceGit';

/**
 * Fetches once per project when its panel first shows, so the ahead and behind counts mean
 * something before the user asks for anything.
 */
function useInitialFetch(projectId: string, hasRemote: boolean | undefined): void {
  const queryClient = useQueryClient();
  const fetchedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!hasRemote || fetchedFor.current === projectId) return;
    fetchedFor.current = projectId;
    void window.runova.git.fetch(projectId).then(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.gitWorkspaceState(projectId) });
    });
  }, [projectId, hasRemote, queryClient]);
}

type PullRequestQuery = ReturnType<typeof usePullRequest>;

/**
 * The Source control tab: the branch bar on top, then changes, branches, commits, the pull
 * request and pipelines as sections that fold away.
 */
function SourceControlBody({
  project,
  state,
  pullRequest,
  creatingBranch,
  onCreatingBranchChange,
}: {
  project: Project;
  state: WorkspaceGitState | undefined;
  pullRequest: PullRequestQuery;
  creatingBranch: boolean;
  onCreatingBranchChange: (creating: boolean) => void;
}): React.JSX.Element {
  const navigate = useNavigate();
  // The remote says which host this is at once; the pull request read says it again when it lands.
  const host = useProjectHost(project.id, state?.hasRemote === true);
  const forge = forgeOf(pullRequest.data) ?? host.data?.forge ?? null;
  const words = forgeWords(forge?.kind ?? 'github');
  const actions = useGitActions(project.id);
  const openSections = useWorkspaceStore((s) => s.gitPanel.openSourceSections);
  const setSectionOpen = useWorkspaceStore((s) => s.setSourceSectionOpen);
  const sectionHeights = useWorkspaceStore((s) => s.gitPanel.sourceSectionHeights);
  const setSectionHeights = useWorkspaceStore((s) => s.setSourceSectionHeights);
  const sectionsRef = useRef<HTMLDivElement>(null);
  const revealPanelSection = useWorkspaceStore((s) => s.revealPanelSection);
  const [prDialogOpen, setPrDialogOpen] = useState(false);
  // The section and its larger view read one shared status, so a failed refresh can't leave them
  // disagreeing. It only reads while one of them is on screen: a folded section renders nothing.
  const [pipelinesDialog, setPipelinesDialog] = useState<{
    open: boolean;
    workflowId: number | null;
  }>({ open: false, workflowId: null });
  // No tab means the one the view was last left on.
  const [githubHub, setGithubHub] = useState<{ open: boolean; tab?: GithubHubTab }>({
    open: false,
  });
  const pipelines = usePipelineStatus(project.id, {
    enabled:
      state?.isRepo === true && (openSections.pipelines || pipelinesDialog.open || githubHub.open),
  });
  const openCreateWorktree = useWorktreeDialogStore((s) => s.openCreate);
  const worktreeCount = useWorktrees(parseScopeId(project.id).projectId).data?.length ?? 0;
  // Cheap (`git stash list`), so the Stashes header can carry its count like Commits does.
  const stashCount = useStashes(project.id, state?.isRepo === true).data?.length ?? 0;

  if (!state) {
    return (
      <div className="space-y-1 p-2.5" aria-busy>
        <Skeleton className="mb-2 h-[4.5rem] w-full rounded-[1.25rem]" />
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-6 rounded-lg" style={{ width: `${92 - i * 7}%` }} />
        ))}
      </div>
    );
  }

  if (!state.isRepo) {
    return (
      <EmptyState
        size="sm"
        icon={GitBranch}
        title="Not a git repository"
        description={
          <span className="block text-xs">
            Initialize one from the project's Git tab to see changes here.
          </span>
        }
        action={
          <Button
            type="button"
            variant="soft"
            size="xs"
            onClick={() => navigate(`/projects/${parseScopeId(project.id).projectId}?tab=git`)}
          >
            Open the Git tab
          </Button>
        }
        className="flex-1 px-6"
      />
    );
  }

  const total =
    state.staged.length + state.unstaged.length + state.untracked.length + state.conflicts.length;
  const prAttention = pullRequestAttention(pullRequest.data?.pr);
  // The changes always take what is left, so only the other sections keep a dragged height.
  const sized = (section: SourceControlSection, height: number | undefined) =>
    section === 'changes' ? {} : { [section]: height };
  const resized = SOURCE_CONTROL_SECTIONS.some(
    (section) =>
      section !== 'changes' && openSections[section] && sectionHeights[section] !== undefined,
  );
  const fold = (section: SourceControlSection) => {
    const index = SOURCE_CONTROL_SECTIONS.indexOf(section);
    const upper = SOURCE_CONTROL_SECTIONS.slice(0, index)
      .reverse()
      .find((other) => openSections[other]);
    const lower = SOURCE_CONTROL_SECTIONS.slice(index).find((other) => openSections[other]);
    return {
      id: section,
      open: openSections[section],
      onToggle: () => setSectionOpen(section, !openSections[section]),
      height: sectionHeights[section],
      resized,
      splitter:
        upper && lower ? (
          <SourceSectionSplitter
            containerRef={sectionsRef}
            upper={upper}
            lower={lower}
            onResize={(above, below) =>
              setSectionHeights({ ...sized(upper, above), ...sized(lower, below) })
            }
            onReset={() =>
              setSectionHeights({ ...sized(upper, undefined), ...sized(lower, undefined) })
            }
          />
        ) : undefined,
    };
  };

  /** The button that opens a local section in the GitHub view. Only there with a remote. */
  const larger = (tab: GithubHubLocalTab, title: string): React.ReactNode =>
    state.hasRemote ? (
      <PanelIconButton
        label={`Open ${title} in a larger view`}
        onClick={() => setGithubHub({ open: true, tab })}
      >
        <Expand className="h-2.5 w-2.5" />
      </PanelIconButton>
    ) : null;

  return (
    <ForgeProvider forge={forge}>
      <BranchBar
        projectId={project.id}
        state={state}
        onOpenGithub={state.hasRemote ? () => setGithubHub({ open: true }) : undefined}
      />
      <OperationNotice project={project} state={state} actions={actions} />
      <WorktreeFinishSlot project={project} />
      <div ref={sectionsRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <SourceSection
          {...fold('changes')}
          primary
          title="Changes"
          count={total}
          countLabel={`${total} changed file${total === 1 ? '' : 's'}`}
          countTone={state.conflicts.length > 0 ? 'destructive' : 'default'}
          actions={
            <>
              <StashMenu project={project} state={state} actions={actions} />
              {larger('changes', 'Changes')}
            </>
          }
        >
          <ChangesBody project={project} state={state} actions={actions} />
        </SourceSection>
        <SourceSection
          {...fold('stashes')}
          title="Stashes"
          count={stashCount}
          countLabel={`${stashCount} ${stashCount === 1 ? 'stash' : 'stashes'}`}
          actions={larger('stashes', 'Stashes')}
        >
          <StashesSection project={project} />
        </SourceSection>
        <SourceSection
          {...fold('branches')}
          title="Branches"
          actions={
            <>
              <PanelIconButton label="New branch" onClick={() => onCreatingBranchChange(true)}>
                <Plus className="h-2.5 w-2.5" />
              </PanelIconButton>
              {larger('branches', 'Branches')}
            </>
          }
        >
          <BranchesSection
            project={project}
            state={state}
            creating={creatingBranch}
            onCreatingChange={onCreatingBranchChange}
          />
        </SourceSection>
        <SourceSection
          {...fold('worktrees')}
          title="Worktrees"
          count={worktreeCount}
          countLabel={`${worktreeCount} worktree${worktreeCount === 1 ? '' : 's'}`}
          actions={
            <>
              <PanelIconButton
                label="New worktree"
                onClick={() =>
                  openCreateWorktree({ projectId: parseScopeId(project.id).projectId })
                }
              >
                <Plus className="h-2.5 w-2.5" />
              </PanelIconButton>
              {larger('worktrees', 'Worktrees')}
            </>
          }
        >
          <WorktreesSection project={project} />
        </SourceSection>
        <SourceSection
          {...fold('commits')}
          title="Commits"
          count={state.ahead}
          countLabel={`${state.ahead} unpushed commit${state.ahead === 1 ? '' : 's'}`}
          actions={larger('commits', 'Commits')}
        >
          <CommitsSection project={project} state={state} />
        </SourceSection>
        <SourceSection
          {...fold('pullRequest')}
          title={words.changeTitle}
          count={prAttention.count}
          countLabel={prAttention.failing ? 'Checks failing' : 'Needs attention'}
          countTone={prAttention.failing ? 'destructive' : 'default'}
          actions={
            state.hasRemote ? (
              <>
                <PanelIconButton
                  label={`Refresh ${words.change}`}
                  onClick={() => void pullRequest.refetch()}
                >
                  <RefreshCw
                    className={cn(
                      'h-2.5 w-2.5',
                      pullRequest.isFetching && 'animate-spin motion-reduce:animate-none',
                    )}
                  />
                </PanelIconButton>
                <PanelIconButton
                  label="Open in a larger view"
                  onClick={() => setPrDialogOpen(true)}
                >
                  <Expand className="h-2.5 w-2.5" />
                </PanelIconButton>
              </>
            ) : null
          }
        >
          {state.hasRemote ? (
            <PullRequestSection
              project={project}
              status={pullRequest.data}
              loading={pullRequest.isPending}
              onRetry={() => void pullRequest.refetch()}
              onNewBranch={() => {
                revealPanelSection('branches');
                onCreatingBranchChange(true);
              }}
            />
          ) : (
            // The pull request is never read without a remote, so it would load forever.
            <PanelNotice
              title="No remote"
              body="Add a GitHub or GitLab remote and publish the branch to open a pull or merge request."
            />
          )}
        </SourceSection>
        <SourceSection
          {...fold('pipelines')}
          title="Pipelines"
          actions={
            state.hasRemote ? (
              <PanelIconButton
                label="Open pipelines in a larger view"
                onClick={() => setPipelinesDialog({ open: true, workflowId: null })}
              >
                <Expand className="h-2.5 w-2.5" />
              </PanelIconButton>
            ) : null
          }
        >
          <PipelinesSection
            project={project}
            view={pipelines.view}
            retrying={pipelines.retrying}
            onRetry={pipelines.retry}
            onOpenDetails={(workflowId) => setPipelinesDialog({ open: true, workflowId })}
          />
        </SourceSection>
      </div>
      <PipelinesDialog
        project={project}
        open={pipelinesDialog.open}
        onOpenChange={(open) => setPipelinesDialog((current) => ({ ...current, open }))}
        state={pipelines}
        workflowId={pipelinesDialog.workflowId}
      />
      {state.hasRemote ? (
        <PullRequestDialog
          project={project}
          open={prDialogOpen}
          onOpenChange={setPrDialogOpen}
          status={pullRequest.data}
          loading={pullRequest.isPending}
          fetching={pullRequest.isFetching}
          onRetry={() => void pullRequest.refetch()}
          onNewBranch={() => {
            revealPanelSection('branches');
            onCreatingBranchChange(true);
          }}
        />
      ) : null}
      {state.hasRemote ? (
        <GithubHubDialog
          project={project}
          open={githubHub.open}
          onOpenChange={(open) => setGithubHub((current) => ({ ...current, open }))}
          initialTab={githubHub.tab}
          gitState={state}
          status={pullRequest.data}
          loading={pullRequest.isPending}
          fetching={pullRequest.isFetching}
          onRetry={() => void pullRequest.refetch()}
          pipelines={pipelines}
        />
      ) : null}
    </ForgeProvider>
  );
}

/** The right-hand panel: source control, files, agent sessions and tests. */
export function GitPanel({
  project,
  visible,
}: {
  project: Project;
  visible: boolean;
}): React.JSX.Element {
  const width = useWorkspaceStore((s) => s.gitPanel.width);
  const collapsed = useWorkspaceStore((s) => s.gitPanel.collapsed);
  const setGitPanel = useWorkspaceStore((s) => s.setGitPanel);
  const toggleLabel = useShortcutLabel('workspace.toggleGitPanel');
  const activeSection = useWorkspaceStore((s) => s.gitPanel.activeSection);
  const queryClient = useQueryClient();
  const [creatingBranch, setCreatingBranch] = useState(false);
  const query = useWorkspaceGitState(project.id, visible);
  const state = query.data;
  useInitialFetch(project.id, state?.isRepo && state.hasRemote);
  const [resizing, setResizing] = useState(false);
  const failedTests = useTestsFailedCount(project.id);
  // Runs keep reporting while the Tests tab is closed, so the badge stays true.
  useEffect(() => ensureTestRunSubscription(), []);
  const count = state
    ? state.staged.length + state.unstaged.length + state.untracked.length + state.conflicts.length
    : 0;
  // Read while the panel shows, not just the tab, so its badge and the branch pill stay current.
  const pullRequest = usePullRequest(project.id, {
    visible: visible && !collapsed && Boolean(state?.isRepo && state.hasRemote),
    branch: state?.branch,
    head: state?.head,
    ahead: state?.ahead,
    upstream: state?.upstream,
  });
  const prAttention = pullRequestAttention(pullRequest.data?.pr);

  function startResize(event: React.PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = width;
    setResizing(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = (move: PointerEvent): void => {
      const next = Math.round(startWidth + (startX - move.clientX));
      setGitPanel({ width: Math.min(GIT_PANEL_MAX_WIDTH, Math.max(GIT_PANEL_MIN_WIDTH, next)) });
    };
    const onUp = (up: PointerEvent): void => {
      handle.releasePointerCapture(up.pointerId);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setResizing(false);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  }

  const tabs: PanelTabDef[] = [
    {
      id: 'sourceControl',
      title: 'Source control',
      icon: GitBranch,
      // A failing pull request outranks the changed-file count.
      count: prAttention.failing ? prAttention.count : count,
      countTone: prAttention.failing ? 'destructive' : 'default',
      render: () => (
        <SourceControlBody
          project={project}
          state={state}
          pullRequest={pullRequest}
          creatingBranch={creatingBranch}
          onCreatingBranchChange={setCreatingBranch}
        />
      ),
    },
    {
      id: 'explorer',
      title: 'Explorer',
      icon: FolderTree,
      toolbarTitle: baseName(project.folderPath) || project.name,
      actions: (
        <>
          <ExplorerSearchToggle projectId={project.id} />
          <PanelIconButton label="New File…" onClick={() => startCreateAtFocus(project, 'newFile')}>
            <FilePlus className="h-2.5 w-2.5" />
          </PanelIconButton>
          <PanelIconButton
            label="New Folder…"
            onClick={() => startCreateAtFocus(project, 'newFolder')}
          >
            <FolderPlus className="h-2.5 w-2.5" />
          </PanelIconButton>
          <PanelIconButton
            label="Open in VS Code"
            onClick={() =>
              void window.runova.shell
                .openInEditor(project.folderPath)
                .catch((error: Error) => toast.error(error.message))
            }
          >
            <svg role="img" viewBox="0 0 24 24" fill="currentColor" className="h-2.5 w-2.5">
              <path d={vscodeMark.path} />
            </svg>
          </PanelIconButton>
          <PanelIconButton
            label="Refresh files"
            onClick={() =>
              void queryClient.invalidateQueries({ queryKey: ['workspace-explorer', project.id] })
            }
          >
            <RefreshCw className="h-2.5 w-2.5" />
          </PanelIconButton>
          <PanelIconButton label="Collapse Folders" onClick={() => collapseAll(project.id)}>
            <CollapseAll className="h-2.5 w-2.5" />
          </PanelIconButton>
        </>
      ),
      render: () => <ExplorerSection project={project} state={state} />,
    },
    {
      id: 'history',
      title: 'Agent sessions',
      icon: History,
      actions: (
        <PanelIconButton
          label="Refresh sessions"
          onClick={() =>
            void queryClient.invalidateQueries({ queryKey: queryKeys.agentHistory(project.id) })
          }
        >
          <RefreshCw className="h-2.5 w-2.5" />
        </PanelIconButton>
      ),
      render: () => <HistorySection project={project} />,
    },
    {
      id: 'tests',
      title: 'Tests',
      icon: Flask,
      count: failedTests || undefined,
      // Its own row under the tab icons, so the run buttons are not crowded in with them.
      toolbarTitle: 'Tests',
      actions: <TestsTabActions project={project} />,
      render: () => <TestsSection project={project} />,
    },
    {
      id: 'tasks',
      title: 'Tasks',
      icon: ListTodo,
      render: () => <RelayTrack project={project} />,
    },
  ];

  if (collapsed) {
    return (
      <aside className="chrome-island my-1.5 mr-1.5 flex w-10 shrink-0 flex-col items-center gap-0.5 py-2">
        <SimpleTooltip
          label={toggleLabel ? `Show the panel (${toggleLabel})` : 'Show the panel'}
          side="left"
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Show the panel"
            onClick={() => setGitPanel({ collapsed: false })}
            className="mb-1"
          >
            <AnglesLeft />
          </Button>
        </SimpleTooltip>
        {tabs.map((tab) => (
          <SimpleTooltip key={tab.id} label={tab.title} side="left">
            <button
              type="button"
              aria-label={tab.title}
              onClick={() => setGitPanel({ collapsed: false, activeSection: tab.id })}
              className={cn(
                'relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60',
                tab.id === activeSection
                  ? 'bg-primary/12 text-primary'
                  : 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground',
              )}
            >
              <tab.icon className="h-3.5 w-3.5" />
              {tab.count ? (
                <span
                  className={cn(
                    'absolute -right-0.5 -top-0.5 min-w-4 rounded-full px-1 text-center text-[9px] font-bold leading-4 tabular-nums',
                    tab.countTone === 'destructive'
                      ? 'bg-destructive text-destructive-foreground'
                      : 'bg-primary text-primary-foreground',
                  )}
                >
                  {tab.count > 99 ? '99+' : tab.count}
                </span>
              ) : null}
            </button>
          </SimpleTooltip>
        ))}
      </aside>
    );
  }

  return (
    <aside
      aria-label="Project panel"
      style={{ width }}
      className="relative my-1.5 mr-1.5 flex shrink-0 flex-col"
    >
      {/* The island is an inner box so its clipping doesn't cut off the resize handle,
          which straddles the island's left edge. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize changes panel"
        onPointerDown={startResize}
        onDoubleClick={() => setGitPanel({ width: GIT_PANEL_DEFAULT_WIDTH })}
        className="group absolute inset-y-0 -left-1 z-20 flex w-2 cursor-col-resize justify-center"
      >
        <span
          className={cn(
            'h-full w-px transition-colors',
            resizing ? 'bg-primary' : 'bg-transparent group-hover:bg-primary/60',
          )}
        />
      </div>

      <div className="chrome-island flex min-h-0 flex-1 flex-col">
        <PanelTabs
          tabs={tabs}
          trailing={
            <PanelIconButton
              label={toggleLabel ? `Hide the panel (${toggleLabel})` : 'Hide the panel'}
              onClick={() => setGitPanel({ collapsed: true })}
            >
              <AnglesRight className="h-3 w-3" />
            </PanelIconButton>
          }
        />
      </div>
    </aside>
  );
}

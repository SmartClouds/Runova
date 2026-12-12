import type { Project } from '@runova/core';
import type { GitBranchInfo, WorkspaceGitState } from '@shared/apiTypes';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useForge } from '@/components/forge/ForgeProvider';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CloudDownload,
  ExternalLink,
  FolderPlus,
  GitBranch,
  Plus,
  Trash2,
} from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/lib/queryKeys';
import { ActivityChart } from '../../../projects/GitBranchHistoryDialog';
import { type BranchActions, BranchesSection, useBranchActions } from '../BranchesSection';
import { HeaderButton } from '../HeaderButton';
import { CommitHistory } from './CommitHistory';
import { ListHeading, LocalSplit, PickHint } from './localParts';

/** The branch list on the left; the picked branch, its activity and its commits on the right. */
export function BranchesTab({
  project,
  state,
  creating,
  onCreatingChange,
  onLeave,
}: {
  project: Project;
  state: WorkspaceGitState;
  creating: boolean;
  onCreatingChange: (creating: boolean) => void;
  /** Closes the dialog, for a branch that opens in another workspace. */
  onLeave: () => void;
}): React.JSX.Element {
  const actions = useBranchActions(project, state);
  const [pickedName, setPickedName] = useState<string | null>(null);
  const { branches } = actions;
  const picked =
    branches.find((b) => b.name === pickedName) ??
    branches.find((b) => b.name === state.branch) ??
    branches[0] ??
    null;
  const localCount = branches.filter((b) => b.local).length;
  const remoteCount = branches.filter((b) => !b.local && b.remote).length;

  return (
    <LocalSplit
      list={
        <>
          <ListHeading
            icon={GitBranch}
            title="Branches"
            meta={
              actions.loading
                ? 'Reading branches…'
                : `${localCount} local${remoteCount > 0 ? ` · ${remoteCount} only on the remote` : ''}`
            }
            actions={
              <HeaderButton label="New branch" onClick={() => onCreatingChange(true)}>
                <Plus className="h-3 w-3" />
              </HeaderButton>
            }
          />
          <div className="flex min-h-0 flex-1 flex-col pt-1.5">
            <BranchesSection
              project={project}
              state={state}
              creating={creating}
              onCreatingChange={onCreatingChange}
              actions={actions}
              selection={{
                selected: picked?.name ?? null,
                onSelect: (branch) => setPickedName(branch.name),
              }}
            />
          </div>
        </>
      }
      detail={
        picked ? (
          <BranchDetails
            key={picked.name}
            project={project}
            state={state}
            branch={picked}
            actions={actions}
            onLeave={onLeave}
          />
        ) : actions.loading ? null : (
          <PickHint
            icon={GitBranch}
            title="No branches yet"
            description="Make the first commit, then branches show up here."
          />
        )
      }
    />
  );
}

function BranchDetails({
  project,
  state,
  branch,
  actions,
  onLeave,
}: {
  project: Project;
  state: WorkspaceGitState;
  branch: GitBranchInfo;
  actions: BranchActions;
  onLeave: () => void;
}): React.JSX.Element {
  const { words } = useForge();
  const current = branch.name === state.branch;
  const holder = current ? null : actions.holderOf(branch);
  const deletable =
    !current && !holder && branch.name !== actions.defaultBranch && branch.name !== 'master';
  const busy = actions.busy !== null;
  const history = useQuery({
    // The current branch moves with every commit, so HEAD is in its key.
    queryKey: [
      ...queryKeys.gitBranchHistory(project.id, branch.name),
      current ? (state.head ?? '') : '',
      state.tagsSignature,
    ],
    queryFn: () => window.runova.git.branchHistory(project.id, branch.name),
    meta: { silentLoading: true },
  });

  async function checkOut(): Promise<void> {
    // A branch open somewhere else opens that workspace, which is behind this dialog.
    if (holder) onLeave();
    await actions.switchTo(branch);
  }

  return (
    <section
      aria-label={`Branch ${branch.name}`}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="flex flex-wrap items-start gap-3 px-6 pb-4 pt-5 shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)]">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/20 to-primary/5 text-primary ring-1 ring-inset ring-primary/20">
          {branch.local ? <GitBranch className="h-4 w-4" /> : <CloudDownload className="h-4 w-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 truncate font-mono text-lg font-semibold tracking-tight">
              {branch.name}
            </h2>
            {current ? <Chip tone="primary">Current</Chip> : null}
            {branch.name === actions.defaultBranch ? <Chip>Default</Chip> : null}
            {branch.local && !branch.remote ? <Chip tone="warning">Local only</Chip> : null}
            {!branch.local ? <Chip>Only on the remote</Chip> : null}
            {holder ? (
              <Chip tone="primary">
                {holder.kind === 'main' ? 'In the main checkout' : 'In a worktree'}
              </Chip>
            ) : null}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <TrackingLine state={state} current={current} branch={branch} />
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!current ? (
            <Button
              size="sm"
              shape="pill"
              aria-label={
                holder ? `Open the workspace that has ${branch.name}` : `Check out ${branch.name}`
              }
              onClick={() => void checkOut()}
              disabled={busy}
            >
              <ArrowRight />
              {holder ? 'Open its workspace' : 'Check out'}
            </Button>
          ) : null}
          {!current && !holder ? (
            <Button
              size="sm"
              shape="pill"
              variant="soft"
              aria-label={`Open ${branch.name} in a new worktree`}
              onClick={() => actions.newWorktree(branch)}
              disabled={busy}
            >
              <FolderPlus />
              New worktree
            </Button>
          ) : null}
          {branch.remote ? (
            <Button
              size="sm"
              shape="pill"
              variant="soft"
              aria-label={`Open ${branch.name} on ${words.name}`}
              onClick={() => void actions.openOnRemote(branch)}
            >
              <ExternalLink />
              On {words.name}
            </Button>
          ) : null}
          {deletable ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Delete ${branch.name}`}
              onClick={() => void actions.remove(branch)}
              disabled={busy}
              className="hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 />
            </Button>
          ) : null}
        </div>
      </div>

      <div className="space-y-6 px-6 py-5">
        {history.isPending ? (
          <div className="space-y-3" aria-busy>
            <Skeleton className="h-24 rounded-xl" />
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-8 rounded-lg" style={{ width: `${92 - i * 8}%` }} />
            ))}
          </div>
        ) : history.isError ? (
          <p className="text-sm text-destructive">
            {(history.error as Error).message || 'Could not read this branch.'}
          </p>
        ) : (
          <>
            <ActivityChart activity={history.data?.activity ?? []} />
            <div className="space-y-2">
              <p className="text-sm font-medium">Recent commits</p>
              {history.data && history.data.commits.length > 0 ? (
                <CommitHistory
                  commits={history.data.commits}
                  label={`Commits on ${branch.name}`}
                  unpushed={current ? state.ahead : 0}
                />
              ) : (
                <p className="text-sm text-muted-foreground">No commits on this branch yet.</p>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/** Where the branch stands against its remote, as far as the working tree state tells. */
function TrackingLine({
  state,
  current,
  branch,
}: {
  state: WorkspaceGitState;
  current: boolean;
  branch: GitBranchInfo;
}): React.JSX.Element {
  if (!current) {
    return (
      <span>
        {branch.local
          ? branch.remote
            ? 'Also on the remote'
            : 'Not pushed anywhere yet'
          : 'Check it out to work on it locally'}
      </span>
    );
  }
  if (!state.upstream) {
    return <span>{state.hasRemote ? 'Not published yet' : 'No remote configured'}</span>;
  }
  return (
    <>
      <span>
        Tracking <span className="font-mono text-foreground/80">{state.upstream}</span>
      </span>
      {state.ahead > 0 ? (
        <span className="inline-flex items-center gap-0.5 tabular-nums text-primary">
          <ArrowUp className="h-3 w-3" />
          {state.ahead} to push
        </span>
      ) : null}
      {state.behind > 0 ? (
        <span className="inline-flex items-center gap-0.5 tabular-nums text-warning">
          <ArrowDown className="h-3 w-3" />
          {state.behind} to pull
        </span>
      ) : null}
      {state.ahead === 0 && state.behind === 0 ? <span>Up to date</span> : null}
    </>
  );
}

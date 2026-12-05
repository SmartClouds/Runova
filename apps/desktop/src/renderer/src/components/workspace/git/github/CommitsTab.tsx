import type { Project } from '@runova/core';
import type { GitCommitInfo, WorkspaceGitState } from '@shared/apiTypes';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { GitCommit, Tag } from '@/components/icons';
import { Chip, EmptyState } from '@/components/pageKit';
import { Skeleton } from '@/components/ui/skeleton';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { queryKeys } from '@/lib/queryKeys';
import { timeAgo } from '@/lib/time';
import { CommitFiles } from './CommitFiles';
import { CommitHistory } from './CommitHistory';
import { ListHeading, LocalSplit } from './localParts';

/** The current branch's history on the left; the picked commit's files and diffs on the right. */
export function CommitsTab({
  project,
  state,
}: {
  project: Project;
  state: WorkspaceGitState;
}): React.JSX.Element {
  const branch = state.branch ?? 'HEAD';
  const [pickedHash, setPickedHash] = useState<string | null>(null);
  const history = useQuery({
    // The same key the panel's Commits section uses, so the two share one read.
    queryKey: [
      ...queryKeys.gitBranchHistory(project.id, branch),
      state.head ?? '',
      state.tagsSignature,
    ],
    queryFn: () => window.runova.git.branchHistory(project.id, branch),
    enabled: Boolean(state.isRepo && state.head),
    meta: { silentLoading: true },
    placeholderData: (previous) => previous,
  });

  if (!state.head) {
    return (
      <EmptyState
        icon={GitCommit}
        title="No commits yet"
        description="Make the first commit from Changes and the history starts here."
        className="flex-1"
      />
    );
  }

  const commits = history.data?.commits ?? [];
  const pickedIndex = Math.max(
    0,
    commits.findIndex((c) => c.hash === pickedHash),
  );
  const picked = commits[pickedIndex] ?? null;

  return (
    <LocalSplit
      list={
        <>
          <ListHeading
            icon={GitCommit}
            title="Commits"
            meta={
              <>
                On <span className="font-mono">{state.detached ? state.head : branch}</span>
                {state.ahead > 0 ? (
                  <span className="text-primary"> · {state.ahead} not pushed</span>
                ) : null}
              </>
            }
          />
          <div className="min-h-0 flex-1 overflow-y-auto py-1.5 pl-1">
            {history.isPending ? (
              <div className="space-y-1.5 p-2" aria-busy>
                {Array.from({ length: 8 }, (_, i) => (
                  <Skeleton
                    key={i}
                    className="h-9 rounded-lg"
                    style={{ width: `${95 - i * 5}%` }}
                  />
                ))}
              </div>
            ) : history.isError ? (
              <p className="p-3 text-xs text-destructive">
                {(history.error as Error).message || 'Could not read the history.'}
              </p>
            ) : (
              <CommitHistory
                commits={commits}
                label={`Commits on ${branch}`}
                unpushed={state.ahead}
                selected={picked?.hash ?? null}
                onSelect={(commit) => setPickedHash(commit.hash)}
              />
            )}
          </div>
        </>
      }
      detail={
        picked ? (
          <CommitDetails
            key={picked.hash}
            project={project}
            commit={picked}
            unpushed={pickedIndex < state.ahead}
          />
        ) : null
      }
    />
  );
}

function CommitDetails({
  project,
  commit,
  unpushed,
}: {
  project: Project;
  commit: GitCommitInfo;
  unpushed: boolean;
}): React.JSX.Element {
  return (
    <section
      aria-label={`Commit ${commit.subject || commit.shortHash}`}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="px-6 pb-4 pt-5 shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)]">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 truncate text-lg font-semibold tracking-tight">
            {commit.subject || '(no subject)'}
          </h2>
          {unpushed ? <Chip tone="primary">Not pushed yet</Chip> : null}
          {commit.tags.map((tag) => (
            <Chip key={tag} tone="success" className="gap-1 font-mono [&_svg]:size-2.5">
              <Tag />
              {tag}
            </Chip>
          ))}
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{commit.author}</span>
          {commit.date ? (
            <>
              <span aria-hidden>·</span>
              <span>{timeAgo(commit.date)}</span>
            </>
          ) : null}
          <span aria-hidden>·</span>
          <SimpleTooltip label="Copy full hash">
            <button
              type="button"
              onClick={() =>
                void navigator.clipboard
                  .writeText(commit.hash)
                  .then(() => toast.success('Copied the commit hash'))
              }
              className="rounded px-1 font-mono transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
            >
              {commit.shortHash}
            </button>
          </SimpleTooltip>
          {commit.parents.length > 1 ? (
            <>
              <span aria-hidden>·</span>
              <span>Merge, shown against its first parent</span>
            </>
          ) : null}
        </p>
      </div>
      <CommitFiles
        project={project}
        groups={[{ hash: commit.hash, label: `Files in ${commit.shortHash}` }]}
      />
    </section>
  );
}

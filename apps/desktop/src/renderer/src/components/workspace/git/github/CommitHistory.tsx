import type { GitCommitInfo } from '@shared/apiTypes';
import { useMemo } from 'react';
import { toast } from 'sonner';
import { ArrowUp, Tag } from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { timeAgo } from '@/lib/time';
import { cn } from '@/lib/utils';
import { buildCommitGraph, CommitGraphCell } from '../../../projects/GitBranchHistoryDialog';

/**
 * A branch's commits with the lane graph beside them, newest first. Rows can be picked when a
 * details view sits next to the list; the first `unpushed` commits are marked as not on the
 * remote yet.
 */
export function CommitHistory({
  commits,
  label,
  unpushed = 0,
  selected,
  onSelect,
}: {
  commits: GitCommitInfo[];
  label: string;
  unpushed?: number;
  selected?: string | null;
  onSelect?: (commit: GitCommitInfo) => void;
}): React.JSX.Element {
  const rows = useMemo(() => buildCommitGraph(commits), [commits]);
  const laneCount = Math.max(1, ...rows.map((row) => row.lane + 1));

  return (
    <ul aria-label={label} className="space-y-px">
      {rows.map((row, index) => {
        const { commit } = row;
        const picked = selected === commit.hash;
        const body = (
          <>
            <CommitGraphCell row={row} laneCount={laneCount} />
            <span className="flex min-w-0 flex-1 flex-col justify-center py-1">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="min-w-0 truncate text-[12.5px] leading-snug">
                  {commit.subject || '(no subject)'}
                </span>
                {commit.tags.map((tag) => (
                  <Chip
                    key={tag}
                    tone="primary"
                    className="h-4 max-w-[9rem] shrink-0 gap-1 truncate px-1.5 font-mono text-[10px] [&_svg]:size-2.5"
                  >
                    <Tag />
                    {tag}
                  </Chip>
                ))}
              </span>
              <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="truncate">{commit.author}</span>
                {commit.date ? (
                  <>
                    <span aria-hidden>·</span>
                    <span className="shrink-0">{timeAgo(commit.date)}</span>
                  </>
                ) : null}
                {index < unpushed ? (
                  <span className="inline-flex shrink-0 items-center gap-0.5 text-primary">
                    <ArrowUp className="h-2.5 w-2.5" />
                    unpushed
                  </span>
                ) : null}
              </span>
            </span>
          </>
        );
        return (
          <li key={commit.hash} className="group/commit flex items-stretch gap-1 pr-2">
            {onSelect ? (
              <button
                type="button"
                aria-current={picked ? 'true' : undefined}
                onClick={() => onSelect(commit)}
                className={cn(
                  'flex min-w-0 flex-1 cursor-pointer items-stretch rounded-lg pr-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60',
                  picked
                    ? 'bg-foreground/[0.09] ring-1 ring-inset ring-foreground/[0.14]'
                    : 'hover:bg-foreground/[0.05]',
                )}
              >
                {body}
              </button>
            ) : (
              <div className="flex min-w-0 flex-1 items-stretch pr-2">{body}</div>
            )}
            <CopyHash commit={commit} />
          </li>
        );
      })}
    </ul>
  );
}

function CopyHash({ commit }: { commit: GitCommitInfo }): React.JSX.Element {
  return (
    <SimpleTooltip label="Copy full hash">
      <button
        type="button"
        aria-label={`Copy ${commit.shortHash}`}
        onClick={() => {
          void navigator.clipboard
            .writeText(commit.hash)
            .then(() => toast.success('Copied the commit hash'));
        }}
        className="my-auto shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
      >
        {commit.shortHash}
      </button>
    </SimpleTooltip>
  );
}

import type { GitChangeEntry, Project } from '@runova/core';
import { useQueries } from '@tanstack/react-query';
import { useState } from 'react';
import { FileText } from '@/components/icons';
import { Skeleton } from '@/components/ui/skeleton';
import { splitGitPath } from '@/lib/git';
import { cn } from '@/lib/utils';
import { StatusLetter } from '../StatusLetter';
import { DiffPane, PickHint } from './localParts';

/** One commit's files under a heading. A stash has two: its tracked changes and its untracked files. */
export interface FileGroup {
  hash: string;
  /** Names the list for screen readers, e.g. "Files in stash@{0}". */
  label: string;
  /** Shown over the list when there is more than one group. */
  title?: string;
}

/** The query key the panel's commit rows use too, so a commit's files are read once. */
function filesKey(projectId: string, hash: string): readonly unknown[] {
  return ['git-commit-files', projectId, hash];
}

/**
 * What a commit (or stash) changed: its files in a strip along the top, the picked file's diff
 * filling the rest. The first file is shown straight away.
 */
export function CommitFiles({
  project,
  groups,
}: {
  project: Project;
  groups: FileGroup[];
}): React.JSX.Element {
  const results = useQueries({
    queries: groups.map((group) => ({
      queryKey: filesKey(project.id, group.hash),
      queryFn: () => window.runova.git.commitFiles(project.id, group.hash),
      staleTime: Number.POSITIVE_INFINITY,
      meta: { silentLoading: true },
    })),
  });
  const [picked, setPicked] = useState<{ hash: string; path: string } | null>(null);

  const loaded = groups.map((group, index) => ({
    group,
    files: results[index]?.data ?? [],
    pending: results[index]?.isPending ?? true,
  }));
  const all = loaded.flatMap(({ group, files }) =>
    files.map((entry) => ({ hash: group.hash, entry })),
  );
  const selection =
    all.find((f) => f.hash === picked?.hash && f.entry.path === picked.path) ?? all[0] ?? null;
  const pending = loaded.some((l) => l.pending);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="max-h-48 shrink-0 overflow-y-auto px-3 py-2 shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)]">
        {pending && all.length === 0 ? (
          <div className="space-y-1.5 px-1 py-1" aria-busy>
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-6 rounded-md" style={{ width: `${80 - i * 15}%` }} />
            ))}
          </div>
        ) : (
          loaded.map(({ group, files, pending: groupPending }) =>
            groupPending || files.length > 0 ? (
              <div key={group.hash} className="space-y-0.5">
                {groups.length > 1 && group.title ? (
                  <p className="px-2 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground/80">
                    {group.title}
                  </p>
                ) : null}
                <ul aria-label={group.label} className="space-y-px">
                  {files.map((entry) => (
                    <li key={entry.path}>
                      <FileButton
                        entry={entry}
                        selected={
                          selection?.hash === group.hash && selection.entry.path === entry.path
                        }
                        onSelect={() => setPicked({ hash: group.hash, path: entry.path })}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null,
          )
        )}
        {!pending && all.length === 0 ? (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">No file changes.</p>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        {selection ? (
          <DiffPane
            key={`${selection.hash}:${selection.entry.path}`}
            project={project}
            path={selection.entry.path}
            origPath={selection.entry.origPath}
            side="staged"
            commit={selection.hash}
            // A past commit has no other side to show and nothing to open in the editor.
            host={{ onShowSide: () => undefined, onOpenFile: () => undefined }}
          />
        ) : pending ? null : (
          <PickHint
            icon={FileText}
            title="Nothing to show"
            description="This one changed no files."
          />
        )}
      </div>
    </div>
  );
}

function FileButton({
  entry,
  selected,
  onSelect,
}: {
  entry: GitChangeEntry;
  selected: boolean;
  onSelect: () => void;
}): React.JSX.Element {
  const { dir, name } = splitGitPath(entry.path);
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      aria-label={entry.path}
      onClick={onSelect}
      className={cn(
        'flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-[12px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60',
        selected
          ? 'bg-foreground/[0.09] text-foreground ring-1 ring-inset ring-foreground/[0.14]'
          : 'text-foreground/85 hover:bg-foreground/[0.05] hover:text-foreground',
      )}
    >
      <StatusLetter status={entry.status} />
      <span className="shrink-0 truncate font-medium">{name}</span>
      {dir ? (
        <span className="min-w-0 truncate text-[11px] text-muted-foreground [direction:rtl]">
          <bdi>{dir.replace(/\/$/, '')}</bdi>
        </span>
      ) : null}
      {!entry.binary && (entry.additions || entry.deletions) ? (
        <span className="ml-auto shrink-0 pl-2 font-mono text-[10px] tabular-nums">
          <span className="text-success">+{entry.additions ?? 0}</span>{' '}
          <span className="text-destructive">−{entry.deletions ?? 0}</span>
        </span>
      ) : null}
    </button>
  );
}

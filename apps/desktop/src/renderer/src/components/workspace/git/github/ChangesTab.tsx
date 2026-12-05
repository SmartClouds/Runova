import type { Project } from '@runova/core';
import type { GitDiffSide, WorkspaceGitState } from '@shared/apiTypes';
import { useState } from 'react';
import { ChartSimple, CircleCheck, CodeCompare } from '@/components/icons';
import { EmptyState } from '@/components/pageKit';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { WorktreeFinishSlot } from '../../worktrees/WorktreeFinishCard';
import { type ChangeSelection, ChangesBody, changeKey, orderedChanges } from '../ChangesView';
import { HeaderButton } from '../HeaderButton';
import { StashMenu } from '../StashesSection';
import { type GitActions, openChangedFile } from '../useWorkspaceGit';
import { DiffPane, ListHeading, LocalSplit } from './localParts';

/**
 * The change the diff side shows. The one picked if it is still there; else the same file on its
 * other side, so staging a file keeps it in view; else the first change.
 */
function resolveSelection(
  changes: ChangeSelection[],
  picked: { side: GitDiffSide; path: string } | null,
): ChangeSelection | null {
  if (picked) {
    const exact = changes.find((c) => c.side === picked.side && c.entry.path === picked.path);
    if (exact) return exact;
    const moved = changes.find((c) => c.entry.path === picked.path);
    if (moved) return moved;
  }
  return changes[0] ?? null;
}

/** Stage and commit on the left, the picked file's diff on the right. */
export function ChangesTab({
  project,
  state,
  actions,
  onLeave,
}: {
  project: Project;
  state: WorkspaceGitState;
  actions: GitActions;
  /** Closes the dialog, for anything that has to happen in the workspace behind it. */
  onLeave: () => void;
}): React.JSX.Element {
  const [picked, setPicked] = useState<{ side: GitDiffSide; path: string } | null>(null);
  const showLineStats = useWorkspaceStore((s) => s.gitPanel.showLineStats);
  const setGitPanel = useWorkspaceStore((s) => s.setGitPanel);
  const changes = orderedChanges(state);
  const selection = resolveSelection(changes, picked);

  function openInEditor(path: string, binary?: boolean): void {
    onLeave();
    openChangedFile(project, state.projectPrefix, path, binary);
  }

  if (changes.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <WorktreeFinishSlot project={project} />
        <EmptyState
          icon={CircleCheck}
          title="Working tree clean"
          description={
            <span className="block max-w-sm">
              Nothing to stage or commit. Files your agents change show up here the moment they are
              written.
            </span>
          }
          className="flex-1"
        />
      </div>
    );
  }

  const additions = changes.reduce((sum, c) => sum + (c.entry.additions ?? 0), 0);
  const deletions = changes.reduce((sum, c) => sum + (c.entry.deletions ?? 0), 0);
  const conflicts = state.conflicts.length;

  return (
    <LocalSplit
      list={
        <>
          <ListHeading
            icon={CodeCompare}
            title="Changes"
            meta={
              <>
                {changes.length} file{changes.length === 1 ? '' : 's'}
                {conflicts > 0 ? (
                  <span className="text-destructive">
                    {' '}
                    · {conflicts} conflict{conflicts === 1 ? '' : 's'}
                  </span>
                ) : null}
                {additions + deletions > 0 ? (
                  <span className="font-mono tabular-nums">
                    {' '}
                    · <span className="text-success">+{additions}</span>{' '}
                    <span className="text-destructive">−{deletions}</span>
                  </span>
                ) : null}
              </>
            }
            actions={
              <>
                <HeaderButton
                  label={showLineStats ? 'Hide line totals' : 'Show line totals'}
                  active={showLineStats}
                  onClick={() => setGitPanel({ showLineStats: !showLineStats })}
                >
                  <ChartSimple className="h-3 w-3" />
                </HeaderButton>
                <StashMenu project={project} state={state} actions={actions} />
              </>
            }
          />
          <WorktreeFinishSlot project={project} />
          <div className="flex min-h-0 flex-1 flex-col pt-2">
            <ChangesBody
              project={project}
              state={state}
              actions={actions}
              target={{
                selectedKey: selection ? changeKey(selection.side, selection.entry.path) : null,
                onSelect: ({ side, entry }) => setPicked({ side, path: entry.path }),
                onOpenFile: (entry) => openInEditor(entry.path, entry.binary),
              }}
            />
          </div>
        </>
      }
      detail={
        selection ? (
          <DiffPane
            key={changeKey(selection.side, selection.entry.path)}
            project={project}
            path={selection.entry.path}
            side={selection.side}
            origPath={selection.entry.origPath}
            host={{
              onShowSide: (side) => setPicked({ side, path: selection.entry.path }),
              onOpenFile: () => openInEditor(selection.entry.path, selection.entry.binary),
            }}
          />
        ) : null
      }
    />
  );
}

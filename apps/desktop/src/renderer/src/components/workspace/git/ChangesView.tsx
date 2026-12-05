import type { GitChangeEntry, Project } from '@runova/core';
import { findGroup } from '@runova/core';
import type { GitDiffSide, WorkspaceGitState } from '@shared/apiTypes';
import { useState } from 'react';
import { ChevronRight, CircleCheck, Minus, Plus, Trash2, Undo } from '@/components/icons';
import { EmptyState, Notice, SECTION_HEADING } from '@/components/pageKit';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { type GitPanelSection, useWorkspaceStore } from '@/stores/workspaceStore';
import { ChangesSummary } from './ChangesSummary';
import { CommitBox } from './CommitBox';
import { FixConflictsButton } from './FixConflictsDialog';
import { GitFileRow } from './GitFileRow';
import { HeaderButton } from './HeaderButton';
import { SectionCount } from './SourceSection';
import { type GitActions, openChangedFile, useAiResolvingPaths } from './useWorkspaceGit';

/** One changed file as a list shows it: which list, and the entry itself. */
export interface ChangeSelection {
  side: GitDiffSide;
  entry: GitChangeEntry;
}

/** The key a change row goes by: its side and path, e.g. `staged:src/app.ts`. */
export function changeKey(side: GitDiffSide, path: string): string {
  return `${side}:${path}`;
}

/** Every change in the order the lists show them: conflicts, staged, unstaged, untracked. */
export function orderedChanges(state: WorkspaceGitState): ChangeSelection[] {
  return [
    ...state.conflicts.map((entry) => ({ side: 'conflict' as const, entry })),
    ...state.staged.map((entry) => ({ side: 'staged' as const, entry })),
    ...state.unstaged.map((entry) => ({ side: 'unstaged' as const, entry })),
    ...state.untracked.map((entry) => ({ side: 'untracked' as const, entry })),
  ];
}

interface SectionConfig {
  id: GitPanelSection;
  title: string;
  side: GitDiffSide;
  entries: GitChangeEntry[];
}

function SectionHeader({
  section,
  collapsed,
  onToggle,
  actions,
}: {
  section: SectionConfig;
  collapsed: boolean;
  onToggle: () => void;
  actions: React.ReactNode;
}): React.JSX.Element {
  return (
    // The island is the theme's background, so the sticky header uses it too and doesn't show
    // as a stripe of card colour over the rows.
    <div className="group/section sticky top-0 z-10 flex h-7 items-center gap-1 bg-background/90 pl-2 pr-2 backdrop-blur-sm">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        className="flex h-6 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-full px-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <ChevronRight
          className={cn(
            'h-2.5 w-2.5 shrink-0 text-muted-foreground/60 transition-transform duration-150 group-hover/section:text-muted-foreground',
            !collapsed && 'rotate-90',
          )}
        />
        <span
          className={cn(
            SECTION_HEADING,
            'truncate transition-colors group-hover/section:text-foreground/80',
            section.id === 'conflicts' && 'text-destructive group-hover/section:text-destructive',
          )}
        >
          {section.title}
        </span>
        <SectionCount tone={section.id === 'conflicts' ? 'destructive' : 'neutral'}>
          {section.entries.length}
        </SectionCount>
      </button>
      <span className="flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/section:opacity-100">
        {actions}
      </span>
    </div>
  );
}

/**
 * Where a picked change goes. Left out, the lists open diffs as tabs in the workspace panes and
 * highlight whichever one is showing there. A view with its own diff pane passes both.
 */
export interface ChangeSelectionTarget {
  /** The `changeKey` of the row to highlight. */
  selectedKey: string | null;
  onSelect: (selection: ChangeSelection) => void;
  /** Opens the file in the editor. The default opens it in the workspace panes. */
  onOpenFile?: (entry: GitChangeEntry) => void;
}

export function ChangeSections({
  project,
  state,
  actions,
  target,
}: {
  project: Project;
  state: WorkspaceGitState;
  actions: GitActions;
  target?: ChangeSelectionTarget;
}): React.JSX.Element {
  const projectId = project.id;
  const collapsedSections = useWorkspaceStore((s) => s.gitPanel.collapsedSections);
  const setGitPanel = useWorkspaceStore((s) => s.setGitPanel);
  const openDiff = useWorkspaceStore((s) => s.openDiff);
  const paneDiff = useWorkspaceStore((s) => {
    const ws = s.workspaces[projectId];
    if (!ws) return null;
    const group = findGroup(ws.root, ws.focusedGroupId);
    const tab = group?.activeTabId ? ws.tabs[group.activeTabId] : undefined;
    return tab?.kind === 'diff' ? changeKey(tab.side, tab.path) : null;
  });
  const activeDiff = target ? target.selectedKey : paneDiff;
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const aiResolving = useAiResolvingPaths(projectId);

  const sections: SectionConfig[] = [
    { id: 'conflicts', title: 'Conflicts', side: 'conflict', entries: state.conflicts },
    { id: 'staged', title: 'Staged changes', side: 'staged', entries: state.staged },
    { id: 'unstaged', title: 'Unstaged changes', side: 'unstaged', entries: state.unstaged },
    { id: 'untracked', title: 'Untracked', side: 'untracked', entries: state.untracked },
  ].filter((section) => section.entries.length > 0) as SectionConfig[];

  const firstKey = sections[0]?.entries[0]
    ? `${sections[0].side}:${sections[0].entries[0].path}`
    : null;

  async function discardAll(
    side: 'unstaged' | 'untracked',
    entries: GitChangeEntry[],
  ): Promise<void> {
    const count = entries.length;
    const ok = await confirmDialog({
      title:
        side === 'untracked'
          ? `Delete ${count} untracked file${count === 1 ? '' : 's'}?`
          : `Discard changes in ${count} file${count === 1 ? '' : 's'}?`,
      description:
        side === 'untracked'
          ? 'They go to the trash, and you can undo right after.'
          : 'The files go back to their last staged or committed version. You can undo right after.',
      confirmLabel: side === 'untracked' ? 'Delete files' : 'Discard changes',
      variant: 'destructive',
    });
    if (ok)
      await actions.discard(
        entries.map((entry) => entry.path),
        side,
      );
  }

  function openFile(entry: GitChangeEntry): void {
    if (target?.onOpenFile) target.onOpenFile(entry);
    else openChangedFile(project, state.projectPrefix, entry.path, entry.binary);
  }

  return (
    <div role="listbox" aria-label="Changed files" className="pb-3">
      {state.untrackedTruncated ? (
        <Notice tone="warning" size="sm" className="mx-2 mb-1 mt-2 text-[11px] leading-snug">
          Showing the first 2,000 untracked files. A missing .gitignore entry may be letting build
          output in.
        </Notice>
      ) : null}
      {sections.map((section) => {
        const collapsed = collapsedSections[section.id] === true;
        const paths = section.entries.map((entry) => entry.path);
        let bulk: React.ReactNode = null;
        if (section.id === 'staged') {
          bulk = (
            <HeaderButton label="Unstage all" onClick={() => void actions.unstage(paths)}>
              <Minus className="h-2.5 w-2.5" />
            </HeaderButton>
          );
        } else if (section.id === 'unstaged' || section.id === 'untracked') {
          const side = section.id;
          bulk = (
            <>
              <HeaderButton
                label={side === 'untracked' ? 'Delete all untracked files' : 'Discard all changes'}
                onClick={() => void discardAll(side, section.entries)}
              >
                {side === 'untracked' ? (
                  <Trash2 className="h-2.5 w-2.5" />
                ) : (
                  <Undo className="h-2.5 w-2.5" />
                )}
              </HeaderButton>
              <HeaderButton label="Stage all" onClick={() => void actions.stage(paths)}>
                <Plus className="h-2.5 w-2.5" />
              </HeaderButton>
            </>
          );
        }
        return (
          <div key={section.id} className="mt-1 space-y-px">
            <SectionHeader
              section={section}
              collapsed={collapsed}
              onToggle={() =>
                setGitPanel({
                  collapsedSections: { ...collapsedSections, [section.id]: !collapsed },
                })
              }
              actions={bulk}
            />
            {collapsed
              ? null
              : section.entries.map((entry) => {
                  const key = changeKey(section.side, entry.path);
                  const conflict = section.side === 'conflict';
                  // Marking it resolved while the AI is still writing would stage a half edit.
                  const resolving = conflict && aiResolving(entry.path);
                  return (
                    <GitFileRow
                      key={key}
                      project={project}
                      projectPrefix={state.projectPrefix}
                      entry={entry}
                      side={section.side}
                      selected={activeDiff === key}
                      focusable={(focusKey ?? firstKey) === key}
                      onFocusRow={() => {
                        setFocusKey(key);
                        // With its own diff pane, the diff follows the keyboard as it moves.
                        target?.onSelect({ side: section.side, entry });
                      }}
                      onOpen={(pin) =>
                        target
                          ? target.onSelect({ side: section.side, entry })
                          : openDiff(
                              projectId,
                              { path: entry.path, side: section.side, origPath: entry.origPath },
                              { pin },
                            )
                      }
                      onOpenFile={() => openFile(entry)}
                      onStage={
                        section.side === 'staged' || resolving
                          ? undefined
                          : () => void actions.stage([entry.path])
                      }
                      onUnstage={
                        section.side === 'staged'
                          ? () => void actions.unstage([entry.path])
                          : undefined
                      }
                      onDiscard={
                        section.side === 'unstaged' || section.side === 'untracked'
                          ? () => {
                              const side = section.side as 'unstaged' | 'untracked';
                              void actions.discard([entry.path], side);
                            }
                          : undefined
                      }
                      onResolve={
                        conflict ? (pick) => void actions.resolve(entry.path, pick) : undefined
                      }
                      onResolveWithAi={
                        conflict ? () => void actions.resolveWithAi(entry.path) : undefined
                      }
                      aiResolving={resolving}
                    />
                  );
                })}
          </div>
        );
      })}
    </div>
  );
}

/** Stage, commit and every changed file, live. */
export function ChangesBody({
  project,
  state,
  actions,
  target,
}: {
  project: Project;
  state: WorkspaceGitState;
  actions: GitActions;
  target?: ChangeSelectionTarget;
}): React.JSX.Element {
  const showLineStats = useWorkspaceStore((s) => s.gitPanel.showLineStats);
  const total =
    state.staged.length + state.unstaged.length + state.untracked.length + state.conflicts.length;
  return (
    <>
      {total > 0 ? (
        <CommitBox
          projectId={project.id}
          state={state}
          actions={actions}
          // With an operation pending the banner above already offers it.
          conflictAction={
            state.operation ? null : <FixConflictsButton project={project} state={state} />
          }
        />
      ) : null}
      {showLineStats ? <ChangesSummary state={state} /> : null}
      <div className="min-h-0 flex-1 overflow-y-auto" data-git-panel>
        {total === 0 ? (
          <EmptyState
            size="sm"
            icon={CircleCheck}
            title="Working tree clean"
            description={
              <span className="block max-w-[15rem] text-xs">
                Files your agents change show up here the moment they are written.
              </span>
            }
            className="min-h-full"
          />
        ) : (
          <ChangeSections project={project} state={state} actions={actions} target={target} />
        )}
      </div>
    </>
  );
}

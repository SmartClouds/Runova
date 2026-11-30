import type { GitChangeEntry, Project } from '@runova/core';
import type { GitDiffSide } from '@shared/apiTypes';
import {
  Check,
  CodeCompare,
  ExternalLink,
  FileText,
  FolderOpen,
  FolderTree,
  Link,
  Minus,
  Plus,
  Route,
  Sparkles,
  StopCircle,
  Trash2,
  Undo,
} from '@/components/icons';
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from '@/components/ui/context-menu';
import { projectFilePath, repoFileAbsolutePath } from '@/lib/git';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { copyPaths, revealInOs, revealInTree } from './explorer/actions';
import { revealLabel } from './explorer/keys';

function Item({
  label,
  icon: Icon,
  onSelect,
  disabled,
  tone,
}: {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
  disabled?: boolean;
  tone?: 'default' | 'danger';
}): React.JSX.Element {
  return (
    <ContextMenuItem onSelect={onSelect} disabled={disabled} tone={tone}>
      <Icon className={tone === 'danger' ? undefined : 'text-muted-foreground'} />
      <span className="truncate">{label}</span>
    </ContextMenuItem>
  );
}

/** The right-click menu of a changed file: open it as a file, find it on disk, copy its path. */
export function GitFileMenu({
  project,
  projectPrefix,
  entry,
  side,
  onOpen,
  onOpenFile,
  onStage,
  onUnstage,
  onDiscard,
  onResolveWithAi,
  aiResolving,
}: {
  project: Project;
  projectPrefix: string;
  entry: GitChangeEntry;
  side: GitDiffSide;
  onOpen: () => void;
  onOpenFile: () => void;
  onStage?: () => void;
  onUnstage?: () => void;
  onDiscard?: () => void;
  onResolveWithAi?: () => void;
  aiResolving?: boolean;
}): React.JSX.Element {
  const deleted = entry.status === 'D';
  const absolute = repoFileAbsolutePath(project.folderPath, projectPrefix, entry.path);
  // The explorer and the reveal call only reach files inside the project folder.
  const inProject = projectFilePath(project.folderPath, projectPrefix, entry.path);

  function revealInPanel(path: string): void {
    useWorkspaceStore.getState().revealPanelSection('explorer');
    revealInTree(project, path);
  }

  return (
    <ContextMenuContent className="min-w-[14rem]">
      <Item label="Open Changes" icon={CodeCompare} onSelect={onOpen} />
      <Item label="Open File" icon={FileText} disabled={deleted} onSelect={onOpenFile} />
      <Item
        label="Open With Default App"
        icon={ExternalLink}
        disabled={deleted}
        onSelect={() => void window.runova.shell.openPath(absolute)}
      />
      <ContextMenuSeparator />
      <Item
        label={revealLabel()}
        icon={FolderOpen}
        disabled={deleted || !inProject}
        onSelect={() => inProject && revealInOs(project, inProject)}
      />
      <Item
        label="Reveal in Explorer View"
        icon={FolderTree}
        disabled={deleted || !inProject}
        onSelect={() => inProject && revealInPanel(inProject)}
      />
      <ContextMenuSeparator />
      <Item label="Copy Path" icon={Link} onSelect={() => copyPaths(project, [absolute], false)} />
      <Item
        label="Copy Relative Path"
        icon={Route}
        onSelect={() =>
          inProject
            ? copyPaths(project, [inProject], true)
            : copyPaths(project, [entry.path], false)
        }
      />
      {onStage || onUnstage || onDiscard || onResolveWithAi ? <ContextMenuSeparator /> : null}
      {onResolveWithAi ? (
        <Item
          label={aiResolving ? 'Stop Resolving with AI' : 'Resolve with AI'}
          icon={aiResolving ? StopCircle : Sparkles}
          onSelect={onResolveWithAi}
        />
      ) : null}
      {onStage ? (
        <Item
          label={side === 'conflict' ? 'Mark as Resolved' : 'Stage'}
          icon={side === 'conflict' ? Check : Plus}
          onSelect={onStage}
        />
      ) : null}
      {onUnstage ? <Item label="Unstage" icon={Minus} onSelect={onUnstage} /> : null}
      {onDiscard ? (
        <Item
          label={side === 'untracked' ? 'Delete File' : 'Discard Changes'}
          icon={side === 'untracked' ? Trash2 : Undo}
          tone="danger"
          onSelect={onDiscard}
        />
      ) : null}
    </ContextMenuContent>
  );
}

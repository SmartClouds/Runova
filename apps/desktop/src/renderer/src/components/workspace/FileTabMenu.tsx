import { isSameOrInside, type Project } from '@runova/core';
import { FolderOpen, FolderTree, Link, Route, X } from '@/components/icons';
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from '@/components/ui/context-menu';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { copyPaths, projectRoot, revealInOs, revealInTree } from './git/explorer/actions';
import { revealLabel } from './git/explorer/keys';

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

/** The right-click menu of an open file's tab: find the file on disk or in the tree, copy its path. */
export function FileTabMenu({
  project,
  path,
  onClose,
}: {
  project: Project;
  /** Absolute path on disk. */
  path: string;
  onClose: () => void;
}): React.JSX.Element {
  // The reveal call and the explorer only reach files inside the project folder.
  const inProject = isSameOrInside(path, projectRoot(project));

  return (
    <ContextMenuContent className="min-w-[14rem]">
      <Item
        label={revealLabel()}
        icon={FolderOpen}
        disabled={!inProject}
        onSelect={() => revealInOs(project, path)}
      />
      <Item
        label="Reveal in Explorer View"
        icon={FolderTree}
        disabled={!inProject}
        onSelect={() => {
          useWorkspaceStore.getState().revealPanelSection('explorer');
          revealInTree(project, path);
        }}
      />
      <ContextMenuSeparator />
      <Item label="Copy Path" icon={Link} onSelect={() => copyPaths(project, [path], false)} />
      <Item
        label="Copy Relative Path"
        icon={Route}
        onSelect={() => copyPaths(project, [path], true)}
      />
      <ContextMenuSeparator />
      <Item label="Close" icon={X} tone="danger" onSelect={onClose} />
    </ContextMenuContent>
  );
}

import { bytes, type FolderDto, type MailboxDto } from '@runova/mail-ui';
import { type DragEvent, type ReactNode, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Archive,
  Ban,
  File,
  Folder,
  Inbox,
  Layers,
  Pencil,
  Plus,
  Send,
  Star,
  Trash2,
} from '@/components/icons';
import { SECTION_HEADING, SideNavRow } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { ProgressBar } from '@/components/ui/progress-bar';
import { cn } from '@/lib/utils';
import type { ActionName } from './act';
import { IconAction, LabelDot } from './bits';
import { FolderDialog, LabelDialog } from './NameDialogs';
import { folderName, labelSlug, ownFolders, slugOf } from './places';

/** What is dragged from the list: the ids of conversations. */
export const DRAGGED = 'application/x-runova-conversations';

const ICONS: Record<string, ReactNode> = {
  inbox: <Inbox />,
  drafts: <File />,
  sent: <Send />,
  archive: <Archive />,
  spam: <Ban />,
  trash: <Trash2 />,
};

/** A full mailbox takes nothing more, so it says so in time. */
const NEARLY_FULL = 0.9;

export interface Drop {
  action: ActionName;
  folderId?: string;
  labelId?: string;
}

/** Every place there is. Conversations can be dropped on a folder or a label. */
export function Sidebar({
  box,
  slug,
  onCompose,
  onDropped,
  onChosen,
}: {
  box: MailboxDto;
  slug: string;
  onCompose: () => void;
  onDropped: (drop: Drop, threadIds: string[]) => void;
  /** Somewhere was gone to, so a drawer can close. */
  onChosen?: () => void;
}) {
  const navigate = useNavigate();
  const [isMaking, setIsMaking] = useState<'folder' | 'label' | null>(null);
  const go = (to: string) => {
    navigate(`/mail/${to}`);
    onChosen?.();
  };
  const builtIn = (kind: string): FolderDto | undefined =>
    box.folders.find((folder) => folder.kind === kind);

  function folderRow(folder: FolderDto, depth = 0) {
    const { kind, unread, total } = folder;
    const many = kind === 'drafts' ? total : kind === 'sent' || kind === 'trash' ? 0 : unread;
    const takes = kind !== 'drafts' && kind !== 'sent';
    return (
      <Target
        key={folder.id}
        depth={depth}
        onDropped={takes ? (ids) => onDropped({ action: 'move', folderId: folder.id }, ids) : null}
      >
        <SideNavRow
          group="mail-places"
          active={slug === slugOf(folder)}
          icon={ICONS[kind] ?? <Folder />}
          label={folderName(folder)}
          count={many || undefined}
          onSelect={() => go(slugOf(folder))}
        />
      </Target>
    );
  }

  const look = (to: string, label: string, icon: ReactNode) => (
    <SideNavRow
      group="mail-places"
      active={slug === to}
      icon={icon}
      label={label}
      onSelect={() => go(to)}
    />
  );

  const inbox = builtIn('inbox');
  const used = box.usedBytes / box.quotaBytes;
  return (
    <nav aria-label="Mailbox" className="flex h-full min-h-0 flex-col gap-3 p-2">
      <Button
        size="lg"
        className="mt-1 w-full shrink-0"
        onClick={() => {
          onCompose();
          onChosen?.();
        }}
      >
        <Pencil /> Write
      </Button>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
        <div className="space-y-0.5">
          {inbox ? folderRow(inbox) : null}
          {look('starred', 'Starred', <Star />)}
          {['sent', 'drafts', 'archive'].map(builtIn).map((folder) => folder && folderRow(folder))}
          {look('all', 'All mail', <Layers />)}
          {['spam', 'trash'].map(builtIn).map((folder) => folder && folderRow(folder))}
        </div>
        <Group label="Folders" add="New folder" onAdd={() => setIsMaking('folder')}>
          {ownFolders(box.folders).map(({ folder, depth }) => folderRow(folder, depth))}
        </Group>
        <Group label="Labels" add="New label" onAdd={() => setIsMaking('label')}>
          {box.labels.map((label) => (
            <Target
              key={label.id}
              onDropped={(ids) => onDropped({ action: 'label', labelId: label.id }, ids)}
            >
              <SideNavRow
                group="mail-places"
                active={slug === labelSlug(label)}
                icon={<LabelDot color={label.color} />}
                label={label.name}
                onSelect={() => go(labelSlug(label))}
              />
            </Target>
          ))}
        </Group>
      </div>
      <div className="shrink-0 space-y-1.5 px-2.5 pb-1.5 text-[11px] text-muted-foreground">
        <ProgressBar
          label="Space used"
          value={used * 100}
          tone={used > NEARLY_FULL ? 'danger' : 'primary'}
        />
        <p className={cn(used > NEARLY_FULL && 'text-destructive')}>
          {bytes(box.usedBytes)} of {bytes(box.quotaBytes)} used
        </p>
      </div>
      {isMaking === 'folder' ? <FolderDialog onClose={() => setIsMaking(null)} /> : null}
      {isMaking === 'label' ? <LabelDialog onClose={() => setIsMaking(null)} /> : null}
    </nav>
  );
}

function Group({
  label,
  add,
  onAdd,
  children,
}: {
  label: string;
  add: string;
  onAdd: () => void;
  children: ReactNode[];
}) {
  return (
    <section aria-label={label} className="space-y-0.5">
      <div className="flex items-center justify-between pl-2.5 pr-1">
        <h2 className={SECTION_HEADING}>{label}</h2>
        <IconAction label={add} size="icon-xs" onClick={onAdd}>
          <Plus />
        </IconAction>
      </div>
      {children}
    </section>
  );
}

/** A row that takes what is dropped on it. */
function Target({
  depth = 0,
  onDropped,
  children,
}: {
  depth?: number;
  onDropped: ((threadIds: string[]) => void) | null;
  children: ReactNode;
}) {
  const [isOver, setIsOver] = useState(false);
  const takes = (event: DragEvent) => onDropped && event.dataTransfer.types.includes(DRAGGED);
  return (
    <div
      style={{ paddingLeft: depth * 12 }}
      className={cn('rounded-lg', isOver && 'bg-primary/15 ring-2 ring-inset ring-primary/60')}
      onDragOver={(event) => {
        if (!takes(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setIsOver(true);
      }}
      onDragLeave={() => setIsOver(false)}
      onDrop={(event) => {
        setIsOver(false);
        if (!takes(event)) return;
        event.preventDefault();
        onDropped?.(JSON.parse(event.dataTransfer.getData(DRAGGED)) as string[]);
      }}
    >
      {children}
    </div>
  );
}

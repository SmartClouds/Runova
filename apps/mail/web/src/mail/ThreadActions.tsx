import type { ThreadDto } from '@runova/mail-ui';
import { useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Ban,
  Folder,
  FolderOpen,
  FolderPlus,
  Inbox,
  Mail,
  MailOpen,
  Star,
  Tag,
  Trash2,
} from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { ActionName } from './act';
import { IconAction, LabelDot } from './bits';
import { canIn, readAction, starAction, useDesk } from './desk';
import { FolderDialog, LabelDialog } from './NameDialogs';
import { folderName, ownFolders } from './places';

export type OpenMenu = 'move' | 'label' | null;

/**
 * Everything that can be done to some conversations: the ones that are selected, or the one that is open.
 * The keys open its menus through `menu`.
 */
export function ThreadActions({
  threads,
  menu,
  onMenu,
  onDone,
}: {
  threads: ThreadDto[];
  menu: OpenMenu;
  onMenu: (menu: OpenMenu) => void;
  onDone?: () => void;
}) {
  const { place, act } = useDesk();
  const can = canIn(place);
  const ids = threads.map((thread) => thread.id);
  const isUnread = readAction(threads) === 'read';
  const isStarred = starAction(threads) === 'unstar';
  async function run(action: ActionName, more?: Parameters<typeof act>[2]) {
    if (await act(action, ids, more)) onDone?.();
  }

  return (
    <div role="toolbar" aria-label="Actions" className="flex min-w-0 items-center">
      {can.back ? (
        <>
          <IconAction
            label={can.back === 'notSpam' ? 'Not spam' : 'Put it back'}
            onClick={() => run(can.back ?? 'restore')}
          >
            <ArchiveRestore />
          </IconAction>
          <IconAction label="Delete for good" hint="#" onClick={() => run('delete')}>
            <Trash2 />
          </IconAction>
        </>
      ) : null}
      {can.archive ? (
        <IconAction label="Archive" hint="e" onClick={() => run('archive')}>
          <Archive />
        </IconAction>
      ) : null}
      {can.trash ? (
        <IconAction
          label={place.slug === 'drafts' ? 'Throw away' : 'Move to the trash'}
          hint="#"
          onClick={() => run('trash')}
        >
          <Trash2 />
        </IconAction>
      ) : null}
      {can.spam ? (
        <IconAction label="Spam" hint="!" onClick={() => run('spam')}>
          <Ban />
        </IconAction>
      ) : null}
      {can.mark ? (
        <IconAction
          label={isUnread ? 'Mark as read' : 'Mark as unread'}
          hint={isUnread ? 'Shift+I' : 'Shift+U'}
          onClick={() => run(isUnread ? 'read' : 'unread')}
        >
          {isUnread ? <MailOpen /> : <Mail />}
        </IconAction>
      ) : null}
      {can.move ? (
        <MoveMenu
          isOpen={menu === 'move'}
          onOpen={(isOpen) => onMenu(isOpen ? 'move' : null)}
          onMove={(folderId) => run('move', { folderId })}
        />
      ) : null}
      {can.mark ? (
        <>
          <LabelMenu
            threads={threads}
            isOpen={menu === 'label'}
            onOpen={(isOpen) => onMenu(isOpen ? 'label' : null)}
          />
          <IconAction
            label={isStarred ? 'Remove the star' : 'Star'}
            hint="s"
            onClick={() => run(isStarred ? 'unstar' : 'star')}
          >
            <Star className={cn(isStarred && 'text-warning')} />
          </IconAction>
        </>
      ) : null}
    </div>
  );
}

function MoveMenu({
  isOpen,
  onOpen,
  onMove,
}: {
  isOpen: boolean;
  onOpen: (isOpen: boolean) => void;
  onMove: (folderId: string) => void;
}) {
  const { box, place } = useDesk();
  const [isMaking, setIsMaking] = useState(false);
  const top = box.folders.filter(({ kind }) => kind === 'inbox' || kind === 'archive');
  return (
    <>
      <DropdownMenu open={isOpen} onOpenChange={onOpen}>
        <DropdownMenuTrigger asChild>
          <IconAction label="Move to" hint="v">
            <FolderOpen />
          </IconAction>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-80 w-56 overflow-y-auto">
          <DropdownMenuLabel>Move to</DropdownMenuLabel>
          {[...top.map((folder) => ({ folder, depth: 0 })), ...ownFolders(box.folders)]
            .filter(({ folder }) => folder.id !== place.folder?.id)
            .map(({ folder, depth }) => (
              <DropdownMenuItem
                key={folder.id}
                style={{ paddingLeft: 10 + depth * 14 }}
                onSelect={() => onMove(folder.id)}
              >
                {folder.kind === 'inbox' ? (
                  <Inbox />
                ) : folder.kind === 'archive' ? (
                  <Archive />
                ) : (
                  <Folder />
                )}
                <span className="truncate">{folderName(folder)}</span>
              </DropdownMenuItem>
            ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setIsMaking(true)}>
            <FolderPlus /> New folder
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {isMaking ? (
        <FolderDialog onClose={() => setIsMaking(false)} onMade={(folder) => onMove(folder.id)} />
      ) : null}
    </>
  );
}

function LabelMenu({
  threads,
  isOpen,
  onOpen,
}: {
  threads: ThreadDto[];
  isOpen: boolean;
  onOpen: (isOpen: boolean) => void;
}) {
  const { box, act } = useDesk();
  const [isMaking, setIsMaking] = useState(false);
  const ids = threads.map((thread) => thread.id);
  return (
    <>
      <DropdownMenu open={isOpen} onOpenChange={onOpen}>
        <DropdownMenuTrigger asChild>
          <IconAction label="Labels" hint="l">
            <Tag />
          </IconAction>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-80 w-56 overflow-y-auto">
          <DropdownMenuLabel>Labels</DropdownMenuLabel>
          {box.labels.map((label) => {
            const many = threads.filter((one) => one.labelIds.includes(label.id)).length;
            const isOn = many === threads.length;
            return (
              <DropdownMenuCheckboxItem
                key={label.id}
                checked={isOn ? true : many > 0 ? 'indeterminate' : false}
                // Several can be set before the menu closes.
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={() => act(isOn ? 'unlabel' : 'label', ids, { labelId: label.id })}
              >
                <LabelDot color={label.color} />
                <span className="truncate">{label.name}</span>
              </DropdownMenuCheckboxItem>
            );
          })}
          {box.labels.length > 0 ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem onSelect={() => setIsMaking(true)}>
            <Tag /> New label
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {isMaking ? (
        <LabelDialog
          onClose={() => setIsMaking(false)}
          onMade={(label) => act('label', ids, { labelId: label.id })}
        />
      ) : null}
    </>
  );
}

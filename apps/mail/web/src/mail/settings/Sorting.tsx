import {
  count,
  type FolderDto,
  type LabelDto,
  Loaded,
  Page,
  Row,
  Rows,
  useChange,
} from '@runova/mail-ui';
import { useState } from 'react';
import { Folder, FolderPlus, Pencil, Plus, Tag, Trash2 } from '@/components/icons';
import { EmptyState } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { confirmDialog } from '@/stores/confirmStore';
import { IconAction, LabelDot } from '../bits';
import { useMailbox } from '../data';
import { FolderDialog, LabelDialog } from '../NameDialogs';
import { ownFolders } from '../places';

type Open =
  | { what: 'folder'; folder?: FolderDto; parent?: FolderDto }
  | { what: 'label'; label?: LabelDto };

/** The folders and labels somebody made. */
export function Sorting() {
  const box = useMailbox();
  const [open, setOpen] = useState<Open | null>(null);
  const removeFolder = useChange(
    (client, folder: FolderDto) => client.delete(`/mail/folders/${folder.id}`),
    { refresh: ['/mail'], done: (_, folder) => `${folder.name} is gone.` },
  );
  const removeLabel = useChange(
    (client, label: LabelDto) => client.delete(`/mail/labels/${label.id}`),
    { refresh: ['/mail'], done: (_, label) => `${label.name} is gone.` },
  );

  const isSure = (title: string, description: string) =>
    confirmDialog({ title, description, confirmLabel: 'Delete', variant: 'destructive' });

  async function askFolder(folder: FolderDto) {
    const words =
      'The mail in it goes to the trash, with the folders inside it. Rules that put mail there stop doing that.';
    if (await isSure(`Delete the folder ${folder.name}?`, words)) removeFolder.mutate(folder);
  }

  async function askLabel(label: LabelDto) {
    const words = 'The mail that has it stays where it is.';
    if (await isSure(`Delete the label ${label.name}?`, words)) removeLabel.mutate(label);
  }

  return (
    <Page
      title="Folders and labels"
      description="Mail is in one folder at a time. It can have several labels, wherever it is."
      actions={
        <>
          <Button variant="soft" onClick={() => setOpen({ what: 'label' })}>
            <Plus /> New label
          </Button>
          <Button onClick={() => setOpen({ what: 'folder' })}>
            <FolderPlus /> New folder
          </Button>
        </>
      }
    >
      <Loaded of={box}>
        {({ folders, labels }) => {
          const own = ownFolders(folders);
          const nameOf = (id: string | null) => folders.find((one) => one.id === id)?.name;
          return (
            <>
              <h2 className="pt-2 text-sm font-semibold">Folders</h2>
              {own.length === 0 ? (
                <EmptyState card size="sm" icon={Folder} title="No folders of your own" />
              ) : (
                <Rows label="Folders">
                  {own.map(({ folder, depth }) => (
                    <Row
                      key={folder.id}
                      icon={<Folder />}
                      title={folder.name}
                      detail={`${depth > 0 ? `In ${nameOf(folder.parentId)}, ` : ''}${count(folder.total, 'message')}`}
                      end={
                        <>
                          {depth === 0 ? (
                            <IconAction
                              label={`New folder in ${folder.name}`}
                              onClick={() => setOpen({ what: 'folder', parent: folder })}
                            >
                              <FolderPlus />
                            </IconAction>
                          ) : null}
                          <IconAction
                            label={`Rename ${folder.name}`}
                            onClick={() => setOpen({ what: 'folder', folder })}
                          >
                            <Pencil />
                          </IconAction>
                          <IconAction
                            label={`Delete ${folder.name}`}
                            onClick={() => void askFolder(folder)}
                          >
                            <Trash2 />
                          </IconAction>
                        </>
                      }
                    />
                  ))}
                </Rows>
              )}
              <h2 className="pt-2 text-sm font-semibold">Labels</h2>
              {labels.length === 0 ? (
                <EmptyState card size="sm" icon={Tag} title="No labels yet" />
              ) : (
                <Rows label="Labels">
                  {labels.map((label) => (
                    <Row
                      key={label.id}
                      icon={<LabelDot color={label.color} className="size-3.5" />}
                      title={label.name}
                      end={
                        <>
                          <IconAction
                            label={`Change ${label.name}`}
                            onClick={() => setOpen({ what: 'label', label })}
                          >
                            <Pencil />
                          </IconAction>
                          <IconAction
                            label={`Delete ${label.name}`}
                            onClick={() => void askLabel(label)}
                          >
                            <Trash2 />
                          </IconAction>
                        </>
                      }
                    />
                  ))}
                </Rows>
              )}
            </>
          );
        }}
      </Loaded>
      {open?.what === 'folder' ? (
        <FolderDialog folder={open.folder} parent={open.parent} onClose={() => setOpen(null)} />
      ) : null}
      {open?.what === 'label' ? (
        <LabelDialog label={open.label} onClose={() => setOpen(null)} />
      ) : null}
    </Page>
  );
}

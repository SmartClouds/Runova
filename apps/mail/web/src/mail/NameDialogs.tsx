import {
  Field,
  type FolderDto,
  fieldErrors,
  type LabelDto,
  type MailClient,
  useChange,
} from '@runova/mail-ui';
import { type ReactNode, type SubmitEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { LABEL_COLORS, LabelDot } from './bits';

/** Asks for a name, and stays open with the reason when the server does not take it. */
function NameDialog<Made>({
  title,
  description,
  name: start = '',
  run,
  onMade,
  onClose,
  children,
}: {
  title: string;
  description: string;
  name?: string;
  run: (client: MailClient, name: string) => Promise<Made>;
  onMade?: (made: Made) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [name, setName] = useState(start);
  const save = useChange(
    async (client) => {
      const made = await run(client, name.trim());
      onMade?.(made);
      onClose();
    },
    { refresh: ['/mail'], quiet: true },
  );
  const wrong = fieldErrors(save.error, ['name']);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    // A dialog is drawn outside the form it may be in, and React still passes the event on.
    event.stopPropagation();
    save.mutate();
  }

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form id="name-dialog" onSubmit={submit} className="space-y-4">
          <Field label="Name" error={wrong.name ?? wrong.rest}>
            {(control) => (
              <Input
                {...control}
                autoFocus
                required
                maxLength={100}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
          {children}
        </form>
        <DialogFooter>
          <Button variant="soft" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="name-dialog" disabled={save.isPending || !name.trim()}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Makes a folder, or renames `folder`. */
export function FolderDialog({
  folder,
  parent,
  onMade,
  onClose,
}: {
  folder?: FolderDto;
  /** The one to put a new folder in. */
  parent?: FolderDto;
  onMade?: (folder: FolderDto) => void;
  onClose: () => void;
}) {
  return (
    <NameDialog<FolderDto>
      title={folder ? 'Rename the folder' : parent ? `New folder in ${parent.name}` : 'New folder'}
      description="Mail is in one folder at a time."
      name={folder?.name}
      run={(client, name) =>
        folder
          ? client.patch(`/mail/folders/${folder.id}`, { name })
          : client.post('/mail/folders', { name, parentId: parent?.id ?? null })
      }
      onMade={onMade}
      onClose={onClose}
    />
  );
}

/** Makes a label, or changes `label`. */
export function LabelDialog({
  label,
  onMade,
  onClose,
}: {
  label?: LabelDto;
  onMade?: (label: LabelDto) => void;
  onClose: () => void;
}) {
  const [color, setColor] = useState(label?.color ?? 'blue');
  return (
    <NameDialog<LabelDto>
      title={label ? 'Change the label' : 'New label'}
      description="A conversation can have several labels, wherever it is."
      name={label?.name}
      run={(client, name) =>
        label
          ? client.patch(`/mail/labels/${label.id}`, { name, color })
          : client.post('/mail/labels', { name, color })
      }
      onMade={onMade}
      onClose={onClose}
    >
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Color</legend>
        <div className="flex flex-wrap gap-1.5">
          {LABEL_COLORS.map((one) => (
            <label
              key={one}
              className={cn(
                'flex size-8 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-foreground/[0.06] has-focus-visible:ring-2 has-focus-visible:ring-ring',
                color === one && 'bg-foreground/10 ring-1 ring-inset ring-foreground/25',
              )}
            >
              <input
                type="radio"
                name="color"
                value={one}
                checked={color === one}
                onChange={() => setColor(one)}
                aria-label={one}
                className="sr-only"
              />
              <LabelDot color={one} className="size-4" />
            </label>
          ))}
        </div>
      </fieldset>
    </NameDialog>
  );
}

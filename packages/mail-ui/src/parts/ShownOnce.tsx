import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

/** A secret that is gone once this is closed, so a slip of the mouse or Escape does not close it. */
export function ShownOnce({
  title,
  description,
  secret,
  name,
  onDone,
}: {
  title: string;
  description: ReactNode;
  secret: string | null;
  /** What it is, for the copy button: "password". */
  name: string;
  onDone: () => void;
}) {
  return (
    <Dialog open={secret !== null} onOpenChange={(open) => !open && onDone()}>
      <DialogContent
        className="max-w-md"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="flex items-start gap-2 rounded-xl bg-foreground/[0.04] p-3 ring-1 ring-inset ring-foreground/[0.08]">
          <code className="min-w-0 flex-1 select-all whitespace-pre-wrap break-words font-mono text-sm leading-relaxed">
            {secret}
          </code>
          <CopyButton text={secret ?? ''} label={`Copy the ${name}`} alwaysVisible />
        </div>
        <DialogFooter>
          <Button onClick={onDone}>I saved it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

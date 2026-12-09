import { checkAcceptNote, MAX_NOTE } from '@shared/deploy/serverChangesValidation';
import type { ServerChangeInfo } from '@shared/deployServerChangesTypes';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { SummaryText } from './SummaryText';
import { CHANGES_TEXT } from './text';

/** How many of the changes the dialog lists before it counts the rest. */
const LISTED = 5;

/**
 * "This was me" (T037): names the changes and takes an optional note for the audit trail. The
 * card does the step-up and the call once this closes with a yes.
 */
export function AcceptChangesDialog({
  changes,
  onClose,
  onAccept,
}: {
  changes: ServerChangeInfo[];
  onClose: () => void;
  onAccept: (note: string | undefined) => void;
}): React.JSX.Element {
  const noteId = useId();
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  function submit(): void {
    const checked = checkAcceptNote(note);
    if (!checked.ok) {
      setProblem(checked.reason);
      return;
    }
    onAccept(checked.value);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{CHANGES_TEXT.acceptTitle(changes.length)}</DialogTitle>
          <DialogDescription>{CHANGES_TEXT.acceptBody}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <ul className="space-y-1 rounded-lg bg-foreground/[0.04] px-3 py-2 text-xs">
            {changes.slice(0, LISTED).map((change) => (
              <li key={change.id} className="break-words">
                <SummaryText text={change.summary} />
              </li>
            ))}
            {changes.length > LISTED && (
              <li className="text-muted-foreground">and {changes.length - LISTED} more</li>
            )}
          </ul>
          <div className="space-y-1.5">
            <Label htmlFor={noteId}>{CHANGES_TEXT.acceptNote}</Label>
            <Textarea
              id={noteId}
              rows={2}
              value={note}
              maxLength={MAX_NOTE}
              placeholder="Added my new laptop's key."
              aria-invalid={problem !== null}
              onChange={(event) => {
                setNote(event.target.value.replace(/[\r\n]+/g, ' '));
                setProblem(null);
              }}
            />
          </div>
          {problem && (
            <p role="alert" className="text-xs text-destructive">
              {problem}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">{CHANGES_TEXT.acceptConfirm}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

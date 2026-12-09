import { checkReviewNote, MAX_NOTE } from '@shared/deploy/processWatchValidation';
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
import { EVIDENCE_TEXT } from './text';

/**
 * Mark reviewed (T038): what it means, and an optional note for the audit trail. The card makes
 * the call once this closes with a yes.
 */
export function ReviewEvidenceDialog({
  count,
  onClose,
  onReview,
}: {
  count: number;
  onClose: () => void;
  onReview: (note: string | undefined) => void;
}): React.JSX.Element {
  const noteId = useId();
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  function submit(): void {
    const checked = checkReviewNote(note);
    if (!checked.ok) {
      setProblem(checked.reason);
      return;
    }
    onReview(checked.value);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{EVIDENCE_TEXT.reviewTitle(count)}</DialogTitle>
          <DialogDescription>{EVIDENCE_TEXT.reviewBody}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={noteId}>{EVIDENCE_TEXT.reviewNote}</Label>
            <Textarea
              id={noteId}
              rows={2}
              value={note}
              maxLength={MAX_NOTE}
              placeholder="Killed it, removed the uploaded file and changed the passwords."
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
            <Button type="submit">{EVIDENCE_TEXT.reviewConfirm}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

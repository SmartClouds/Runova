import { coreErrorMessage } from '@shared/coreErrors';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Spinner } from '@/components/icons';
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
import { checkIgnoreReason, MAX_IGNORE_REASON } from './fixes';

/** What to ignore: a whole item (`subject` empty) or one container of a container item. */
export interface IgnoreTarget {
  itemId: string;
  subject: string;
  /** The item's title or the container's name, as the list shows it. */
  name: string;
}

/**
 * Ignores a checklist item or one container with a reason (T040). The reason is required, goes in
 * the audit log with who asked, and shows next to the faded item until someone stops ignoring it.
 */
export function IgnoreDialog({
  serverId,
  target,
  onClose,
  onDone,
}: {
  serverId: string;
  target: IgnoreTarget;
  onClose: () => void;
  onDone: () => void;
}): React.JSX.Element {
  const reasonId = useId();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(): Promise<void> {
    const checked = checkIgnoreReason(reason);
    if (!checked.ok) {
      setProblem(checked.reason);
      return;
    }
    setBusy(true);
    try {
      await window.runova.deployHardening.ignoreItem({
        serverId,
        itemId: target.itemId,
        subject: target.subject,
        reason: checked.value,
      });
      toast.success(`${target.name} is ignored. It no longer counts in the score.`);
      onDone();
    } catch (error) {
      setProblem(coreErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Ignore {target.name}?</DialogTitle>
          <DialogDescription>
            {target.subject
              ? 'It stays in the list, faded, and stops counting in the score. Other containers in this item are still checked, and so is any new one.'
              : 'It stays in the list, faded, and stops counting in the score.'}{' '}
            The reason goes in the audit log with your name.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={reasonId}>Why is it fine?</Label>
            <Textarea
              id={reasonId}
              rows={2}
              value={reason}
              maxLength={MAX_IGNORE_REASON}
              placeholder="Only reachable over the office VPN."
              aria-invalid={problem !== null}
              onChange={(event) => {
                setReason(event.target.value.replace(/[\r\n]+/g, ' '));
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
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Spinner />} Ignore
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

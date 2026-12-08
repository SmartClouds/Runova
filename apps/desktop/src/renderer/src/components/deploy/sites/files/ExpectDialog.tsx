import { coreErrorMessage } from '@shared/coreErrors';
import { checkExpectReason, MAX_EXPECT_REASON } from '@shared/deploy/siteFilesValidation';
import type { SiteFileChangeInfo, SiteFilesInfo } from '@shared/deploySiteFilesTypes';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Spinner } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { FILES_TEXT } from './text';

/** The folder a path is in, or "/" at the top of a container. */
export function folderOf(path: string): string {
  const cut = path.lastIndexOf('/');
  return cut <= 0 ? (path.startsWith('/') ? '/' : '') : path.slice(0, cut);
}

/**
 * Marks the picked changes as expected (T032), with the reason the audit trail keeps. Asked to,
 * it marks their folders instead, which hides anything new there except a new script.
 */
export function ExpectDialog({
  serverId,
  siteId,
  changes,
  onClose,
  onDone,
}: {
  serverId: string;
  siteId: string;
  changes: readonly SiteFileChangeInfo[];
  onClose: () => void;
  onDone: (files: SiteFilesInfo) => void;
}): React.JSX.Element {
  const reasonId = useId();
  const foldersId = useId();
  const [reason, setReason] = useState('');
  const [folders, setFolders] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(): Promise<void> {
    const checked = checkExpectReason(reason);
    if (!checked.ok) {
      setProblems([checked.reason]);
      return;
    }
    const items = folders
      ? [
          ...new Map(
            changes
              .map((change) => ({
                source: change.source,
                path: folderOf(change.path),
                folder: true,
              }))
              .filter((item) => item.path !== '')
              .map((item) => [`${item.source}:${item.path}`, item]),
          ).values(),
        ]
      : changes.map((change) => ({ source: change.source, path: change.path, folder: false }));
    setBusy(true);
    try {
      const result = await window.runova.deploySiteFiles.expect({
        serverId,
        siteId,
        items,
        reason: checked.value,
      });
      if (result.problems.length > 0 || !result.files) {
        setProblems(result.problems);
        return;
      }
      toast.success(FILES_TEXT.marked(items.length));
      onDone(result.files);
    } catch (error) {
      setProblems([coreErrorMessage(error)]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{FILES_TEXT.expectTitle(changes.length)}</DialogTitle>
          <DialogDescription>{FILES_TEXT.expectBody}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <ul className="max-h-32 space-y-0.5 overflow-auto font-mono text-[11px] text-muted-foreground">
            {changes.map((change) => (
              <li
                key={`${change.source}:${change.container ?? ''}:${change.path}`}
                className="truncate"
              >
                {change.path}
              </li>
            ))}
          </ul>
          <div className="space-y-1.5">
            <Label htmlFor={reasonId}>{FILES_TEXT.expectReason}</Label>
            <Textarea
              id={reasonId}
              rows={2}
              value={reason}
              maxLength={MAX_EXPECT_REASON}
              placeholder="Customer photos uploaded through the shop."
              aria-invalid={problems.length > 0}
              onChange={(event) => {
                setReason(event.target.value.replace(/[\r\n]+/g, ' '));
                setProblems([]);
              }}
            />
          </div>
          <div className="flex items-start gap-2">
            <Checkbox
              id={foldersId}
              checked={folders}
              onCheckedChange={(checked) => setFolders(checked === true)}
            />
            <Label htmlFor={foldersId} className="text-xs font-normal leading-snug">
              {FILES_TEXT.expectFolders(changes.length)}
            </Label>
          </div>
          {problems.length > 0 && (
            <p role="alert" className="text-xs text-destructive">
              {problems.join(' ')}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Spinner />} {FILES_TEXT.expectConfirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

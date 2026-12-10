import { coreErrorMessage } from '@shared/coreErrors';
import type {
  ContainerPortFixPreview,
  ContainerPortFixResult,
} from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { useEffect, useId, useState } from 'react';
import { ArrowRight, Globe, Spinner, TriangleAlert } from '@/components/icons';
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
import { Skeleton } from '@/components/ui/skeleton';
import { CODE_WELL } from '../SecurityCard';

/** The Runova app service to bind to 127.0.0.1. */
export interface PortFixTarget {
  /** The checklist item the row is in, where the fix's progress shows. */
  itemId: string;
  stackId: string;
  service: string;
  /** The container the row named, so the outcome shows under it. */
  container: string;
}

/**
 * The checklist's port fix (T040): the exact change before anything happens. The core reads the
 * app's live revision with Compose and answers with each binding before and after, the override
 * file it will write, the websites that keep working, and what stops. When no website serves the
 * port, people probably open the app on it directly, so applying needs a tick that says they may
 * lose that. Ports the core itself needs are refused in the preview, with no apply to press.
 */
export function PortFixDialog({
  serverId,
  target,
  onClose,
  onApplied,
}: {
  serverId: string;
  target: PortFixTarget;
  onClose: () => void;
  onApplied: (result: ContainerPortFixResult, preview: ContainerPortFixPreview) => void;
}): React.JSX.Element {
  const acceptId = useId();
  const [preview, setPreview] = useState<ContainerPortFixPreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    window.runova.deployHardening
      .previewPortFix({
        serverId,
        stackId: target.stackId,
        service: target.service,
        acceptDirectUse: false,
      })
      .then((answer) => current && setPreview(answer))
      .catch((error: unknown) => current && setProblem(coreErrorMessage(error)));
    return () => {
      current = false;
    };
  }, [serverId, target.stackId, target.service]);

  async function apply(found: ContainerPortFixPreview): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      const result = await window.runova.deployHardening.applyPortFix({
        serverId,
        stackId: target.stackId,
        service: target.service,
        acceptDirectUse: accepted,
      });
      onApplied(result, found);
    } catch (error) {
      setProblem(coreErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const blocked = preview === null || (preview.directUse && !accepted) || busy;
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Bind {target.service} to 127.0.0.1?</DialogTitle>
          <DialogDescription>
            {preview
              ? `${preview.stack} is deployed again as revision ${preview.revision + 1}, a copy of revision ${preview.revision} with ${target.service}'s published ports on 127.0.0.1 only. Docker then stops opening them past the firewall.`
              : `Runova reads the app's compose files on the server to show the exact change first.`}
          </DialogDescription>
        </DialogHeader>
        {preview === null && problem === null && (
          <div aria-busy="true" className="space-y-2">
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-24 w-full rounded-xl" />
          </div>
        )}
        {preview && (
          <div className="space-y-3">
            <ul aria-label="Port changes" className="space-y-1.5">
              {preview.changes.map((change) => (
                <li
                  key={`${change.before}-${change.target}-${change.protocol}`}
                  className="flex flex-wrap items-center gap-2 rounded-lg bg-foreground/[0.03] px-3 py-2 font-mono text-xs ring-1 ring-inset ring-foreground/[0.07]"
                >
                  <span className="text-destructive line-through decoration-destructive/40">
                    {change.before}
                  </span>
                  <ArrowRight aria-label="becomes" className="h-3 w-3 text-muted-foreground" />
                  <span className="text-success">{change.after}</span>
                  <span className="ml-auto font-sans text-[11px] text-muted-foreground">
                    port {change.target}/{change.protocol} in the container
                  </span>
                </li>
              ))}
            </ul>
            {preview.sites.length > 0 && (
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <Globe className="mt-0.5 h-3 w-3 shrink-0 text-success" />
                Keeps working through 127.0.0.1: {preview.sites.join(', ')}.
              </p>
            )}
            {preview.warnings.length > 0 && (
              <ul
                aria-label="What changes for people"
                className="space-y-1.5 rounded-xl bg-warning/[0.06] p-3 ring-1 ring-inset ring-warning/30"
              >
                {preview.warnings.map((warning) => (
                  <li key={warning} className="flex items-start gap-2 text-xs text-foreground">
                    <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0 text-warning" />
                    {warning}
                  </li>
                ))}
              </ul>
            )}
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-muted-foreground">
                runova.override.yaml, written next to the app's compose files
              </p>
              <pre aria-label="Override file" className={`${CODE_WELL} max-h-48`}>
                {preview.overrideText}
              </pre>
            </div>
            {preview.directUse && (
              <div className="flex items-start gap-2.5">
                <Checkbox
                  id={acceptId}
                  checked={accepted}
                  onCheckedChange={(value) => setAccepted(value === true)}
                  className="mt-0.5"
                />
                <label htmlFor={acceptId} className="cursor-pointer text-xs text-foreground">
                  I understand people who open {target.service} on its port directly may lose it.
                </label>
              </div>
            )}
          </div>
        )}
        {problem && (
          <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
            <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" /> {problem}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {preview ? 'Cancel' : 'Close'}
          </Button>
          {preview && (
            <Button disabled={blocked} onClick={() => void apply(preview)}>
              {busy && <Spinner />} Bind and deploy
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

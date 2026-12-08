import { coreErrorMessage } from '@shared/coreErrors';
import type { TrapsInfo } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { checkTrapPath, TRAP_PATH_MAX } from '@shared/deploy/trafficValidation';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { Check, Spinner } from '@/components/icons';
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
import { Label } from '@/components/ui/label';
import { Radio } from '@/components/ui/radio';
import { cn } from '@/lib/utils';
import { useTrapCheck } from '../../traffic/hooks';
import { TRAPS_TEXT } from './text';

const CHOICES = [
  { prefix: false, label: TRAPS_TEXT.exactLabel, hint: TRAPS_TEXT.exactHint },
  { prefix: true, label: TRAPS_TEXT.prefixLabel, hint: TRAPS_TEXT.prefixHint },
] as const;

/** The path once it has stayed the same for a moment, so typing asks the core once, not per key. */
function useSettled<T>(value: T, delay = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/**
 * Adds a trap path (T035). The path is checked as it is typed, first with the core's own shape
 * rules here, then by the core against the site's real visitors of the last 7 days, so a path
 * real people use is refused before Add, with how many.
 */
export function AddTrapDialog({
  serverId,
  siteId,
  onClose,
  onDone,
}: {
  serverId: string;
  siteId: string;
  onClose: () => void;
  onDone: (traps: TrapsInfo) => void;
}): React.JSX.Element {
  const pathId = useId();
  const hintId = useId();
  const [path, setPath] = useState('');
  const [prefix, setPrefix] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const shape = checkTrapPath(path);
  const settled = useSettled(shape.ok ? path : null);
  const check = useTrapCheck(serverId, siteId, settled, prefix);
  const current = shape.ok && settled === path && check.data ? check.data : undefined;
  const checking = shape.ok && (settled !== path || check.isFetching);
  const refusal = !shape.ok
    ? path.length > 0
      ? shape.reason
      : null
    : (current?.problem ?? (check.isError ? coreErrorMessage(check.error) : null));
  const ready = shape.ok && !checking && current !== undefined && !current.problem;

  async function submit(): Promise<void> {
    if (!ready) return;
    setBusy(true);
    try {
      const result = await window.runova.deployTraffic.addTrap({ serverId, siteId, path, prefix });
      if (result.problems.length > 0 || !result.traps) {
        setProblems(result.problems);
        return;
      }
      toast.success(TRAPS_TEXT.set(shape.ok ? shape.value : path));
      onDone(result.traps);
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
          <DialogTitle>{TRAPS_TEXT.dialogTitle}</DialogTitle>
          <DialogDescription>{TRAPS_TEXT.dialogBody}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={pathId}>{TRAPS_TEXT.path}</Label>
            <Input
              id={pathId}
              value={path}
              autoFocus
              spellCheck={false}
              autoComplete="off"
              maxLength={TRAP_PATH_MAX + 50}
              placeholder={TRAPS_TEXT.pathPlaceholder}
              className="font-mono"
              aria-invalid={refusal !== null || problems.length > 0}
              aria-describedby={hintId}
              onChange={(event) => {
                setPath(event.target.value);
                setProblems([]);
              }}
            />
            <div id={hintId} aria-live="polite" className="min-h-[1.25rem] text-xs">
              {refusal ? (
                <p className="text-destructive">{refusal}</p>
              ) : checking ? (
                <p className="flex items-center gap-1.5 text-muted-foreground">
                  <Spinner className="h-3 w-3" /> {TRAPS_TEXT.checking}
                </p>
              ) : current ? (
                <p className="flex items-center gap-1.5 text-success">
                  <Check className="h-3.5 w-3.5" /> {TRAPS_TEXT.clear}
                </p>
              ) : null}
            </div>
            {shape.ok && shape.value !== path.trim() && (
              <p className="text-xs text-muted-foreground">
                {TRAPS_TEXT.storedAs}{' '}
                <span className="font-mono text-foreground">{shape.value}</span>
              </p>
            )}
          </div>
          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-sm font-medium">{TRAPS_TEXT.match}</legend>
            {CHOICES.map((option) => {
              const id = `${pathId}-${option.prefix ? 'prefix' : 'exact'}`;
              return (
                <label
                  key={id}
                  htmlFor={id}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 transition-colors',
                    prefix === option.prefix
                      ? 'bg-primary/[0.08] ring-1 ring-primary/40'
                      : 'bg-foreground/[0.04] hover:bg-foreground/[0.06]',
                  )}
                >
                  <Radio
                    id={id}
                    name={`${pathId}-match`}
                    checked={prefix === option.prefix}
                    onChange={() => setPrefix(option.prefix)}
                    aria-labelledby={`${id}-label`}
                    aria-describedby={`${id}-hint`}
                    className="mt-0.5"
                  />
                  <span className="space-y-0.5">
                    <span id={`${id}-label`} className="block text-sm font-medium">
                      {option.label}
                    </span>
                    <span id={`${id}-hint`} className="block text-xs text-muted-foreground">
                      {option.hint}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          {problems.length > 0 && (
            <p role="alert" className="text-xs text-destructive">
              {problems.join(' ')}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !ready}>
              {busy && <Spinner />} {TRAPS_TEXT.add}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

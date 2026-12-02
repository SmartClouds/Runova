import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { BulkRun, GridAction } from './useBulkRun';
import type { Selection } from './useSelection';

const DANGER =
  'text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive';

/**
 * What can be done to the selected rows, with the question, the progress and the failures of the
 * run. It stays in the page with nothing selected, so a screen reader hears how a run went.
 */
export function BulkBar<T>({
  selection,
  actions,
  bulk,
}: {
  selection: Selection<T>;
  actions: GridAction<T>[];
  bulk: BulkRun<T>;
}) {
  const { selected } = selection;
  const asked = bulk.question?.action.confirm?.(bulk.question.rows);

  return (
    <>
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-box border bg-muted/50 py-2 ps-4 pe-2 text-sm">
          <p className="me-2 font-medium tabular-nums">{`${selected.length} selected`}</p>
          {actions.map((action) => {
            const eligible = selected.filter(action.applies).length;
            if (eligible === 0) return null;
            return (
              <Button
                key={action.id}
                type="button"
                variant="outline"
                size="sm"
                className={cn('aria-disabled:opacity-50', action.danger && DANGER)}
                aria-disabled={bulk.running}
                onClick={(event) => bulk.start(action, selected, event.currentTarget, true)}
              >
                {action.icon}
                {eligible < selected.length ? `${action.label} (${eligible})` : action.label}
              </Button>
            );
          })}
          <Button type="button" variant="ghost" size="sm" onClick={selection.clear}>
            Clear selection
          </Button>
        </div>
      )}
      <p role="status" className={cn('text-muted-foreground text-sm', !bulk.status && 'sr-only')}>
        {bulk.status}
      </p>
      {bulk.result && (
        <div role="alert" className="grid gap-2 rounded-box border border-destructive p-4 text-sm">
          <ul className="grid gap-1">
            {bulk.result.failed.map((failure) => (
              <li key={failure.id}>
                <span className="font-semibold">{failure.name}:</span> {failure.message}
              </li>
            ))}
          </ul>
          {bulk.result.notTried.length > 0 && (
            <p>{`${bulk.result.notTried.length} more were not tried.`}</p>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-self-start"
            onClick={bulk.dismiss}
          >
            Dismiss
          </Button>
        </div>
      )}
      <AlertDialog open={bulk.question !== null} onOpenChange={(open) => !open && bulk.cancel()}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            // There is no trigger of its own: a bulk button and a row's menu both open it.
            event.preventDefault();
            bulk.returnTo.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{asked?.title}</AlertDialogTitle>
            <AlertDialogDescription>{asked?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              onClick={bulk.confirm}
            >
              {bulk.question?.action.label}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

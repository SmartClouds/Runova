import type { Project } from '@runova/core';
import type { WorkspaceGitState } from '@shared/apiTypes';
import { Notice } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { FixConflictsButton } from './FixConflictsDialog';
import type { GitActions } from './useWorkspaceGit';

/** A merge, rebase or cherry-pick left half done, with the way out of it. Nothing otherwise. */
export function OperationNotice({
  project,
  state,
  actions,
  className,
}: {
  project: Project;
  state: WorkspaceGitState;
  actions: GitActions;
  className?: string;
}): React.JSX.Element | null {
  if (!state.operation) return null;
  return (
    <Notice
      role="group"
      aria-label={`${state.operation} in progress`}
      tone="warning"
      size="sm"
      className={cn('mx-2 mt-2 items-center', className)}
      action={
        <>
          <FixConflictsButton project={project} state={state} />
          <Button
            type="button"
            variant="soft"
            size="xs"
            onClick={async () => {
              const ok = await confirmDialog({
                title: `Abort the ${state.operation}?`,
                description: 'The repository goes back to how it was before it started.',
                confirmLabel: 'Abort',
                variant: 'destructive',
              });
              if (ok) void actions.abort();
            }}
          >
            Abort
          </Button>
        </>
      }
    >
      <span className="block truncate font-medium capitalize">{state.operation} in progress</span>
    </Notice>
  );
}

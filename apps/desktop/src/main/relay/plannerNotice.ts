import { IPC } from '../../shared/ipcChannels';
import type { RelayDecomposeResult } from '../../shared/relayTypes';
import { broadcastToWindows } from '../ipc/send';
import { focusMainWindow, getMainWindow } from '../mainWindow';
import { forwardNotification } from '../notifications/forward';
import { showOsNotification } from '../notifications/osNotification';
import { findProjectScope } from '../worktrees/resolve';

export type PlannerKind = 'split' | 'revise' | 'catch-up';

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

const READY_TITLE: Record<PlannerKind, string> = {
  split: 'Tasks are ready to review',
  revise: 'Board review is ready',
  'catch-up': 'The rest of the project is planned',
};

/**
 * Planning runs in the background, so the user may be in another app by the time it ends. When the
 * window is not focused, an OS notification says so, and clicking it brings the app forward and
 * asks the renderer to reopen the plan. A focused window gets an in-app toast from the renderer
 * instead, which knows whether the dialog is already on screen.
 */
export async function announcePlannerResult(
  kind: PlannerKind,
  input: { requestId: string; projectId: string },
  result: RelayDecomposeResult,
): Promise<void> {
  if (!result.ok && result.cancelled) return;
  if (getMainWindow()?.isFocused()) return;
  const project = await findProjectScope(input.projectId).catch(() => null);
  const where = project?.name ?? 'Relay';
  const asking = result.ok && 'questions' in result;
  const title = !result.ok
    ? 'Planning stopped'
    : asking
      ? `${result.cliName ?? 'The planner'} has questions before it plans`
      : READY_TITLE[kind];
  const body = !result.ok
    ? `${where}: ${result.error}`
    : 'questions' in result
      ? `${where}: ${plural(result.questions.length, 'question')} to answer.`
      : `${where}: ${
          kind === 'split'
            ? plural(result.proposal.add.length, 'task')
            : plural(result.entries.length, 'change')
        } to look over.`;
  forwardNotification({
    category: 'relay',
    status: !result.ok ? 'planner-failed' : asking ? 'planner-questions' : 'planner-ready',
    project: where,
    itemId: input.projectId,
  });
  showOsNotification({
    title,
    body,
    route: '',
    onClick: () => {
      focusMainWindow();
      broadcastToWindows(IPC.relay.onPlannerOpen, input.requestId);
    },
  });
}

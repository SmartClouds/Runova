import type { BoardChange, BoardLiveEvent, BoardLiveState } from '../../shared/boards/bridge';
import { IPC } from '../../shared/ipcChannels';
import type { AlertHub } from '../dependencyAlerts/service';
import { broadcastToWindows } from '../ipc/send';

/**
 * Live boards (E143). They listen on the notifications connection the app already holds while it
 * is signed in, and tell every window what they hear.
 */

function changeFrom(value: unknown): BoardChange | null {
  if (!value || typeof value !== 'object') return null;
  const { teamId, boardId, revision, home } = value as Record<string, unknown>;
  if (![teamId, boardId, revision].every(Number.isSafeInteger)) return null;
  return {
    teamId: teamId as number,
    boardId: boardId as number,
    revision: revision as number,
    home: home === true,
  };
}

export function createBoardLive(tell: (event: BoardLiveEvent) => void) {
  let current: AlertHub | null = null;
  let state: BoardLiveState = 'away';
  /** Whether it was there or given up on before, so something may have been missed meanwhile. */
  let before = false;

  return {
    state: () => state,

    attach(hub: AlertHub): void {
      current = hub;
      before = false;
      hub.onState?.((next) => {
        if (current !== hub || next === state) return;
        state = next;
        tell({ type: 'state', state, again: before });
        if (next !== 'connecting') before = true;
      });
      hub.onBoardChanged?.((value) => {
        const change = current === hub ? changeFrom(value) : null;
        if (change) tell({ type: 'changed', change });
      });
    },

    detach(): void {
      current = null;
      before = false;
      if (state === 'away') return;
      state = 'away';
      tell({ type: 'state', state, again: false });
    },
  };
}

export const boardLive = createBoardLive((event) => broadcastToWindows(IPC.boards.onLive, event));

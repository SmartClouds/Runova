import type { BoardMethod } from './model';

/** What the boards page and main tell each other in the desktop app (E143). */

export interface BoardRequest {
  path: string;
  method?: BoardMethod;
  body?: unknown;
  ifMatch?: string;
}

export interface BoardUpload {
  path: string;
  method: 'POST' | 'PUT';
  name: string;
  type: string;
  bytes: ArrayBuffer;
}

export interface BoardDownload {
  path: string;
  /** What the file is called, to begin with, where the person saves it. */
  name: string;
}

/** Live: connected. Connecting: the first try, or coming back after a drop. Away: given up for now. */
export type BoardLiveState = 'connecting' | 'live' | 'away';

/** The server's word that a board changed, and not what changed. */
export interface BoardChange {
  teamId: number;
  boardId: number;
  revision: number;
  home: boolean;
}

export type BoardLiveEvent =
  | { type: 'state'; state: BoardLiveState; again: boolean }
  | { type: 'changed'; change: BoardChange };

/** Serves the pictures of boards, which need the account's token, from the app itself. */
export const BOARD_FILE_SCHEME = 'board-file';
export const boardFileUrl = (path: string): string => `${BOARD_FILE_SCHEME}://api${path}`;

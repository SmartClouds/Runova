import { BrowserWindow, dialog, ipcMain, protocol } from 'electron';
import { BOARD_FILE_SCHEME, type BoardLiveState } from '../../shared/boards/bridge';
import type { BoardResult } from '../../shared/boards/model';
import { IPC } from '../../shared/ipcChannels';
import { getAccountRuntime } from '../account/live';
import { boardLive } from '../boards/live';
import { createBoards } from '../boards/service';

/** Boards (E143): the page asks here, and main asks the website with the account it holds. */

const boardsFor = (window: BrowserWindow | null) =>
  createBoards({
    send: (path, init) => getAccountRuntime().fetchRoute(path, init),
    askWhere: async (name) => {
      const picked = window
        ? await dialog.showSaveDialog(window, { defaultPath: name })
        : await dialog.showSaveDialog({ defaultPath: name });
      return picked.canceled || !picked.filePath ? null : picked.filePath;
    },
  });

export function registerBoardHandlers(): void {
  ipcMain.handle(
    IPC.boards.request,
    (_event, input: unknown): Promise<BoardResult<unknown>> => boardsFor(null).request(input),
  );
  ipcMain.handle(
    IPC.boards.upload,
    (_event, input: unknown): Promise<BoardResult<unknown>> => boardsFor(null).upload(input),
  );
  ipcMain.handle(
    IPC.boards.download,
    (event, input: unknown): Promise<BoardResult<{ path: string } | null>> =>
      boardsFor(BrowserWindow.fromWebContents(event.sender)).download(input),
  );
  ipcMain.handle(IPC.boards.liveState, (): BoardLiveState => boardLive.state());
}

/** Serves `board-file://api/<picture>`. Registered once, after the app is ready. */
export function registerBoardFileProtocol(): void {
  protocol.handle(BOARD_FILE_SCHEME, (request) => boardsFor(null).picture(request.url));
}

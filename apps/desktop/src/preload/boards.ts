import { ipcRenderer } from 'electron';
import type {
  BoardDownload,
  BoardLiveEvent,
  BoardLiveState,
  BoardRequest,
  BoardUpload,
} from '../shared/boards/bridge';
import type { BoardResult } from '../shared/boards/model';
import { IPC } from '../shared/ipcChannels';

/** Boards (E143). Every call answers, with a problem in the answer when it did not work. */
export function createBoards() {
  return {
    request: <T>(request: BoardRequest): Promise<BoardResult<T>> =>
      ipcRenderer.invoke(IPC.boards.request, request),
    upload: <T>(file: BoardUpload): Promise<BoardResult<T>> =>
      ipcRenderer.invoke(IPC.boards.upload, file),
    /** Asks where to keep it. The value is null when the person changed their mind. */
    download: (file: BoardDownload): Promise<BoardResult<{ path: string } | null>> =>
      ipcRenderer.invoke(IPC.boards.download, file),
    liveState: (): Promise<BoardLiveState> => ipcRenderer.invoke(IPC.boards.liveState),
    onLive: (callback: (event: BoardLiveEvent) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: BoardLiveEvent): void =>
        callback(payload);
      ipcRenderer.on(IPC.boards.onLive, listener);
      return () => ipcRenderer.removeListener(IPC.boards.onLive, listener);
    },
  };
}

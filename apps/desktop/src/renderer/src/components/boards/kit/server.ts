import type { BoardChange, BoardLiveState } from '@shared/boards/bridge';
import type {
  BoardProblem,
  BoardResult,
  BoardTransport,
  CardAttachment,
} from '@shared/boards/model';
import { useCallback, useEffect, useState } from 'react';

/** Main asks the website with the account it holds; the page has no token of its own. */
export const transport: BoardTransport = {
  request: <T>(path: string, init?: Parameters<BoardTransport['request']>[1]) =>
    window.runova.boards.request<T>({ path, ...init }),
};

export async function upload<T>(
  path: string,
  method: 'POST' | 'PUT',
  file: File,
): Promise<BoardResult<T>> {
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return { ok: false, problem: localProblem('That file could not be read.') };
  }
  return window.runova.boards.upload<T>({ path, method, name: file.name, type: file.type, bytes });
}

export const uploadFile = (cardId: number, file: File): Promise<BoardResult<CardAttachment>> =>
  upload(`/cards/${cardId}/files`, 'POST', file);

/** Said by the page itself, in the same shape as what the server says. */
export const localProblem = (detail: string): BoardProblem => ({
  status: 0,
  type: 'local',
  title: '',
  detail,
  errors: {},
});

export type LiveState = BoardLiveState;

/** Listens on the connection main holds for the whole app. Returns how to stop. */
export function connectHub(handlers: {
  on: { BoardChanged?: (change: BoardChange) => void };
  connected: (again: boolean) => void;
  state: (state: LiveState) => void;
}): () => void {
  let stopped = false;
  let heard = false;
  const take = (state: LiveState, again: boolean) => {
    heard = true;
    handlers.state(state);
    if (state === 'live') handlers.connected(again);
  };
  const stop = window.runova.boards.onLive((event) => {
    if (event.type === 'changed') handlers.on.BoardChanged?.(event.change);
    else take(event.state, event.again);
  });
  // It may have been there long before this page was.
  void window.runova.boards.liveState().then((state) => {
    if (!stopped && !heard && state) take(state, false);
  });
  return () => {
    stopped = true;
    stop();
  };
}

/** Loads a value from the API, with a reload, and the problem when it failed. */
export function useLoad<T>(path: string | null) {
  const [value, setValue] = useState<T | null>(null);
  const [problem, setProblem] = useState<BoardProblem | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    const answer = await transport.request<T>(path);
    setLoading(false);
    if (answer.ok) {
      setValue(answer.value);
      setProblem(null);
    } else setProblem(answer.problem);
  }, [path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { value, problem, loading, reload, setValue };
}

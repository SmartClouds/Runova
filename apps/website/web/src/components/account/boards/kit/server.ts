import type {
  BoardProblem,
  BoardResult,
  BoardTransport,
  CardAttachment,
} from '@boards-shared/model';
import { apiRequest } from '@/lib/account/api';

/** Signed out behind the page's back: back here after signing in. */
function signIn(): void {
  const here = `${window.location.pathname}${window.location.search}`;
  window.location.assign(`/account/sign-in?next=${encodeURIComponent(here)}`);
}

export const transport: BoardTransport = {
  async request<T>(path: string, init?: Parameters<BoardTransport['request']>[1]) {
    const response = await apiRequest<T>(path, init);
    if (!response.ok && response.problem.status === 401) signIn();
    return response as BoardResult<T>;
  },
};

export function upload<T>(
  path: string,
  method: 'POST' | 'PUT',
  file: File,
): Promise<BoardResult<T>> {
  const body = new FormData();
  body.append('file', file);
  return transport.request<T>(path, { method, body });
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

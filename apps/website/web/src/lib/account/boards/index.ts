import type {
  BoardProblem,
  BoardResult,
  BoardTransport,
  CardAttachment,
} from '../../../../../../desktop/src/shared/boards/model';
import { apiRequest } from '../api';

/**
 * Boards on the website (E141). Everything that is not drawing is the desktop app's shared folder,
 * which both clients read; the web image copies it next to the site (Dockerfile).
 */
export * from '../../../../../../desktop/src/shared/boards/activity';
export * from '../../../../../../desktop/src/shared/boards/boardStore';
export * from '../../../../../../desktop/src/shared/boards/calendar';
export * from '../../../../../../desktop/src/shared/boards/cardStore';
export * from '../../../../../../desktop/src/shared/boards/due';
export * from '../../../../../../desktop/src/shared/boards/fields';
export * from '../../../../../../desktop/src/shared/boards/filter';
export * from '../../../../../../desktop/src/shared/boards/mentions';
export * from '../../../../../../desktop/src/shared/boards/model';
export * from '../../../../../../desktop/src/shared/boards/order';
export * from '../../../../../../desktop/src/shared/boards/palette';
export * from '../../../../../../desktop/src/shared/boards/query';
export * from '../../../../../../desktop/src/shared/boards/rules';
export * from '../../../../../../desktop/src/shared/boards/stats';
export * from '../../../../../../desktop/src/shared/boards/table';
export * from '../../../../../../desktop/src/shared/boards/timeline';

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

export const cardHref = (boardId: number, cardId?: number): string =>
  `/account/boards/${boardId}${cardId === undefined ? '' : `?card=${cardId}`}`;

export const previewUrl = (attachmentId: number): string =>
  `/api/v1/card-attachments/${attachmentId}/previews`;
export const downloadUrl = (attachmentId: number): string =>
  `/api/v1/card-attachments/${attachmentId}/downloads`;
/** The file's id is there for the browser's cache only: another picture is another address. */
export const backgroundUrl = (boardId: number, fileId: number): string =>
  `/api/v1/boards/${boardId}/backgrounds/current?v=${fileId}`;

export const uploadFile = (cardId: number, file: File): Promise<BoardResult<CardAttachment>> =>
  upload(`/cards/${cardId}/files`, 'POST', file);

export function upload<T>(
  path: string,
  method: 'POST' | 'PUT',
  file: File,
): Promise<BoardResult<T>> {
  const body = new FormData();
  body.append('file', file);
  return transport.request<T>(path, { method, body });
}

/** Said by the page itself, in the same shape as what the server says. */
export const localProblem = (detail: string): BoardProblem => ({
  status: 0,
  type: 'local',
  title: '',
  detail,
  errors: {},
});

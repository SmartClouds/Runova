import { rename, rm, writeFile } from 'node:fs/promises';
import { BOARD_FILE_SCHEME } from '../../shared/boards/bridge';
import {
  BOARD_LIMITS,
  type BoardMethod,
  type BoardProblem,
  type BoardResult,
} from '../../shared/boards/model';
import { AccountApiError } from '../account/client';

/**
 * The boards page's way to the website's API (E143). The page has no token and may not reach the
 * network, so main asks for it, and only the routes boards are made of: everything else the
 * account can do stays out of a page's reach.
 */

const METHODS: readonly string[] = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
] satisfies BoardMethod[];

/** The routes whose name belongs to boards alone. */
const BOARD_ROUTE =
  /^\/(boards|board-(lists|labels|fields|rules|templates|imports)|cards|card-(attachments|comments)|checklists|checklist-items)(\/|$)/;
const MINE = /^\/accounts\/me\/(assignments|board-order|board-preferences)$/;
/** A team's name and people are read here, and changed on the account's own pages. */
const READ_ONLY = /^\/teams(\/\d+\/members)?$/;

const UPLOADS = {
  POST: /^\/(cards\/\d+\/files|board-imports)$/,
  PUT: /^\/boards\/\d+\/backgrounds\/current$/,
};
const DOWNLOADS = /^\/(card-attachments\/\d+\/downloads|boards\/\d+\/exports\/(json|csv))$/;
const PICTURES = /^\/(card-attachments\/\d+\/previews|boards\/\d+\/backgrounds\/current)$/;
const PICTURE_TYPE = /^image\/(webp|png|jpeg|gif|avif)$/;

const BASE = 'https://api.invalid';

/** The path as given when it is one of the board routes, with nothing in it that could lead away. */
export function boardPath(path: unknown, method = 'GET'): string {
  if (typeof path !== 'string' || !path.startsWith('/') || path.length > 2000)
    throw new Error('That is not a board address.');
  const [route = ''] = path.split('?');
  const url = new URL(path, BASE);
  if (
    url.origin !== BASE ||
    url.pathname !== route ||
    url.hash !== '' ||
    `${url.pathname}${url.search}` !== path ||
    !/^(\/[A-Za-z0-9_-]+)+$/.test(route)
  )
    throw new Error('That is not a board address.');
  if (BOARD_ROUTE.test(route) || MINE.test(route) || (method === 'GET' && READ_ONLY.test(route)))
    return path;
  throw new Error('That is not a board address.');
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** A name any computer takes, without the folders somebody may have put in it. */
export function fileNameFrom(name: unknown): string {
  const last = typeof name === 'string' ? (name.split(/[\\/]/).pop() ?? '') : '';
  const clean = last
    // biome-ignore lint/suspicious/noControlCharactersInRegex: no file name holds one
    .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
    .replace(/^\s+|[\s.]+$/g, '');
  if (!clean) return 'file';
  const safe = RESERVED.test(clean) ? `_${clean}` : clean;
  if (safe.length <= 150) return safe;
  const ending = /\.[A-Za-z0-9]{1,10}$/.exec(safe)?.[0] ?? '';
  return safe.slice(0, 150 - ending.length) + ending;
}

const local = (detail: string): BoardResult<never> => ({
  ok: false,
  problem: { status: 0, type: 'local', title: '', detail, errors: {} },
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

async function problemOf(response: Response): Promise<BoardProblem> {
  const parsed: unknown = await response.json().catch(() => null);
  const body = isObject(parsed) ? parsed : {};
  const errors: Record<string, string[]> = {};
  for (const [field, messages] of Object.entries(isObject(body.errors) ? body.errors : {}))
    if (Array.isArray(messages))
      errors[field] = messages.filter((each): each is string => typeof each === 'string');
  return {
    status: response.status,
    type: text(body.type).replace(/^.*\/problems\//, ''),
    title: text(body.title) || response.statusText,
    detail: text(body.detail),
    errors,
    ...(typeof body.currentVersion === 'string' && { currentVersion: body.currentVersion }),
  };
}

/** Why there was no answer: signed out, or the server could not be reached. */
function failed(error: unknown): BoardResult<never> {
  if (error instanceof AccountApiError) {
    const { status, type, detail, errors } = error.problem;
    return { ok: false, problem: { status, type, title: '', detail, errors: errors ?? {} } };
  }
  return {
    ok: false,
    problem: {
      status: 0,
      type: 'network',
      title: 'No answer from the server.',
      detail: 'The server could not be reached. Check the connection and try again.',
      errors: {},
    },
  };
}

export interface BoardsDeps {
  /** One call to the account's API, answered as it came. */
  send: (path: string, init: RequestInit & { bytes?: number }) => Promise<Response>;
  /** Where the person wants a file, or null when they changed their mind. */
  askWhere: (name: string) => Promise<string | null>;
}

export function createBoards({ send, askWhere }: BoardsDeps) {
  async function ask(
    path: string,
    init: RequestInit & { bytes?: number },
  ): Promise<BoardResult<unknown>> {
    try {
      const response = await send(path, init);
      if (!response.ok) return { ok: false, problem: await problemOf(response) };
      const body = await response.text();
      return {
        ok: true,
        value: body ? JSON.parse(body) : null,
        etag: response.headers.get('etag'),
      };
    } catch (error) {
      return failed(error);
    }
  }

  return {
    /** Every read and change. Like the website's own calls it never throws. */
    async request(input: unknown): Promise<BoardResult<unknown>> {
      const { path, method = 'GET', body, ifMatch } = isObject(input) ? input : {};
      if (typeof method !== 'string' || !METHODS.includes(method))
        return local('Boards do not do that.');
      let route: string;
      try {
        route = boardPath(path, method);
      } catch (error) {
        return local((error as Error).message);
      }
      return ask(route, {
        method,
        ...(typeof ifMatch === 'string' && { headers: { 'if-match': ifMatch } }),
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
    },

    async upload(input: unknown): Promise<BoardResult<unknown>> {
      const { path, method, name, type, bytes } = isObject(input) ? input : {};
      const allowed = method === 'POST' || method === 'PUT' ? UPLOADS[method] : null;
      let route: string;
      try {
        route = boardPath(path, text(method));
      } catch (error) {
        return local((error as Error).message);
      }
      if (!allowed?.test(route.split('?')[0] ?? '')) return local('A file can not go there.');
      if (!(bytes instanceof ArrayBuffer)) return local('That file could not be read.');
      if (bytes.byteLength > BOARD_LIMITS.fileBytes)
        return local('A file can be 25 MB at most. Try a link to it instead.');
      const form = new FormData();
      form.append('file', new File([bytes], text(name) || 'file', { type: text(type) }));
      return ask(route, { method: text(method), body: form, bytes: bytes.byteLength });
    },

    /** A file from a card, or the whole board, kept where the person says. Null when they said no. */
    async download(input: unknown): Promise<BoardResult<{ path: string } | null>> {
      const { path, name } = isObject(input) ? input : {};
      if (typeof path !== 'string' || !DOWNLOADS.test(path))
        return local('There is no file there.');
      const where = await askWhere(fileNameFrom(name));
      if (!where) return { ok: true, value: null, etag: null };
      let response: Response;
      let bytes: Uint8Array;
      try {
        response = await send(path, {
          headers: { accept: '*/*' },
          bytes: BOARD_LIMITS.fileBytes,
        });
        if (!response.ok) return { ok: false, problem: await problemOf(response) };
        bytes = new Uint8Array(await response.arrayBuffer());
      } catch (error) {
        return failed(error);
      }
      // Beside it first, so a full disk does not leave half a file under the real name.
      const part = `${where}.${process.pid}.part`;
      try {
        await writeFile(part, bytes);
        await rename(part, where);
      } catch {
        await rm(part, { force: true }).catch(() => undefined);
        return local('The file could not be saved there. Check the folder and the free space.');
      }
      return { ok: true, value: { path: where }, etag: null };
    },

    /** A preview or a background, for the app's own `board-file:` addresses. */
    async picture(address: string): Promise<Response> {
      const nothing = () => new Response('Not found', { status: 404 });
      let url: URL;
      try {
        url = new URL(address);
      } catch {
        return nothing();
      }
      if (
        url.protocol !== `${BOARD_FILE_SCHEME}:` ||
        url.hostname !== 'api' ||
        !PICTURES.test(url.pathname)
      )
        return nothing();
      try {
        const response = await send(`${url.pathname}${url.search}`, {
          headers: { accept: 'image/*' },
        });
        const type = (response.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '';
        if (!response.ok || !PICTURE_TYPE.test(type)) return nothing();
        return new Response(response.body, {
          headers: {
            'content-type': type,
            'x-content-type-options': 'nosniff',
            'cache-control': response.headers.get('cache-control') ?? 'no-store',
          },
        });
      } catch {
        return nothing();
      }
    },
  };
}

export type Boards = ReturnType<typeof createBoards>;

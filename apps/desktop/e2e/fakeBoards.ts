import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { type WebSocket, WebSocketServer } from 'ws';
import type {
  BoardCard,
  BoardContent,
  BoardMethod,
  BoardSummary,
  CardAttachment,
  CardComment,
  CardDetail,
} from '../src/shared/boards/model';
import { arranged } from '../src/shared/boards/order';
import { aBoard, aCard, aContent, aList } from '../src/shared/boards/testing';
import type { ServerNotification } from '../src/shared/dependencyAlerts';

/**
 * Boards and the notifications hub for the fake website API (E143). It keeps what a board test
 * needs and nothing more: boards, lists, cards, one text and the files of a card, with a revision
 * that goes up on every write, and a hub that speaks SignalR's JSON protocol over a WebSocket. The
 * rules of the real one are tested with the API, and the app against the real one by hand.
 */

const TEAM = { id: 7, name: 'Studio', role: 'owner' };
/** SignalR ends every message with this. */
const END = '\u001e';

interface Card {
  card: BoardCard;
  description: string | null;
  files: CardAttachment[];
  /** What a test put on the card before the app started. */
  extra?: Partial<Omit<CardDetail, 'card'>> & { comments?: CardComment[] };
}

interface Board {
  content: BoardContent;
  cards: Map<number, Card>;
}

interface Call {
  method: BoardMethod;
  path: string;
  body: Buffer;
}

const NOT_FOUND = { status: 404, value: { status: 404, title: 'Not found', detail: 'No such.' } };

export function createFakeBoards(server: Server, account: { id: number; displayName: string }) {
  const boards = new Map<number, Board>();
  const uploads: { name: string; text: string }[] = [];
  let ids = 100;
  let order: number[] = [];
  const sockets = new Set<WebSocket>();

  const tell = (target: string, argument: unknown): void => {
    const message = JSON.stringify({ type: 1, target, arguments: [argument] }) + END;
    for (const socket of sockets) socket.send(message);
  };

  /** A write: the board is one revision on, and everyone who has it open hears so. */
  const touch = (board: Board, home = false): number => {
    const { board: summary } = board.content;
    summary.revision += 1;
    summary.openCards = board.cards.size;
    tell('BoardChanged', {
      teamId: summary.teamId,
      boardId: summary.id,
      revision: summary.revision,
      home,
    });
    return summary.revision;
  };

  const add = (name: string, lists: string[]): Board => {
    const id = ids++;
    const board: Board = {
      content: aContent({
        board: aBoard({ id, teamId: TEAM.id, teamName: TEAM.name, name, revision: 1 }),
        lists: lists.map((list, index) =>
          aList(ids++, { boardId: id, name: list, position: (index + 1) * 100 }),
        ),
        people: [
          {
            userId: account.id,
            displayName: account.displayName,
            teamRole: 'owner',
            boardRole: null,
            access: 'manage',
          },
        ],
        cards: [],
      }),
      cards: new Map(),
    };
    boards.set(id, board);
    return board;
  };

  const addCard = (board: Board, listId: number, title: string): BoardCard => {
    const id = ids++;
    const card = aCard(id, { boardId: board.content.board.id, listId, title, position: id * 100 });
    board.cards.set(id, { card, description: null, files: [] });
    card.revision = touch(board);
    return card;
  };

  const detail = ({ card, description, files, extra }: Card): CardDetail => ({
    card,
    description,
    createdBy: account.id,
    createdByName: account.displayName,
    version: String(card.revision),
    checklists: [],
    attachments: files,
    relations: [],
    voterIds: [],
    watching: false,
    remindMinutes: null,
    repeat: null,
    ...extra,
  });

  /** The boards in the order the person put them in, and new ones after them. */
  const home = (): BoardSummary[] => {
    const place = (id: number) => (order.includes(id) ? order.indexOf(id) : order.length);
    const all = [...boards.values()].map((board) => board.content.board);
    return all.sort((a, b) => place(a.id) - place(b.id));
  };

  function answer(call: Call): { status: number; value?: unknown } {
    const { method, path } = call;
    const is = (wanted: string): RegExpExecArray | null => new RegExp(`^${wanted}$`).exec(path);
    const input = () => JSON.parse(call.body.toString('utf-8') || '{}') as Record<string, never>;

    if (path === '/teams') return { status: 200, value: { items: [TEAM] } };
    if (path === '/board-templates') return { status: 200, value: { items: [] } };
    if (path === '/boards' && method === 'GET') return { status: 200, value: { items: home() } };
    if (path === '/accounts/me/board-order' && method === 'PUT') {
      order = arranged(home(), input().boardIds).map((board) => board.id);
      return { status: 204 };
    }
    if (path === '/boards' && method === 'POST') {
      const { name, lists = [] } = input();
      const made = add(name, lists);
      touch(made, true);
      return { status: 201, value: made.content.board };
    }

    let match = is('/boards/(\\d+)(/changes|/visits)?');
    if (match) {
      const board = boards.get(Number(match[1]));
      if (!board) return NOT_FOUND;
      if (match[2] === '/visits') return { status: 204 };
      const cards = [...board.cards.values()].map((each) => each.card);
      if (!match[2]) return { status: 200, value: { ...board.content, cards } };
      const { board: summary, people, lists, labels, fields } = board.content;
      return {
        status: 200,
        value: {
          ...{ revision: summary.revision, reload: false, board: summary, people },
          ...{ lists, labels, fields, buttons: null, cards, deleted: [] },
        },
      };
    }

    match = is('/board-lists/(\\d+)/cards');
    if (match && method === 'POST') {
      const listId = Number(match[1]);
      const board = [...boards.values()].find((each) =>
        each.content.lists.some((list) => list.id === listId),
      );
      if (!board) return NOT_FOUND;
      return { status: 201, value: addCard(board, listId, input().title) };
    }

    match = is('/cards/(\\d+)(/moves|/comments|/files)?');
    const id = Number(match?.[1]);
    const board = [...boards.values()].find((each) => each.cards.has(id));
    const held = board?.cards.get(id);
    if (!match || !board || !held) return NOT_FOUND;
    if (match[2] === '/comments') {
      const items = held.extra?.comments ?? [];
      return { status: 200, value: { items, page: 1, pageSize: 20, totalItems: items.length } };
    }
    if (match[2] === '/moves') {
      const { listId, afterId } = input();
      const after = board.cards.get(afterId)?.card.position;
      held.card = { ...held.card, listId, position: after === undefined ? ids++ : after + 1 };
    } else if (match[2] === '/files') {
      // One part, as the app sends it: its headers, an empty line, the file, the closing line.
      const text = call.body.toString('utf-8');
      const name = /filename="([^"]+)"/.exec(text)?.[1] ?? '';
      const start = text.indexOf('\r\n\r\n') + 4;
      uploads.push({ name, text: text.slice(start, text.indexOf('\r\n--', start)) });
      const file: CardAttachment = {
        ...{ id: ids++, cardId: id, name, url: null, size: 5, previewWidth: null },
        ...{ previewHeight: null, createdBy: account.id, createdByName: account.displayName },
        createdAt: new Date().toISOString(),
      };
      held.files.unshift(file);
      held.card = { ...held.card, attachments: held.files.length, revision: touch(board) };
      return { status: 201, value: file };
    } else if (method === 'PATCH') {
      const patch = input() as { title?: string; description?: string };
      if (patch.description !== undefined) held.description = patch.description;
      held.card = {
        ...held.card,
        title: patch.title ?? held.card.title,
        hasDescription: held.description !== null,
      };
    } else return { status: 200, value: detail(held) };
    held.card.revision = touch(board);
    return { status: 200, value: match[2] ? held.card : detail(held) };
  }

  const hub = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (!request.url?.startsWith('/hubs/notifications')) return socket.destroy();
    hub.handleUpgrade(request, socket, head, (client) => {
      client.once('message', () => {
        // The first message picks the protocol, and an empty object accepts it.
        client.send(`{}${END}`);
        sockets.add(client);
      });
      client.once('close', () => sockets.delete(client));
    });
  });

  return {
    /** Answers a route of the boards or the hub. False when it is neither. */
    async handle(
      request: IncomingMessage,
      response: ServerResponse,
      signedIn: boolean,
    ): Promise<boolean> {
      const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
      const route = path.replace(/^\/api\/v1/, '');
      const negotiate = path === '/hubs/notifications/negotiate';
      if (!negotiate && !/^\/(teams$|boards?\b|cards\/|accounts\/me\/board-order$)/.test(route))
        return false;
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const result = !signedIn
        ? { status: 401, value: { status: 401, detail: 'Sign in again.' } }
        : negotiate
          ? {
              status: 200,
              value: {
                negotiateVersion: 1,
                connectionId: randomUUID(),
                connectionToken: randomUUID(),
                availableTransports: [{ transport: 'WebSockets', transferFormats: ['Text'] }],
              },
            }
          : answer({
              method: (request.method ?? 'GET') as BoardMethod,
              path: route,
              body: Buffer.concat(chunks),
            });
      response.writeHead(result.status, { 'content-type': 'application/json' });
      response.end(result.value === undefined ? '' : JSON.stringify(result.value));
      return true;
    },
    /** A board that is there before the app starts. */
    add: (name: string, lists: string[]) => {
      const { board, lists: made } = add(name, lists).content;
      return { id: board.id, lists: made.map((list) => list.id) };
    },
    /** A whole board with its cards, for a picture of one. */
    put: (content: BoardContent, extras: Record<number, Card['extra']> = {}) => {
      const cards = content.cards.map((card): [number, Card] => {
        const extra = extras[card.id];
        const items = extra?.checklists?.flatMap((list) => list.items);
        if (extra && items) {
          card.checklistItems = items.length;
          card.checklistDone = items.filter((item) => item.completedAt).length;
          card.comments = extra.comments?.length ?? 0;
          card.hasDescription = Boolean(extra.description);
        }
        return [card.id, { card, description: extra?.description ?? null, files: [], extra }];
      });
      content.board.openCards = cards.length;
      boards.set(content.board.id, { content, cards: new Map(cards) });
    },
    /** What someone else does on a board, while the app has it open. */
    addCard: (boardId: number, listId: number, title: string) => {
      const board = boards.get(boardId);
      if (!board) throw new Error(`No board ${boardId}`);
      return addCard(board, listId, title);
    },
    /** The titles on a board by the name of their list, in order. */
    titles: (name: string) => {
      const board = [...boards.values()].find((each) => each.content.board.name === name);
      return Object.fromEntries(
        (board?.content.lists ?? []).map((list) => [
          list.name,
          [...(board?.cards.values() ?? [])]
            .filter((each) => each.card.listId === list.id)
            .sort((a, b) => a.card.position - b.card.position)
            .map((each) => each.card.title),
        ]),
      );
    },
    description: (title: string) =>
      [...boards.values()]
        .flatMap((board) => [...board.cards.values()])
        .find((each) => each.card.title === title)?.description,
    /** The names of the boards as the server lists them. */
    order: () => home().map((board) => board.name),
    uploads: () => uploads,
    /** How many apps listen right now. */
    listening: () => sockets.size,
    notify: (notification: ServerNotification) => tell('NotificationCreated', notification),
    close: () => {
      for (const client of hub.clients) client.terminate();
    },
  };
}

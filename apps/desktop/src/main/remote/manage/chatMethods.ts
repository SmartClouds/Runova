import { type ChatItem, type ChatState, chatReaderFor, emptyChatState } from '@runova/core';
import type { ManageAgentStatus, ManageChatEvent, ManageChatItem } from '@runova/protocol';
import type { ChatAppend, ChatSessionSpec, ChatSubscribeResult } from '../../../shared/apiTypes';
import { stripAnsi } from '../../process/spawnStreaming';
import { ManageError, type ManageMethods } from './session';
import { sessionIdOf } from './terminalParams';

export interface ManageChatDeps {
  /** What finds the transcript of the CLI in a terminal, or null when the terminal is gone. */
  session(sessionId: string): Promise<ChatSessionSpec | null>;
  /** Reads the transcript and what is added to it, until it is stopped. */
  follow(
    spec: ChatSessionSpec,
    onAppend: (append: ChatAppend) => void,
  ): { first: Promise<ChatSubscribeResult>; stop(): void };
  status(sessionId: string): ManageAgentStatus | null;
  onStatus(listener: (sessionId: string, status: ManageAgentStatus) => void): () => void;
}

/** The end of a conversation a phone starts with. */
export const CHAT_ITEMS_AT_OPEN = 120;
/** Once a phone holds this many it starts over from the end, so a long day does not fill it up. */
export const MAX_CHAT_ITEMS = 240;
const MAX_TEXT = 40_000;
/** What went in and out of a tool is there to glance at. All of it is in the terminal. */
const MAX_TOOL_TEXT = 2_000;

function clip(text: string, most: number): string {
  const cut = text.length > most ? `${text.slice(0, most)}\n\u2026` : text;
  // Half of a character that takes two is not text a phone can read.
  return cut.replace(/\p{Surrogate}/gu, '');
}

function toolText(text: string | null): string | null {
  // Colours are cut up too when the text is cut first, so they go before.
  return text === null ? null : clip(stripAnsi(text), MAX_TOOL_TEXT);
}

function itemOf(item: ChatItem): ManageChatItem {
  if (item.kind !== 'tool') {
    return {
      key: item.key,
      kind: item.kind,
      text: clip(item.text, MAX_TEXT),
      ...(item.kind === 'user' && item.images ? { images: item.images } : {}),
      ...(item.kind === 'notice' ? { tone: item.tone } : {}),
    };
  }
  return {
    key: item.key,
    kind: 'tool',
    text: '',
    tool: {
      kind: item.toolKind,
      title: clip(item.title, 200),
      detail: toolText(item.detail),
      status: item.status,
      output: toolText(item.output),
      edit: item.edit && {
        before: clip(item.edit.before, MAX_TOOL_TEXT),
        after: clip(item.edit.after, MAX_TOOL_TEXT),
      },
    },
  };
}

/** A CLI's conversation as a chat, the way the desktop's chat view reads it. */
export function chatStreams(deps: ManageChatDeps): ManageMethods['streams'] {
  return {
    'terminals.chat': async (params, sink) => {
      const sessionId = sessionIdOf(params);
      const spec = await deps.session(sessionId);
      if (!spec) throw new ManageError('bad-params', 'That terminal has ended.');
      const reader = chatReaderFor(spec.cliId);
      if (!reader) {
        throw new ManageError('bad-params', 'This CLI can only be used as a terminal.');
      }

      let state: ChatState = emptyChatState();
      let status = deps.status(sessionId);
      let waiting = true;
      /** Where in the conversation the phone's part of it starts. */
      let from = 0;
      let seq = 0;
      let stopped = false;

      const send = (items: ChatItem[], reset: boolean): void => {
        if (stopped) return;
        const event: ManageChatEvent = {
          seq: seq++,
          reset,
          waiting,
          status,
          earlier: from > 0,
          items: items.map(itemOf),
        };
        sink.event(event);
      };

      const sendEnd = (): void => {
        from = Math.max(0, state.items.length - CHAT_ITEMS_AT_OPEN);
        send(state.items.slice(from), true);
      };

      const read = ({ lines, reset }: Pick<ChatAppend, 'lines' | 'reset'>): void => {
        const before = reset ? emptyChatState() : state;
        state = reader(before, lines);
        const wasWaiting = waiting;
        waiting = false;
        if (reset || wasWaiting || state.items.length - from > MAX_CHAT_ITEMS) {
          sendEnd();
          return;
        }
        // A reader replaces an item it changes, so the same object means the same item.
        const changed = state.items.filter((item, at) => at >= from && item !== before.items[at]);
        if (changed.length > 0) send(changed, false);
      };

      const following = deps.follow(spec, read);
      const offStatus = deps.onStatus((id, next) => {
        if (id !== sessionId || next === status) return;
        status = next;
        // Before the first event there is nothing to add to, and that one will say it.
        if (seq > 0) send([], false);
      });
      const stop = (): void => {
        stopped = true;
        offStatus();
        following.stop();
      };
      try {
        const first = await following.first;
        if (first.status === 'ready') read({ lines: first.lines, reset: true });
        else send([], true);
      } catch (error) {
        stop();
        throw error;
      }
      return stop;
    },
  };
}

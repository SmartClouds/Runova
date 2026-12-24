import { MANAGE_METHODS, type ManageChatEvent } from '@runova/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { ChatAppend, ChatSessionSpec, ChatSubscribeResult } from '../../../shared/apiTypes';
import {
  CHAT_ITEMS_AT_OPEN,
  chatStreams,
  MAX_CHAT_ITEMS,
  type ManageChatDeps,
} from './chatMethods';
import type { ManageStreamSink } from './session';

const context = { phone: { key: 'k', name: 'Runova app', scopes: ['terminal' as const] } };
const spec: ChatSessionSpec = { sessionId: 's1', cliId: 'claude-code', cwd: '/shop', startedAt: 1 };

const line = (value: unknown) => JSON.stringify(value);
const user = (id: string, text: string) =>
  line({ type: 'user', uuid: id, message: { role: 'user', content: text } });
const reply = (id: string, text: string) =>
  line({
    type: 'assistant',
    uuid: id,
    message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'text', text }] },
  });
const toolUse = (id: string, name: string, input: unknown) =>
  line({
    type: 'assistant',
    uuid: `u-${id}`,
    message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
  });
const toolResult = (id: string, content: string) =>
  line({
    type: 'user',
    uuid: `r-${id}`,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] },
  });

/** A chat being followed, with the computer's side played by the test. */
function world(
  first: ChatSubscribeResult = { status: 'ready', lines: [] },
  change: Partial<ManageChatDeps> = {},
) {
  let append: (value: ChatAppend) => void = () => undefined;
  let status: (id: string, value: 'working' | 'needs-input') => void = () => undefined;
  const stop = vi.fn();
  const offStatus = vi.fn();
  const deps: ManageChatDeps = {
    session: vi.fn(async () => spec),
    follow: (_spec, onAppend) => {
      append = onAppend;
      return { first: Promise.resolve(first), stop };
    },
    status: () => 'idle',
    onStatus: (listener) => {
      status = listener;
      return offStatus;
    },
    ...change,
  };
  const events: ManageChatEvent[] = [];
  const sink: ManageStreamSink = {
    event: (value) => events.push(value as ManageChatEvent),
    binary: () => undefined,
    end: () => undefined,
  };
  return {
    events,
    stop,
    offStatus,
    open: (params: unknown = { sessionId: 's1' }) =>
      Promise.resolve(chatStreams(deps)['terminals.chat'](params, sink, context)),
    append: (lines: string[], reset = false) => append({ sessionId: 's1', lines, reset }),
    status: (value: 'working' | 'needs-input', id = 's1') => status(id, value),
  };
}

describe('the chat of a CLI on a phone', () => {
  it('needs the same permission as watching the terminal, and is in the log like it', () => {
    expect(MANAGE_METHODS['terminals.chat']).toEqual(MANAGE_METHODS['terminals.follow']);
  });

  it('starts with the conversation so far and what the CLI is doing', async () => {
    const chat = world({
      status: 'ready',
      lines: [user('a', 'fix the total'), reply('b', 'On it.')],
    });

    await chat.open();

    expect(chat.events).toHaveLength(1);
    expect(chat.events[0]).toMatchObject({
      seq: 0,
      reset: true,
      waiting: false,
      status: 'idle',
      earlier: false,
    });
    expect(chat.events[0].items.map((item) => [item.kind, item.text])).toEqual([
      ['user', 'fix the total'],
      ['assistant', 'On it.'],
    ]);
  });

  it('says it is waiting until the CLI writes something down', async () => {
    const chat = world({ status: 'waiting' });

    await chat.open();
    chat.append([user('a', 'hello')], true);

    expect(chat.events.map((e) => e.waiting)).toEqual([true, false]);
    expect(chat.events[1]).toMatchObject({ seq: 1, reset: true });
    expect(chat.events[1].items).toHaveLength(1);
  });

  it('sends only what is new or has changed', async () => {
    const chat = world({
      status: 'ready',
      lines: [user('a', 'run it'), toolUse('t1', 'Bash', { command: 'pnpm test' })],
    });

    await chat.open();
    chat.append([toolResult('t1', '35 passed'), reply('b', 'All green.')]);

    expect(chat.events[0].items[1].tool).toMatchObject({
      kind: 'shell',
      title: 'pnpm test',
      detail: 'pnpm test',
      status: 'running',
      output: null,
    });
    expect(chat.events[1]).toMatchObject({ seq: 1, reset: false });
    expect(chat.events[1].items.map((item) => item.kind)).toEqual(['tool', 'assistant']);
    expect(chat.events[1].items[0].key).toBe(chat.events[0].items[1].key);
    expect(chat.events[1].items[0].tool).toMatchObject({ status: 'ok', output: '35 passed' });
  });

  it('says nothing when the new lines hold nothing to show', async () => {
    const chat = world({ status: 'ready', lines: [user('a', 'hi')] });

    await chat.open();
    chat.append([line({ type: 'summary', summary: 'x' })]);

    expect(chat.events).toHaveLength(1);
  });

  it('starts over when the CLI moves to another conversation', async () => {
    const chat = world({ status: 'ready', lines: [user('a', 'old')] });

    await chat.open();
    chat.append([user('z', 'new')], true);

    expect(chat.events[1].reset).toBe(true);
    expect(chat.events[1].items.map((item) => item.text)).toEqual(['new']);
  });

  it('tells the phone when the CLI starts working or asks something, for this terminal only', async () => {
    const chat = world();

    await chat.open();
    chat.status('working', 'another');
    chat.status('needs-input');

    expect(chat.events).toHaveLength(2);
    expect(chat.events[1]).toMatchObject({
      seq: 1,
      reset: false,
      status: 'needs-input',
      items: [],
    });
  });

  it('sends the end of a long conversation and says there is more', async () => {
    const lines = Array.from({ length: CHAT_ITEMS_AT_OPEN + 20 }, (_, n) =>
      reply(`r${n}`, `n${n}`),
    );
    const chat = world({ status: 'ready', lines });

    await chat.open();

    expect(chat.events[0].items).toHaveLength(CHAT_ITEMS_AT_OPEN);
    expect(chat.events[0].earlier).toBe(true);
    expect(chat.events[0].items.at(-1)?.text).toBe(`n${CHAT_ITEMS_AT_OPEN + 19}`);
  });

  it('never sends a change to something the phone was not given', async () => {
    const more = Array.from({ length: CHAT_ITEMS_AT_OPEN }, (_, n) => reply(`r${n}`, `n${n}`));
    const chat = world({
      status: 'ready',
      lines: [toolUse('t1', 'Bash', { command: 'sleep 999' }), ...more],
    });

    await chat.open();
    chat.append([toolResult('t1', 'done')]);

    expect(chat.events).toHaveLength(1);
  });

  it('starts over from the end once the phone holds too much', async () => {
    const chat = world({ status: 'ready', lines: [reply('first', 'first')] });
    await chat.open();

    for (let n = 0; n < MAX_CHAT_ITEMS; n++) chat.append([reply(`r${n}`, `n${n}`)]);

    const last = chat.events.at(-1);
    expect(last).toMatchObject({ reset: true, earlier: true });
    expect(last?.items).toHaveLength(CHAT_ITEMS_AT_OPEN);
  });

  it('cuts long output, drops its colours, and never cuts a character in half', async () => {
    const chat = world({
      status: 'ready',
      lines: [
        toolUse('t1', 'Bash', { command: 'cat big' }),
        toolResult('t1', `\u001b[32mok\u001b[0m ${'\u{1f600}'.repeat(5_000)}`),
        reply('b', 'half \ud83d here'),
      ],
    });

    await chat.open();

    const output = chat.events[0].items[0].tool?.output ?? '';
    expect(output.startsWith('ok ')).toBe(true);
    expect(output.length).toBeLessThan(2_200);
    expect(output.endsWith('\u2026')).toBe(true);
    // Half a character on its own is not valid JSON text to every reader.
    expect(JSON.stringify(chat.events[0])).not.toMatch(/\\ud[89ab]/i);
  });

  it('shows an edit as the lines taken out and put in', async () => {
    const chat = world({
      status: 'ready',
      lines: [
        toolUse('t1', 'Edit', { file_path: '/a/b.ts', old_string: 'one', new_string: 'two' }),
      ],
    });

    await chat.open();

    expect(chat.events[0].items[0].tool).toMatchObject({
      kind: 'edit',
      title: 'b.ts',
      edit: { before: 'one', after: 'two' },
    });
  });

  it('stops reading when the phone leaves', async () => {
    const chat = world();

    const leave = await chat.open();
    leave();
    chat.append([user('a', 'late')]);
    chat.status('working');

    expect(chat.stop).toHaveBeenCalledOnce();
    expect(chat.offStatus).toHaveBeenCalledOnce();
    expect(chat.events).toHaveLength(1);
  });

  it.each([
    ['no terminal', {}, spec, 'Say which terminal.'],
    ['a terminal that is gone', { sessionId: 's1' }, null, 'That terminal has ended.'],
    [
      'a CLI it cannot read',
      { sessionId: 's1' },
      { ...spec, cliId: 'aider' },
      'This CLI can only be used as a terminal.',
    ],
  ])('refuses %s', async (_name, params, session, message) => {
    const chat = world(undefined, { session: async () => session });

    await expect(chat.open(params)).rejects.toMatchObject({ code: 'bad-params', message });
  });
});

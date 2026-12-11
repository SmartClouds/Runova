import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CodexTab, createCodexConversations, LOOK_AFTER_MS } from './codexConversations';
import type { CodexTurnQuery } from './sessionHistory';

const T0 = Date.parse('2026-12-11T08:00:00.000Z');

function setup(find: (query: CodexTurnQuery) => Promise<string | null>) {
  const tabs = new Map<string, CodexTab>([['a', { cwd: 'E:\\App' }]]);
  const search = vi.fn(find);
  const found = vi.fn((id: string, conversationId: string) => {
    tabs.set(id, { cwd: 'E:\\App', conversationId });
  });
  const conversations = createCodexConversations({
    tab: (id) => tabs.get(id) ?? null,
    taken: (id) =>
      new Set(
        [...tabs].flatMap(([other, tab]) =>
          other !== id && tab.conversationId ? [tab.conversationId] : [],
        ),
      ),
    find: search,
    found,
  });
  return { tabs, find: search, found, conversations };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

const settle = () => vi.advanceTimersByTimeAsync(60_000);

describe('createCodexConversations', () => {
  it('finds the conversation shortly after a turn starts', async () => {
    const { find, found, conversations } = setup(async () => 'c1');
    conversations.onStatus('a', 'working');
    expect(find).not.toHaveBeenCalled();
    await settle();
    expect(find).toHaveBeenCalledTimes(1);
    expect(find).toHaveBeenCalledWith({
      folder: 'E:\\App',
      at: T0,
      known: undefined,
      taken: new Set(),
      thorough: false,
    });
    expect(found).toHaveBeenCalledWith('a', 'c1');
  });

  it('looks again while nothing is found, and harder the last time', async () => {
    const { find, found, conversations } = setup(async () => null);
    conversations.onStatus('a', 'working');
    await settle();
    expect(find.mock.calls.map(([query]) => query.thorough)).toEqual([false, false, true]);
    expect(find).toHaveBeenCalledTimes(LOOK_AFTER_MS.length);
    expect(found).not.toHaveBeenCalled();
  });

  it('keeps trying when a search fails', async () => {
    let calls = 0;
    const { found, conversations } = setup(async () => {
      calls += 1;
      if (calls === 1) throw new Error('locked');
      return 'c1';
    });
    conversations.onStatus('a', 'working');
    await settle();
    expect(found).toHaveBeenCalledWith('a', 'c1');
  });

  it('follows the tab into another conversation', async () => {
    let current = 'c1';
    const { tabs, find, conversations } = setup(async () => current);
    conversations.onStatus('a', 'working');
    await settle();
    conversations.onStatus('a', 'done');
    current = 'c2';
    conversations.onStatus('a', 'working');
    await settle();
    expect(find.mock.calls[1][0].known).toBe('c1');
    expect(tabs.get('a')?.conversationId).toBe('c2');
  });

  it('does not take an answered question for a new turn', async () => {
    const { find, conversations } = setup(async () => 'c1');
    conversations.onStatus('a', 'working');
    await settle();
    conversations.onStatus('a', 'needs-input');
    conversations.onStatus('a', 'working');
    await settle();
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('never gives two tabs the same conversation', async () => {
    const { tabs, conversations } = setup(async ({ taken }) => (taken.has('c1') ? 'c2' : 'c1'));
    tabs.set('b', { cwd: 'E:\\App' });
    conversations.onStatus('a', 'working');
    conversations.onStatus('b', 'working');
    await settle();
    expect([tabs.get('a')?.conversationId, tabs.get('b')?.conversationId]).toEqual(['c1', 'c2']);
  });

  it('leaves other CLIs and closed tabs alone', async () => {
    const { tabs, find, found, conversations } = setup(async () => 'c1');
    conversations.onStatus('claude', 'working');
    conversations.onStatus('a', 'working');
    tabs.delete('a');
    await settle();
    expect(find).not.toHaveBeenCalled();

    tabs.set('a', { cwd: 'E:\\App' });
    conversations.onStatus('a', 'working');
    conversations.onStatus('a', 'exited');
    await settle();
    expect(found).not.toHaveBeenCalled();
  });
});

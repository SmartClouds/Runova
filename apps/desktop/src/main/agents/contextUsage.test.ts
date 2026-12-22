import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contextUsageFor, readSessionContextUsage } from './contextUsage';

const tracker = vi.hoisted(() => ({
  transcriptPath: vi.fn((_id: string): string | null => null),
  model: vi.fn((_id: string): string | undefined => undefined),
  conversationTab: vi.fn(
    (_id: string): { cliId?: string; cwd?: string; conversationId?: string } | null => null,
  ),
}));
vi.mock('./statusTracker', () => ({ agentStatus: tracker }));

function reply(input: number, read: number, create: number): string {
  return JSON.stringify({
    type: 'assistant',
    message: {
      id: `m${input}`,
      model: 'claude-opus-5-5',
      usage: {
        input_tokens: input,
        cache_read_input_tokens: read,
        cache_creation_input_tokens: create,
        output_tokens: 50,
      },
    },
  });
}

describe('contextUsageFor', () => {
  it('measures against the window the model implies', () => {
    expect(contextUsageFor(84_100, 'claude-sonnet-4-6')).toEqual({
      tokens: 84_100,
      window: 200_000,
    });
    expect(contextUsageFor(84_100, 'claude-opus-5-6')).toEqual({
      tokens: 84_100,
      window: 400_000,
    });
    expect(contextUsageFor(84_100, 'claude-sonnet-4-6[1m]')).toEqual({
      tokens: 84_100,
      window: 1_000_000,
    });
  });

  it('assumes the standard window when the model is not known yet', () => {
    expect(contextUsageFor(5_000, undefined)).toEqual({ tokens: 5_000, window: 200_000 });
  });

  it('takes the 1M window when the context is already past the compaction point', () => {
    // Transcripts record the model id without its `[1m]` suffix.
    expect(contextUsageFor(250_000, 'claude-opus-4-6')).toEqual({
      tokens: 250_000,
      window: 1_000_000,
    });
    // A session told to compact later than 400K.
    expect(contextUsageFor(450_000, 'claude-opus-5-6')).toEqual({
      tokens: 450_000,
      window: 1_000_000,
    });
  });
});

describe('readSessionContextUsage', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'runova-context-usage-'));
    tracker.transcriptPath.mockReset().mockReturnValue(null);
    tracker.model.mockReset().mockReturnValue(undefined);
    tracker.conversationTab.mockReset().mockReturnValue(null);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('is null while the session has not reported a transcript', async () => {
    expect(await readSessionContextUsage('tab-1')).toBeNull();
  });

  it('is null before the first reply', async () => {
    const path = join(dir, 'abc.jsonl');
    writeFileSync(path, `${JSON.stringify({ type: 'user', message: { content: 'hi' } })}\n`);
    tracker.transcriptPath.mockReturnValue(path);
    expect(await readSessionContextUsage('tab-1')).toBeNull();
  });

  it('reads the latest reply of the tab its transcript belongs to', async () => {
    const path = join(dir, 'abc.jsonl');
    writeFileSync(path, `${reply(10, 1_000, 0)}\n${reply(100, 80_000, 4_000)}\n`);
    tracker.transcriptPath.mockImplementation((id) => (id === 'tab-1' ? path : null));
    tracker.model.mockImplementation((id) => (id === 'tab-1' ? 'claude-opus-4-6[1m]' : undefined));
    expect(await readSessionContextUsage('tab-1')).toEqual({ tokens: 84_100, window: 1_000_000 });
    expect(await readSessionContextUsage('tab-2')).toBeNull();
  });
});

describe('readSessionContextUsage for a Codex tab', () => {
  const ID = '01a27a9b-1d3f-7613-a3cc-908fcd062e00';
  let home: string;
  let before: string | undefined;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'runova-codex-context-'));
    before = process.env.CODEX_HOME;
    process.env.CODEX_HOME = home;
    tracker.transcriptPath.mockReset().mockReturnValue(null);
    tracker.model.mockReset().mockReturnValue(undefined);
    tracker.conversationTab.mockReset().mockReturnValue(null);
  });
  afterEach(() => {
    if (before === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = before;
    rmSync(home, { recursive: true, force: true });
  });

  function rollout(id: string, ...lines: string[]): void {
    const dir = join(home, 'sessions', '2026', '12', '15');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `rollout-2026-12-15T20-18-35-${id}.jsonl`), `${lines.join('\n')}\n`);
  }
  const count = (last: number, window: number): string =>
    JSON.stringify({
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: { last_token_usage: { total_tokens: last }, model_context_window: window },
      },
    });

  it('reads the rollout of the conversation the tab is in', async () => {
    rollout(ID, count(20_000, 475_000), count(129_874, 475_000));
    rollout('other-conversation', count(1_000, 258_400));
    tracker.conversationTab.mockReturnValue({
      cliId: 'codex-cli',
      cwd: 'E:\\Runova',
      conversationId: ID,
    });
    expect(await readSessionContextUsage('tab-1')).toEqual({ tokens: 129_874, window: 475_000 });
  });

  it('is null until the tab has found its conversation', async () => {
    rollout(ID, count(129_874, 475_000));
    tracker.conversationTab.mockReturnValue({ cliId: 'codex-cli', cwd: 'E:\\Runova' });
    expect(await readSessionContextUsage('tab-1')).toBeNull();
  });

  it('is null when the conversation has no rollout yet or no reply in it', async () => {
    tracker.conversationTab.mockReturnValue({ cliId: 'codex-cli', conversationId: ID });
    expect(await readSessionContextUsage('tab-1')).toBeNull();
    rollout(ID, JSON.stringify({ type: 'session_meta', payload: { id: ID } }));
    expect(await readSessionContextUsage('tab-1')).toBeNull();
  });

  it('never takes an id that is not a conversation id as a path', async () => {
    tracker.conversationTab.mockReturnValue({
      cliId: 'codex-cli',
      conversationId: '../../../etc/passwd',
    });
    expect(await readSessionContextUsage('tab-1')).toBeNull();
  });

  it('leaves other agents without a transcript unmeasured', async () => {
    rollout(ID, count(129_874, 475_000));
    tracker.conversationTab.mockReturnValue({ cliId: 'gemini-cli', conversationId: ID });
    expect(await readSessionContextUsage('tab-1')).toBeNull();
  });
});

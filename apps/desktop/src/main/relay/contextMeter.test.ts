import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  codexContextFromLines,
  compactionWindowFor,
  contextTokensFromLines,
  readContextTokens,
} from './contextMeter';

/** Lines shaped like the T0 spike's real Claude Code 2.1.305 transcript. */
function assistant(id: string, input: number, read: number, create: number, sidechain = false) {
  return JSON.stringify({
    type: 'assistant',
    isSidechain: sidechain,
    message: {
      id,
      model: 'claude-opus-5-5',
      usage: {
        input_tokens: input,
        cache_read_input_tokens: read,
        cache_creation_input_tokens: create,
        output_tokens: 99,
      },
    },
  });
}

describe('contextTokensFromLines', () => {
  it('sums the latest main-thread reply, not the largest', () => {
    const lines = [
      JSON.stringify({ type: 'user', message: { content: 'hi' } }),
      assistant('m1', 10, 40_000, 2_000),
      // One reply split over two lines with the same usage: counted once, as the latest.
      assistant('m2', 5, 49_000, 600),
      assistant('m2', 5, 49_000, 600),
      // A side request reusing a shorter prefix comes after it.
      assistant('m3', 3, 31_700, 0),
    ];
    expect(contextTokensFromLines(lines)).toBe(31_703);
  });

  it('skips sidechain lines and lines cut in half', () => {
    const lines = [
      assistant('m1', 1, 50_000, 0),
      assistant('s1', 1, 900_000, 0, true),
      '{"type":"assistant","isSidech',
    ];
    expect(contextTokensFromLines(lines)).toBe(50_001);
  });

  it('is null with no reply yet', () => {
    expect(contextTokensFromLines(['{"type":"user"}'])).toBeNull();
  });
});

describe('readContextTokens', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'relay-transcript-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('reads the end of a transcript file', async () => {
    const path = join(dir, 'session.jsonl');
    writeFileSync(path, `${assistant('m1', 1, 2, 3)}\n${assistant('m2', 100, 200, 300)}\n`);
    expect(await readContextTokens(path)).toBe(600);
  });

  it('refuses a relative or non-transcript path', async () => {
    expect(await readContextTokens('session.jsonl')).toBeNull();
    expect(await readContextTokens(join(dir, 'x.txt'))).toBeNull();
    expect(await readContextTokens(join(dir, 'missing.jsonl'))).toBeNull();
  });
});

describe('compactionWindowFor', () => {
  it('stops at 400K on the models that have 1M by default, where Claude Code compacts them', () => {
    for (const model of [
      'claude-fable-5-2',
      'claude-fable-5',
      'claude-mythos-5-2',
      'claude-opus-5-6',
      'claude-opus-5-5-20260922',
      'claude-opus-5',
      'claude-opus-4-8',
      'claude-opus-4-7',
      'claude-sonnet-5-6',
      'claude-sonnet-5-6[1m]',
      'claude-sonnet-5',
      'claude-haiku-5-5',
      'us.anthropic.claude-opus-5-6',
    ]) {
      expect(compactionWindowFor(model), model).toBe(400_000);
    }
  });

  it('is 200K on older models unless they ask for 1M', () => {
    for (const model of [
      'claude-opus-4-6',
      'claude-sonnet-4-6',
      // A date after the version is not a minor version.
      'claude-sonnet-4-20250514',
      'claude-opus-4-20250514',
      'claude-haiku-4-5-20251001',
      'claude-3-5-sonnet-20241022',
      'gpt-6.2-sol',
    ]) {
      expect(compactionWindowFor(model), model).toBe(200_000);
    }
    expect(compactionWindowFor('claude-opus-4-6[1m]')).toBe(1_000_000);
    expect(compactionWindowFor(undefined)).toBeNull();
  });
});

/** A Codex rollout line, shaped like the `token_count` events of Codex 0.177. */
function tokenCount(lastTotal: number, window: number | null, total = lastTotal * 5): string {
  return JSON.stringify({
    timestamp: '2026-12-15T16:50:00.000Z',
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info:
        window === null
          ? null
          : {
              total_token_usage: { total_tokens: total },
              last_token_usage: { input_tokens: lastTotal - 25, total_tokens: lastTotal },
              model_context_window: window,
            },
    },
  });
}

describe('codexContextFromLines', () => {
  it('reads the latest reply against the window Codex reports', () => {
    const lines = [
      JSON.stringify({ type: 'session_meta', payload: { id: 'x' } }),
      tokenCount(50_000, 475_000),
      tokenCount(129_874, 475_000),
    ];
    expect(codexContextFromLines(lines)).toEqual({ tokens: 129_874, window: 475_000 });
  });

  it('skips events without a reading and lines cut in half', () => {
    const lines = ['{"type":"event_msg","payl', tokenCount(7_000, 258_400), tokenCount(0, null)];
    expect(codexContextFromLines(lines)).toEqual({ tokens: 7_000, window: 258_400 });
  });

  it('is null before Codex has replied, or when it reports no window', () => {
    expect(codexContextFromLines([tokenCount(0, null)])).toBeNull();
    expect(codexContextFromLines([])).toBeNull();
    expect(codexContextFromLines([tokenCount(5_000, 0)])).toBeNull();
  });
});

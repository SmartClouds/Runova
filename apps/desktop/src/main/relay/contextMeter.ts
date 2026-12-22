import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

/** How much of a transcript's end is read: the latest reply is always near it. */
const TAIL_BYTES = 512 * 1024;

interface UsageLine {
  type?: unknown;
  isSidechain?: unknown;
  message?: {
    id?: unknown;
    usage?: {
      input_tokens?: unknown;
      cache_read_input_tokens?: unknown;
      cache_creation_input_tokens?: unknown;
    };
  };
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

/**
 * How full a Claude Code session's context is, from the lines of its transcript: the latest
 * main-thread reply's input, cache read and cache creation tokens, which is what Claude Code's
 * own status line counts. Side requests and subagents (sidechains) write lines too and are
 * skipped. The latest reply wins rather than the largest: a side request can reuse a shorter
 * prefix, and after a compaction the context really is smaller.
 */
export function contextTokensFromLines(lines: readonly string[]): number | null {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (!line.includes('"assistant"') || !line.includes('"usage"')) continue;
    let entry: UsageLine;
    try {
      entry = JSON.parse(line) as UsageLine;
    } catch {
      // The first line of a tail is usually cut in half.
      continue;
    }
    if (entry.type !== 'assistant' || entry.isSidechain === true) continue;
    const usage = entry.message?.usage;
    if (!usage) continue;
    return (
      count(usage.input_tokens) +
      count(usage.cache_read_input_tokens) +
      count(usage.cache_creation_input_tokens)
    );
  }
  return null;
}

/** The last bytes of a transcript as lines, or null when it cannot be read. */
async function readTailLines(path: string): Promise<string[] | null> {
  if (!isAbsolute(path) || !path.endsWith('.jsonl')) return null;
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(path, 'r');
    const { size } = await handle.stat();
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    return buffer.toString('utf8').split('\n');
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** Reads the end of a transcript and measures it. Null when it cannot be read or has no reply. */
export async function readContextTokens(path: string): Promise<number | null> {
  const lines = await readTailLines(path);
  return lines ? contextTokensFromLines(lines) : null;
}

interface CodexTokenLine {
  type?: unknown;
  payload?: {
    type?: unknown;
    info?: {
      last_token_usage?: { total_tokens?: unknown };
      model_context_window?: unknown;
    } | null;
  };
}

/**
 * How full a Codex session's context is, from the lines of its rollout: the latest `token_count`
 * event's last request (what Codex sent the model, input and output together) against the
 * window Codex says the model has. Events before the first reply carry no info and are skipped,
 * as are lines cut in half at the start of a tail.
 */
export function codexContextFromLines(
  lines: readonly string[],
): { tokens: number; window: number } | null {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (!line.includes('"token_count"')) continue;
    let entry: CodexTokenLine;
    try {
      entry = JSON.parse(line) as CodexTokenLine;
    } catch {
      continue;
    }
    if (entry.type !== 'event_msg' || entry.payload?.type !== 'token_count') continue;
    const info = entry.payload.info;
    const window = info?.model_context_window;
    const tokens = info?.last_token_usage?.total_tokens;
    if (typeof window !== 'number' || !Number.isFinite(window) || window <= 0) continue;
    if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens < 0) continue;
    return { tokens, window };
  }
  return null;
}

/** Reads the end of a Codex rollout and measures it. Null when it cannot be read or has no reply. */
export async function readCodexContext(
  path: string,
): Promise<{ tokens: number; window: number } | null> {
  const lines = await readTailLines(path);
  return lines ? codexContextFromLines(lines) : null;
}

const STANDARD_WINDOW = 200_000;
export const LARGE_WINDOW = 1_000_000;
/** Where Claude Code compacts a native 1M model by default, well before the window is full. */
const LARGE_COMPACTION_WINDOW = 400_000;

/**
 * Whether Claude Code gives this model 1M of context without the `[1m]` suffix: Fable, Mythos,
 * Opus 4.7 and later, Sonnet 5 and later, and Haiku 5.5. The minor version is one or two digits,
 * so the date in `claude-sonnet-4-20250514` is not read as one.
 */
function hasLargeWindowByDefault(model: string): boolean {
  const match = /claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?!\d)/i.exec(model);
  if (!match) return false;
  const [, family, major, minor = '0'] = match;
  if (/^(fable|mythos)$/i.test(family) || Number(major) >= 5) return true;
  return family.toLowerCase() === 'opus' && Number(major) === 4 && Number(minor) >= 7;
}

/**
 * How far a Claude Code session on this model gets before it is compacted. Where the model has 1M
 * of context by default, Claude Code compacts at 400K unless told otherwise. Elsewhere it is the
 * whole window: 1M for the `[1m]` variants, 200K for the rest.
 */
export function compactionWindowFor(model: string | undefined): number | null {
  if (!model) return null;
  if (hasLargeWindowByDefault(model)) return LARGE_COMPACTION_WINDOW;
  return /\[1m\]|1m-context|-1m\b/i.test(model) ? LARGE_WINDOW : STANDARD_WINDOW;
}

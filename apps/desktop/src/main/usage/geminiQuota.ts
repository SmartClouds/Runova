import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { UsageEntry } from './shared';

// Gemini CLI never says how much of its quota is left. Google gives each sign-in a number of model
// requests a day that starts again at midnight Pacific time, so the phone's dashboard (E180) counts
// the requests in the logs since then and compares them with the quota of the sign-in in use.

const PACIFIC = 'America/Los_Angeles';
const HOUR_MS = 3_600_000;

const wallClock = new Intl.DateTimeFormat('en-US', {
  timeZone: PACIFIC,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

interface Wall {
  date: string;
  hour: number;
  minute: number;
  second: number;
}

function wallAt(at: number): Wall {
  const parts: Record<string, string> = {};
  for (const part of wallClock.formatToParts(new Date(at))) parts[part.type] = part.value;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

/** The last midnight in California, when Google's daily quotas started again. */
export function pacificDayStart(now: number): number {
  const wall = wallAt(now);
  const guess =
    now -
    ((wall.hour * 60 + wall.minute) * 60 + wall.second) * 1000 -
    (((now % 1000) + 1000) % 1000);
  // On the two days a year the clocks move, the wall clock is an hour off the time gone by.
  for (const shift of [0, HOUR_MS, -HOUR_MS]) {
    const there = wallAt(guess + shift);
    if (there.date === wall.date && there.hour === 0 && there.minute === 0 && there.second === 0) {
      return guess + shift;
    }
  }
  return guess;
}

/** The next midnight in California, when Google's daily quotas start again. */
export function nextPacificMidnight(now: number): number {
  // Thirty hours on from a midnight is always the next day, whatever the clocks did.
  return pacificDayStart(pacificDayStart(now) + 30 * HOUR_MS);
}

/** Model requests and tokens since the daily quota last started again. */
export interface GeminiQuotaDay {
  requests: number;
  tokens: number;
  /** ISO time of that midnight. */
  since: string;
}

/** Each answer in the Gemini CLI logs is one model request. */
export function geminiQuotaDay(entries: UsageEntry[], now: number): GeminiQuotaDay {
  const since = pacificDayStart(now);
  let requests = 0;
  let tokens = 0;
  for (const entry of entries) {
    const at = entry.at.getTime();
    if (at < since || at > now) continue;
    requests += 1;
    tokens += entry.tokens.total;
  }
  return { requests, tokens, since: new Date(since).toISOString() };
}

/** The sign-in Gemini CLI is set to, from its settings: `oauth-personal`, `gemini-api-key`, ... */
export function geminiAuthOf(settings: unknown): string | null {
  if (!settings || typeof settings !== 'object') return null;
  const record = settings as {
    security?: { auth?: { selectedType?: unknown } };
    selectedAuthType?: unknown;
  };
  const selected = record.security?.auth?.selectedType ?? record.selectedAuthType;
  return typeof selected === 'string' && selected ? selected : null;
}

function geminiHomes(): string[] {
  const homes: string[] = [];
  if (process.env.GEMINI_HOME) homes.push(process.env.GEMINI_HOME);
  homes.push(join(homedir(), '.gemini'));
  return homes;
}

/** Reads only the sign-in type. The file can hold keys, and nothing else of it is kept. */
export async function readGeminiAuth(homes: string[] = geminiHomes()): Promise<string | null> {
  for (const home of homes) {
    let text: string;
    try {
      text = await readFile(join(home, 'settings.json'), 'utf-8');
    } catch {
      continue;
    }
    try {
      const auth = geminiAuthOf(JSON.parse(text) as unknown);
      if (auth) return auth;
    } catch {
      /* a broken settings file says nothing about the sign-in */
    }
  }
  return null;
}

/** The daily requests Google gives a sign-in, and what the phone should say about that number. */
export function geminiQuotaFor(auth: string | null): { limit: number | null; note: string } {
  switch (auth) {
    case 'oauth-personal':
      return {
        limit: 1_000,
        note: 'Estimated against the 1,000 requests a day of a free Google sign-in. AI Pro allows 1,500 and AI Ultra 2,000.',
      };
    case 'gemini-api-key':
      return {
        limit: 250,
        note: "Estimated against the 250 requests a day of a free Gemini API key. A paid key's limit depends on its Cloud project.",
      };
    case 'vertex-ai':
      return { limit: null, note: 'Vertex AI sets its own quota, so only the requests show.' };
    default:
      return {
        limit: null,
        note: "Gemini CLI doesn't report its limit, so only the requests show.",
      };
  }
}

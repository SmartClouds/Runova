import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  geminiAuthOf,
  geminiQuotaDay,
  geminiQuotaFor,
  nextPacificMidnight,
  pacificDayStart,
  readGeminiAuth,
} from './geminiQuota';
import type { UsageEntry } from './shared';

const tokens = (total: number) => ({ input: total, output: 0, cacheRead: 0, cacheWrite: 0, total });
const entry = (iso: string, total = 100): UsageEntry => ({
  at: new Date(iso),
  model: 'gemini-2.5-pro',
  tokens: tokens(total),
});

describe('the Pacific day Google counts Gemini quotas by (E180)', () => {
  it('starts at midnight Pacific, which is 08:00 UTC in winter', () => {
    const now = Date.parse('2026-12-21T15:30:00Z');
    expect(new Date(pacificDayStart(now)).toISOString()).toBe('2026-12-21T08:00:00.000Z');
    expect(new Date(nextPacificMidnight(now)).toISOString()).toBe('2026-12-22T08:00:00.000Z');
  });

  it('belongs to the day before until 08:00 UTC', () => {
    const now = Date.parse('2026-12-21T07:59:00Z');
    expect(new Date(pacificDayStart(now)).toISOString()).toBe('2026-12-20T08:00:00.000Z');
  });

  it('starts at 07:00 UTC in summer', () => {
    const now = Date.parse('2026-07-04T12:00:00Z');
    expect(new Date(pacificDayStart(now)).toISOString()).toBe('2026-07-04T07:00:00.000Z');
    expect(new Date(nextPacificMidnight(now)).toISOString()).toBe('2026-07-05T07:00:00.000Z');
  });

  it('keeps a day of 23 hours whole when the clocks go forward', () => {
    // 8 March 2026: Pacific clocks jump from 02:00 to 03:00, so the day is 23 hours long.
    const now = Date.parse('2026-03-08T20:00:00Z');
    expect(new Date(pacificDayStart(now)).toISOString()).toBe('2026-03-08T08:00:00.000Z');
    expect(new Date(nextPacificMidnight(now)).toISOString()).toBe('2026-03-09T07:00:00.000Z');
  });

  it('keeps a day of 25 hours whole when the clocks go back', () => {
    const now = Date.parse('2026-11-01T22:00:00Z');
    expect(new Date(pacificDayStart(now)).toISOString()).toBe('2026-11-01T07:00:00.000Z');
    expect(new Date(nextPacificMidnight(now)).toISOString()).toBe('2026-11-02T08:00:00.000Z');
  });
});

describe('what Gemini CLI asked for since its quota last reset', () => {
  it('counts each answer since midnight Pacific as one request, with its tokens', () => {
    const now = Date.parse('2026-12-21T15:30:00Z');
    const day = geminiQuotaDay(
      [
        entry('2026-12-21T07:59:59Z', 5_000),
        entry('2026-12-21T08:00:00Z', 1_000),
        entry('2026-12-21T09:15:00Z', 2_500),
        entry('2026-12-21T15:29:00Z', 500),
      ],
      now,
    );
    expect(day).toEqual({ requests: 3, tokens: 4_000, since: '2026-12-21T08:00:00.000Z' });
  });

  it('is zero on a fresh day', () => {
    const day = geminiQuotaDay([entry('2026-12-20T12:00:00Z')], Date.parse('2026-12-21T09:00:00Z'));
    expect(day.requests).toBe(0);
    expect(day.tokens).toBe(0);
  });
});

describe('the sign-in Gemini CLI uses', () => {
  it('is read from security.auth.selectedType', () => {
    expect(geminiAuthOf({ security: { auth: { selectedType: 'oauth-personal' } } })).toBe(
      'oauth-personal',
    );
  });

  it('falls back to the older selectedAuthType', () => {
    expect(geminiAuthOf({ selectedAuthType: 'gemini-api-key' })).toBe('gemini-api-key');
  });

  it('is unknown for anything else', () => {
    expect(geminiAuthOf(null)).toBeNull();
    expect(geminiAuthOf({ security: { auth: { selectedType: 42 } } })).toBeNull();
    expect(geminiAuthOf('oauth-personal')).toBeNull();
  });

  describe('read from the settings file', () => {
    let dir: string | null = null;
    afterEach(() => {
      if (dir) rmSync(dir, { recursive: true, force: true });
      dir = null;
    });

    it('takes the selected type and nothing else', async () => {
      dir = mkdtempSync(join(tmpdir(), 'runova-gemini-'));
      writeFileSync(
        join(dir, 'settings.json'),
        JSON.stringify({ security: { auth: { selectedType: 'vertex-ai' } }, apiKey: 'secret' }),
      );
      expect(await readGeminiAuth([dir])).toBe('vertex-ai');
    });

    it('is unknown when there is no file or it does not parse', async () => {
      dir = mkdtempSync(join(tmpdir(), 'runova-gemini-'));
      expect(await readGeminiAuth([dir])).toBeNull();
      writeFileSync(join(dir, 'settings.json'), '{ not json');
      expect(await readGeminiAuth([dir])).toBeNull();
    });
  });
});

describe('the daily quota of each sign-in', () => {
  it('is 1,000 requests for a free Google sign-in and 250 for a free API key', () => {
    expect(geminiQuotaFor('oauth-personal')).toMatchObject({ limit: 1_000 });
    expect(geminiQuotaFor('gemini-api-key')).toMatchObject({ limit: 250 });
  });

  it('says which quota it assumed', () => {
    expect(geminiQuotaFor('oauth-personal').note).toBe(
      'Estimated against the 1,000 requests a day of a free Google sign-in. AI Pro allows 1,500 and AI Ultra 2,000.',
    );
    expect(geminiQuotaFor('gemini-api-key').note).toBe(
      "Estimated against the 250 requests a day of a free Gemini API key. A paid key's limit depends on its Cloud project.",
    );
  });

  it('is unknown for Vertex AI and anything unrecognised, which only count requests', () => {
    expect(geminiQuotaFor('vertex-ai')).toEqual({
      limit: null,
      note: 'Vertex AI sets its own quota, so only the requests show.',
    });
    expect(geminiQuotaFor(null)).toEqual({
      limit: null,
      note: "Gemini CLI doesn't report its limit, so only the requests show.",
    });
  });
});

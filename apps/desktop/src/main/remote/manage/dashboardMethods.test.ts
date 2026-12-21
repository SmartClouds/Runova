import { emptyUsageTokens, type ProviderUsage } from '@runova/core';
import type { ManageDashboardInfo, ManageDashboardLive } from '@runova/protocol';
import { describe, expect, it } from 'vitest';
import type { SystemStatsSample } from '../../../shared/apiTypes';
import { dashboardMethods, type ManageDashboardDeps, osOf } from './dashboardMethods';

const context = { phone: { key: 'k', name: 'Runova app', scopes: ['core' as const] } };

const sample: SystemStatsSample = {
  timestamp: 1,
  cpuModel: 'AMD Ryzen 9 7950X',
  cpuCoreCount: 4,
  cpuArch: 'x64',
  cpuTempC: 61,
  cpuThermalState: null,
  cpuPercent: 37.5,
  cpuCorePercents: [10, 20, 50, 70],
  memPercent: 50,
  memUsedBytes: 8,
  memTotalBytes: 16,
  memTempC: null,
  disks: [{ id: 'C:', label: 'C:', readBytesPerSec: 100, writeBytesPerSec: 200, tempC: 40 }],
  gpus: [
    { id: '0', label: 'RTX 4090', percent: 12, memUsedBytes: 2, memTotalBytes: 24, tempC: 55 },
  ],
  netRxBytesPerSec: 1000,
  netTxBytesPerSec: 2000,
  pings: [{ host: '1.1.1.1', alive: true, latencyMs: 12 }],
};

/** 15:30 UTC on 21 December, 07:30 in California, whose day began at 08:00 UTC. */
const NOW = Date.parse('2026-12-21T15:30:00Z');
const HOUR_MS = 3_600_000;

function period(total: number, costUsd: number | null) {
  return { tokens: { ...emptyUsageTokens(), total }, costUsd };
}

function usage(providerId: string, change: Partial<ProviderUsage> = {}): ProviderUsage {
  return {
    providerId,
    status: 'ok',
    today: period(100, 1),
    last7d: period(700, 7),
    last30d: period(3000, 30),
    currency: 'USD',
    updatedAt: '2026-12-21T10:00:00.000Z',
    series: [1, 2, 3],
    ...change,
  } as ProviderUsage;
}

function deps(change: Partial<ManageDashboardDeps> = {}): ManageDashboardDeps {
  return {
    system: async () => sample,
    usage: async () => [usage('claude-code')],
    interfaces: () => [
      { name: 'Ethernet', address: '192.168.1.20' },
      { name: 'Wi-Fi', address: '169.254.10.2' },
    ],
    ipGeo: async () => ({ ip: '203.0.113.7', country: 'Germany', countryCode: 'DE' }),
    computer: () => ({
      hostname: 'studio-pc',
      platform: 'win32',
      release: '10.0.26300',
      arch: 'x64',
      uptimeSeconds: 93_600,
      cpuModel: 'AMD Ryzen 9 7950X',
      cpuCoreCount: 32,
      memTotalBytes: 64,
    }),
    agents: () => [
      { cliId: 'claude', status: 'working' },
      { cliId: 'codex', status: 'needs-input' },
      { cliId: 'codex', status: 'exited' },
    ],
    geminiAuth: async () => null,
    now: () => NOW,
    ...change,
  };
}

async function live(input = deps()): Promise<ManageDashboardLive> {
  return (await dashboardMethods(input)['dashboard.live'](
    undefined,
    context,
  )) as ManageDashboardLive;
}

async function info(input = deps()): Promise<ManageDashboardInfo> {
  return (await dashboardMethods(input)['dashboard.info'](
    undefined,
    context,
  )) as ManageDashboardInfo;
}

describe('dashboard.live', () => {
  it('sends the shared sample the desktop dashboard draws', async () => {
    const result = await live();

    expect(result).toEqual({
      cpuPercent: 37.5,
      cpuCorePercents: [10, 20, 50, 70],
      cpuTempC: 61,
      memPercent: 50,
      memUsedBytes: 8,
      memTotalBytes: 16,
      netRxBytesPerSec: 1000,
      netTxBytesPerSec: 2000,
      gpus: [{ label: 'RTX 4090', percent: 12, memUsedBytes: 2, memTotalBytes: 24, tempC: 55 }],
      disks: [{ label: 'C:', readBytesPerSec: 100, writeBytesPerSec: 200, tempC: 40 }],
      pings: [{ host: '1.1.1.1', alive: true, latencyMs: 12 }],
    });
  });
});

describe('dashboard.info', () => {
  it('says which computer this is and how long it has been up', async () => {
    const result = await info();

    expect(result.computer).toEqual({
      hostname: 'studio-pc',
      platform: 'windows',
      osName: 'Windows 11',
      osVersion: '10.0.26300',
      arch: 'x64',
      uptimeSeconds: 93_600,
      cpuModel: 'AMD Ryzen 9 7950X',
      cpuCoreCount: 32,
      memTotalBytes: 64,
    });
  });

  it('sends the local addresses without the self-assigned ones, and the public one', async () => {
    const result = await info();

    expect(result.network).toEqual({
      addresses: [{ name: 'Ethernet', address: '192.168.1.20' }],
      publicIp: '203.0.113.7',
      country: 'Germany',
      countryCode: 'DE',
    });
  });

  it('still answers when the public address cannot be looked up', async () => {
    const result = await info(
      deps({
        ipGeo: async () => {
          throw new Error('offline');
        },
      }),
    );

    expect(result.network).toMatchObject({ publicIp: null, country: null, countryCode: null });
    expect(result.computer.hostname).toBe('studio-pc');
  });

  it('treats an empty lookup as no public address', async () => {
    const result = await info(
      deps({ ipGeo: async () => ({ ip: '', country: '', countryCode: '' }) }),
    );

    expect(result.network).toMatchObject({ publicIp: null, country: null, countryCode: null });
  });

  it('adds up tokens and cost over the providers that answered, busiest this week first', async () => {
    const result = await info(
      deps({
        usage: async () => [
          usage('claude-code'),
          usage('codex', {
            today: period(50, null),
            last7d: period(900, null),
            last30d: period(1000, null),
          }),
          usage('cursor', { status: 'error', today: period(999_999, 999) }),
        ],
      }),
    );

    expect(result.tokens).toMatchObject({
      todayTokens: 150,
      weekTokens: 1600,
      monthTokens: 4000,
      todayUsd: 1,
      weekUsd: 7,
      monthUsd: 30,
    });
    expect(result.tokens.providers.map((one) => one.providerId)).toEqual(['codex', 'claude-code']);
    expect(result.tokens.providers[1]).toMatchObject({
      name: 'Claude Code',
      todayTokens: 100,
      weekTokens: 700,
      monthTokens: 3000,
      todayUsd: 1,
    });
    expect(result.tokens.providers[1].accentColor).toMatch(/^#[0-9a-fA-F]{6}$/);
  });

  it('says nothing about cost when no provider could price its calls', async () => {
    const result = await info(
      deps({
        usage: async () => [
          usage('codex', {
            today: period(5, null),
            last7d: period(5, null),
            last30d: period(5, null),
          }),
        ],
      }),
    );

    expect(result.tokens).toMatchObject({ todayUsd: null, weekUsd: null, monthUsd: null });
  });

  it('lines the daily series up from today backwards, 14 days at most', async () => {
    const long = Array.from({ length: 30 }, (_, day) => day);
    const result = await info(
      deps({
        usage: async () => [
          usage('claude-code', { series: long }),
          usage('codex', { series: [100, 200] }),
        ],
      }),
    );

    expect(result.tokens.series).toHaveLength(14);
    expect(result.tokens.series.at(-1)).toBe(29 + 200);
    expect(result.tokens.series.at(-2)).toBe(28 + 100);
    expect(result.tokens.series[0]).toBe(16);
  });

  it('counts the agents that work and the ones that wait', async () => {
    const result = await info();

    expect(result.agents).toEqual({ working: 1, waiting: 1 });
  });

  it('still answers when the usage cannot be read', async () => {
    const result = await info(
      deps({
        usage: async () => {
          throw new Error('broken');
        },
      }),
    );

    expect(result.tokens).toMatchObject({ todayTokens: 0, providers: [], series: [] });
  });
});

describe('osOf', () => {
  it('names Windows 11 by its build', () => {
    expect(osOf('win32', '10.0.22631')).toEqual({ platform: 'windows', osName: 'Windows 11' });
    expect(osOf('win32', '10.0.19045')).toEqual({ platform: 'windows', osName: 'Windows 10' });
  });

  it('names macOS from its Darwin version', () => {
    expect(osOf('darwin', '24.1.0')).toEqual({ platform: 'macos', osName: 'macOS 15' });
    expect(osOf('darwin', '19.6.0')).toEqual({ platform: 'macos', osName: 'macOS' });
  });

  it('names Linux and anything else as it is', () => {
    expect(osOf('linux', '6.8.0')).toEqual({ platform: 'linux', osName: 'Linux' });
    expect(osOf('freebsd', '14.0')).toEqual({ platform: 'freebsd', osName: 'freebsd' });
  });
});

describe('dashboard.info limits (E180)', () => {
  const claudeLive = usage('claude-code', {
    today: period(1_200_000, 4),
    last7d: period(8_400_000, 20),
    subscription: {
      mode: 'subscription',
      plan: { id: 'max_5x', label: 'Max 5x' },
      source: 'account',
      windows: [
        {
          key: 'session',
          label: 'Session (5h)',
          percent: 62,
          resetAt: new Date(NOW + 3 * HOUR_MS).toISOString(),
        },
        { key: 'week', label: 'Weekly', percent: 18, resetAt: null },
      ],
    },
  });

  it("sends each CLI's windows with the time left until each resets, measured here", async () => {
    const result = await info(deps({ usage: async () => [claudeLive] }));

    expect(result.limits).toEqual([
      {
        providerId: 'claude-code',
        name: 'Claude Code',
        accentColor: expect.stringMatching(/^#/),
        plan: 'Max 5x',
        state: 'ok',
        problem: null,
        todayTokens: 1_200_000,
        weekTokens: 8_400_000,
        windows: [
          {
            label: 'Session (5h)',
            percent: 62,
            resetInMs: 3 * HOUR_MS,
            used: null,
            limit: null,
            unit: null,
          },
          { label: 'Weekly', percent: 18, resetInMs: null, used: null, limit: null, unit: null },
        ],
      },
    ]);
  });

  it('keeps Claude Code, Codex, Cursor and Gemini CLI in that order, whatever spent most', async () => {
    const result = await info(
      deps({
        geminiAuth: async () => 'oauth-personal',
        usage: async () => [
          usage('gemini-cli', {
            quotaDay: { requests: 1, tokens: 1, since: '2026-12-21T08:00:00.000Z' },
          }),
          usage('cursor', {
            subscription: {
              mode: 'subscription',
              plan: { id: 'pro', label: 'Pro' },
              source: 'account',
              windows: [{ key: 'month', label: 'Monthly', percent: 40, resetAt: null }],
            },
          }),
          usage('codex', {
            last7d: period(99_000_000, 1),
            subscription: {
              mode: 'subscription',
              plan: { id: 'plus', label: 'Plus' },
              source: 'account',
              windows: [{ key: 'session', label: 'Session (5h)', percent: 5, resetAt: null }],
            },
          }),
          claudeLive,
          usage('openai'),
        ],
      }),
    );

    expect(result.limits?.map((one) => one.providerId)).toEqual([
      'claude-code',
      'codex',
      'cursor',
      'gemini-cli',
    ]);
  });

  it('marks an estimate from the logs and sends the tokens it counted', async () => {
    const result = await info(
      deps({
        usage: async () => [
          usage('claude-code', {
            subscription: {
              mode: 'subscription',
              plan: { id: 'pro', label: 'Pro' },
              source: 'estimate',
              estimateReason: 'account unreachable',
              windows: [
                {
                  key: 'session',
                  label: 'Session (5h)',
                  percent: 30,
                  resetAt: new Date(NOW + HOUR_MS).toISOString(),
                  usedTokens: 2_500_000,
                },
              ],
            },
          }),
        ],
      }),
    );

    expect(result.limits?.[0]).toMatchObject({
      state: 'estimate',
      problem: 'account unreachable',
      windows: [{ percent: 30, resetInMs: HOUR_MS, used: 2_500_000, unit: 'tokens' }],
    });
  });

  it('says why when the limits could not be read', async () => {
    const result = await info(
      deps({
        usage: async () => [
          usage('claude-code', { limitsError: 'Claude Code sign-in has expired.' }),
        ],
      }),
    );

    expect(result.limits?.[0]).toMatchObject({
      state: 'unavailable',
      problem: 'Claude Code sign-in has expired.',
      windows: [],
    });
  });

  it('says a sign-in paid per token has no plan limits', async () => {
    const result = await info(
      deps({
        usage: async () => [
          usage('codex', {
            subscription: { mode: 'api', plan: null, source: 'account', windows: [] },
          }),
        ],
      }),
    );

    expect(result.limits?.[0]).toMatchObject({
      providerId: 'codex',
      state: 'ok',
      problem: 'Paid per token, so there are no plan limits.',
      windows: [],
      todayTokens: 100,
    });
  });

  it('leaves out a CLI the computer has never used', async () => {
    const result = await info(
      deps({
        usage: async () => [
          usage('cursor', {
            today: period(0, 0),
            last7d: period(0, 0),
            last30d: period(0, 0),
          }),
          usage('codex', { status: 'connect' }),
        ],
      }),
    );

    expect(result.limits).toEqual([]);
  });

  it("estimates Gemini CLI against its sign-in's daily quota, reset at midnight Pacific", async () => {
    const result = await info(
      deps({
        geminiAuth: async () => 'oauth-personal',
        usage: async () => [
          usage('gemini-cli', {
            quotaDay: { requests: 312, tokens: 4_100_000, since: '2026-12-21T08:00:00.000Z' },
          }),
        ],
      }),
    );

    expect(result.limits).toEqual([
      {
        providerId: 'gemini-cli',
        name: 'Gemini CLI',
        accentColor: expect.stringMatching(/^#/),
        plan: 'Google sign-in',
        state: 'estimate',
        problem:
          'Estimated against the 1,000 requests a day of a free Google sign-in. AI Pro allows 1,500 and AI Ultra 2,000.',
        todayTokens: 100,
        weekTokens: 700,
        windows: [
          {
            label: 'Today',
            percent: 31.2,
            // Midnight Pacific is 08:00 UTC on the 22nd, 16 and a half hours away.
            resetInMs: 16.5 * HOUR_MS,
            used: 312,
            limit: 1_000,
            unit: 'requests',
          },
        ],
      },
    ]);
  });

  it('sends Gemini CLI requests alone when its quota is not known', async () => {
    const result = await info(
      deps({
        geminiAuth: async () => 'vertex-ai',
        usage: async () => [
          usage('gemini-cli', {
            quotaDay: { requests: 40, tokens: 1, since: '2026-12-21T08:00:00.000Z' },
          }),
        ],
      }),
    );

    expect(result.limits?.[0]).toMatchObject({
      plan: 'Vertex AI',
      state: 'estimate',
      problem: 'Vertex AI sets its own quota, so only the requests show.',
      windows: [{ label: 'Today', percent: null, used: 40, limit: null, unit: 'requests' }],
    });
  });

  it("starts Gemini CLI's count again once midnight Pacific has passed", async () => {
    const result = await info(
      deps({
        geminiAuth: async () => 'gemini-api-key',
        usage: async () => [
          usage('gemini-cli', {
            quotaDay: { requests: 249, tokens: 1, since: '2026-12-20T08:00:00.000Z' },
          }),
        ],
      }),
    );

    expect(result.limits?.[0]).toMatchObject({
      plan: 'API key',
      windows: [{ percent: 0, used: 0, limit: 250 }],
    });
  });

  it('still answers when the Gemini settings cannot be read', async () => {
    const result = await info(
      deps({
        geminiAuth: async () => {
          throw new Error('locked');
        },
        usage: async () => [
          usage('gemini-cli', {
            quotaDay: { requests: 2, tokens: 1, since: '2026-12-21T08:00:00.000Z' },
          }),
        ],
      }),
    );

    expect(result.limits?.[0]).toMatchObject({ plan: null, windows: [{ used: 2, percent: null }] });
  });

  it('sends no limits when the usage cannot be read', async () => {
    const result = await info(
      deps({
        usage: async () => {
          throw new Error('broken');
        },
      }),
    );

    expect(result.limits).toEqual([]);
  });
});

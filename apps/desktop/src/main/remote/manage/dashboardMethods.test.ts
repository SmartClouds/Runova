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

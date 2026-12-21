import {
  buildLimitChips,
  getUsageProvider,
  type LimitChip,
  type ProviderUsage,
} from '@runova/core';
import type {
  ManageDashboardInfo,
  ManageDashboardLimit,
  ManageDashboardLive,
  ManageDashboardTokens,
} from '@runova/protocol';
import type { IpGeoInfo, SystemStatsSample } from '../../../shared/apiTypes';
import { geminiQuotaFor, nextPacificMidnight, pacificDayStart } from '../../usage/geminiQuota';
import type { ManageMethods } from './session';
import { agentsOf } from './statusMethods';

/** The computer as Node sees it, read when the phone asks so the uptime is current. */
export interface DashboardComputer {
  hostname: string;
  /** `process.platform`. */
  platform: string;
  /** `os.release()`: the Windows build or the Darwin or Linux kernel. */
  release: string;
  arch: string;
  uptimeSeconds: number;
  cpuModel: string;
  cpuCoreCount: number;
  memTotalBytes: number;
}

/** What the dashboard methods need from the rest of the app (E179). */
export interface ManageDashboardDeps {
  /** The shared sample, so a phone and the desktop's own dashboard cost one reading. */
  system(): Promise<SystemStatsSample>;
  usage(): Promise<ProviderUsage[]>;
  interfaces(): { name: string; address: string }[];
  /** The cached lookup the status bar uses, so a phone asks the outside service nothing new. */
  ipGeo(): Promise<IpGeoInfo>;
  computer(): DashboardComputer;
  agents(): { cliId: string | undefined; status: string | null }[];
  /** The sign-in Gemini CLI is set to, which says how big its daily quota is (E180). */
  geminiAuth(): Promise<string | null>;
  now(): number;
}

/** As many days as the phone's token chart has room for. */
const SERIES_DAYS = 14;
/** Windows 11 kept the 10.0 version and only moved the build on. */
const FIRST_WINDOWS_11_BUILD = 22_000;

/** The system's name the way people say it, and the platform the phone names its icons by. */
export function osOf(platform: string, release: string): { platform: string; osName: string } {
  if (platform === 'win32') {
    const build = Number(release.split('.')[2]);
    return {
      platform: 'windows',
      osName: build >= FIRST_WINDOWS_11_BUILD ? 'Windows 11' : 'Windows 10',
    };
  }
  if (platform === 'darwin') {
    // Darwin 20 to 24 are macOS 11 to 15, and macOS jumped to 26 with Darwin 25.
    const darwin = Number(release.split('.')[0]);
    if (darwin >= 25) return { platform: 'macos', osName: `macOS ${darwin + 1}` };
    if (darwin >= 20) return { platform: 'macos', osName: `macOS ${darwin - 9}` };
    return { platform: 'macos', osName: 'macOS' };
  }
  if (platform === 'linux') return { platform: 'linux', osName: 'Linux' };
  return { platform, osName: platform };
}

/** 169.254 is what an adapter gives itself with no network, which nobody can reach. */
function reachable(address: string): boolean {
  return !address.startsWith('169.254.');
}

/** Adds daily series up from their last day, since each source keeps a different number of days. */
function sumFromEnd(series: number[][], days: number): number[] {
  const length = Math.min(days, Math.max(0, ...series.map((one) => one.length)));
  const out = new Array<number>(length).fill(0);
  for (const one of series) {
    for (let back = 0; back < length && back < one.length; back++) {
      out[length - 1 - back] += one[one.length - 1 - back] ?? 0;
    }
  }
  return out;
}

function addCost(total: number | null, cost: number | null): number | null {
  if (cost == null) return total;
  return (total ?? 0) + cost;
}

function tokensOf(usage: ProviderUsage[]): ManageDashboardTokens {
  const answered = usage.filter((one) => one.status === 'ok');
  let todayUsd: number | null = null;
  let weekUsd: number | null = null;
  let monthUsd: number | null = null;
  for (const one of answered) {
    todayUsd = addCost(todayUsd, one.today.costUsd);
    weekUsd = addCost(weekUsd, one.last7d.costUsd);
    monthUsd = addCost(monthUsd, one.last30d.costUsd);
  }
  const providers = answered
    .map((one) => {
      const provider = getUsageProvider(one.providerId);
      return {
        providerId: one.providerId,
        name: provider?.name ?? one.providerId,
        accentColor: provider?.accentColor ?? '#00994d',
        todayTokens: one.today.tokens.total,
        weekTokens: one.last7d.tokens.total,
        monthTokens: one.last30d.tokens.total,
        todayUsd: one.today.costUsd,
      };
    })
    .sort((a, b) => b.weekTokens - a.weekTokens);
  const sum = (pick: (one: (typeof providers)[number]) => number) =>
    providers.reduce((total, one) => total + pick(one), 0);
  return {
    todayTokens: sum((one) => one.todayTokens),
    weekTokens: sum((one) => one.weekTokens),
    monthTokens: sum((one) => one.monthTokens),
    todayUsd,
    weekUsd,
    monthUsd,
    series: sumFromEnd(
      answered.map((one) => one.series ?? []),
      SERIES_DAYS,
    ),
    providers,
  };
}

/** The coding CLIs the dashboard shows limits for, in the order it shows them. */
const LIMIT_CLIS = ['claude-code', 'codex', 'cursor', 'gemini-cli'] as const;
const DEFAULT_ACCENT = '#00994d';
const GEMINI_PLANS: Record<string, string> = {
  'oauth-personal': 'Google sign-in',
  'gemini-api-key': 'API key',
  'vertex-ai': 'Vertex AI',
};

function spent(usage: ProviderUsage): Pick<ManageDashboardLimit, 'todayTokens' | 'weekTokens'> {
  return { todayTokens: usage.today.tokens.total, weekTokens: usage.last7d.tokens.total };
}

function named(
  providerId: string,
): Pick<ManageDashboardLimit, 'providerId' | 'name' | 'accentColor'> {
  const provider = getUsageProvider(providerId);
  return {
    providerId,
    name: provider?.name ?? providerId,
    accentColor: provider?.accentColor ?? DEFAULT_ACCENT,
  };
}

/** A limit the status bar draws, with the time to its reset measured on this computer. */
function limitOfChip(chip: LimitChip, usage: ProviderUsage, now: number): ManageDashboardLimit {
  return {
    ...named(chip.providerId),
    plan: chip.plan,
    state: chip.state,
    problem: chip.problem,
    ...spent(usage),
    windows: chip.windows.map((window) => ({
      label: window.label,
      percent: window.percent,
      resetInMs: window.resetAt ? Date.parse(window.resetAt) - now : null,
      used: window.usedTokens ?? null,
      limit: null,
      unit: window.usedTokens != null ? ('tokens' as const) : null,
    })),
  };
}

/** Gemini CLI reports no limit, so its requests today go against the quota of its sign-in. */
function geminiLimit(usage: ProviderUsage, auth: string | null, now: number): ManageDashboardLimit {
  const { limit, note } = geminiQuotaFor(auth);
  // A count from before the last midnight in California belongs to a quota that started again.
  const day = usage.quotaDay;
  const requests = day && Date.parse(day.since) >= pacificDayStart(now) ? day.requests : 0;
  return {
    ...named('gemini-cli'),
    plan: auth ? (GEMINI_PLANS[auth] ?? null) : null,
    state: 'estimate',
    problem: note,
    ...spent(usage),
    windows: [
      {
        label: 'Today',
        percent: limit ? Math.min(100, Math.round((requests / limit) * 1000) / 10) : null,
        resetInMs: nextPacificMidnight(now) - now,
        used: requests,
        limit,
        unit: 'requests',
      },
    ],
  };
}

function limitsOf(
  usage: ProviderUsage[],
  geminiAuth: string | null,
  now: number,
): ManageDashboardLimit[] {
  // Every window goes to the phone, whichever the status bar is set to show.
  const chips = buildLimitChips(usage, undefined);
  const limits: ManageDashboardLimit[] = [];
  for (const providerId of LIMIT_CLIS) {
    const one = usage.find((u) => u.providerId === providerId);
    if (!one) continue;
    const used = one.status === 'ok' && one.last30d.tokens.total > 0;
    if (providerId === 'gemini-cli') {
      if (one.status === 'ok' && (used || geminiAuth || (one.quotaDay?.requests ?? 0) > 0)) {
        limits.push(geminiLimit(one, geminiAuth, now));
      }
      continue;
    }
    const chip = chips.find((c) => c.providerId === providerId);
    if (chip) {
      limits.push(limitOfChip(chip, one, now));
    } else if (used) {
      const paidPerToken = one.subscription?.mode === 'api';
      limits.push({
        ...named(providerId),
        plan: one.subscription?.plan?.label ?? null,
        state: paidPerToken ? 'ok' : 'unavailable',
        problem: paidPerToken
          ? 'Paid per token, so there are no plan limits.'
          : 'No plan limits came back.',
        ...spent(one),
        windows: [],
      });
    }
  }
  return limits;
}

export function dashboardMethods(deps: ManageDashboardDeps): ManageMethods['calls'] {
  return {
    'dashboard.live': async (): Promise<ManageDashboardLive> => {
      const sample = await deps.system();
      return {
        cpuPercent: sample.cpuPercent,
        cpuCorePercents: sample.cpuCorePercents,
        cpuTempC: sample.cpuTempC,
        memPercent: sample.memPercent,
        memUsedBytes: sample.memUsedBytes,
        memTotalBytes: sample.memTotalBytes,
        netRxBytesPerSec: sample.netRxBytesPerSec,
        netTxBytesPerSec: sample.netTxBytesPerSec,
        gpus: sample.gpus.map((gpu) => ({
          label: gpu.label,
          percent: gpu.percent,
          memUsedBytes: gpu.memUsedBytes,
          memTotalBytes: gpu.memTotalBytes,
          tempC: gpu.tempC,
        })),
        disks: sample.disks.map((disk) => ({
          label: disk.label,
          readBytesPerSec: disk.readBytesPerSec,
          writeBytesPerSec: disk.writeBytesPerSec,
          tempC: disk.tempC,
        })),
        pings: sample.pings.map((ping) => ({
          host: ping.host,
          alive: ping.alive,
          latencyMs: ping.latencyMs,
        })),
      };
    },
    'dashboard.info': async (): Promise<ManageDashboardInfo> => {
      const [geo, usage, geminiAuth] = await Promise.all([
        deps.ipGeo().catch(() => null),
        deps.usage().catch(() => [] as ProviderUsage[]),
        deps.geminiAuth().catch(() => null),
      ]);
      const computer = deps.computer();
      const { platform, osName } = osOf(computer.platform, computer.release);
      const { working, waiting } = agentsOf(deps.agents());
      return {
        computer: {
          hostname: computer.hostname,
          platform,
          osName,
          osVersion: computer.release,
          arch: computer.arch,
          uptimeSeconds: computer.uptimeSeconds,
          cpuModel: computer.cpuModel,
          cpuCoreCount: computer.cpuCoreCount,
          memTotalBytes: computer.memTotalBytes,
        },
        network: {
          addresses: deps.interfaces().filter((one) => reachable(one.address)),
          publicIp: geo?.ip || null,
          country: (geo?.ip && geo.country) || null,
          countryCode: (geo?.ip && geo.countryCode) || null,
        },
        tokens: tokensOf(usage),
        agents: { working, waiting },
        limits: limitsOf(usage, geminiAuth, deps.now()),
      };
    },
  };
}

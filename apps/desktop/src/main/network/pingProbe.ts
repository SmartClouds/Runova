import { execFile } from 'node:child_process';
import { BlockList, isIP } from 'node:net';
import { promisify } from 'node:util';
import type { PingIpVersion, PingMethod } from '@runova/core';
import type { PingResult } from '../../shared/apiTypes';
import {
  DEFAULT_PING_TARGETS_IPV4,
  DEFAULT_PING_TARGETS_IPV6,
  DEFAULT_PING_URL,
  DEFAULT_PING_URL_INTERVAL_SECONDS,
  MAX_PING_URL_INTERVAL_SECONDS,
  MAX_PING_URLS,
  MIN_PING_URL_INTERVAL_SECONDS,
} from '../../shared/pingDefaults';

export {
  DEFAULT_PING_TARGETS_IPV4,
  DEFAULT_PING_TARGETS_IPV6,
  DEFAULT_PING_URL,
  DEFAULT_PING_URL_INTERVAL_SECONDS,
  MAX_PING_URL_INTERVAL_SECONDS,
  MAX_PING_URLS,
  MIN_PING_URL_INTERVAL_SECONDS,
};

const execFileAsync = promisify(execFile);

const HTTP_TIMEOUT_MS = 3000;

/** A public host this close is rare. A VPN on this machine answering for it is not. */
const SUSPICIOUS_PING_MS = 1;
/** A URL this much slower than the ping means the ping never left the machine. */
const PING_URL_MISMATCH_MS = 5;

const LOCAL_ADDRESSES = new BlockList();
LOCAL_ADDRESSES.addSubnet('127.0.0.0', 8, 'ipv4');
LOCAL_ADDRESSES.addSubnet('10.0.0.0', 8, 'ipv4');
LOCAL_ADDRESSES.addSubnet('172.16.0.0', 12, 'ipv4');
LOCAL_ADDRESSES.addSubnet('192.168.0.0', 16, 'ipv4');
LOCAL_ADDRESSES.addSubnet('169.254.0.0', 16, 'ipv4');
LOCAL_ADDRESSES.addSubnet('100.64.0.0', 10, 'ipv4');
LOCAL_ADDRESSES.addAddress('::1', 'ipv6');
LOCAL_ADDRESSES.addSubnet('fc00::', 7, 'ipv6');
LOCAL_ADDRESSES.addSubnet('fe80::', 10, 'ipv6');

/** Hosts on this machine or its own network, where a 1 ms ping is real. */
function isLocalHost(host: string): boolean {
  const address = host.split('%')[0] ?? host;
  const family = isIP(address);
  if (family !== 0) return LOCAL_ADDRESSES.check(address, family === 6 ? 'ipv6' : 'ipv4');
  return !host.includes('.') || host.toLowerCase().endsWith('.local');
}

export function isPingMethod(value: unknown): value is PingMethod {
  return value === 'icmp' || value === 'http' || value === 'auto';
}

export function isPingIpVersion(value: unknown): value is PingIpVersion {
  return value === 'ipv4' || value === 'ipv6';
}

export function normalizePingUrlInterval(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_PING_URL_INTERVAL_SECONDS;
  }
  return Math.min(
    MAX_PING_URL_INTERVAL_SECONDS,
    Math.max(MIN_PING_URL_INTERVAL_SECONDS, Math.round(value)),
  );
}

/** Keeps only http(s) URLs, trimmed, deduped and capped. */
export function normalizePingUrls(value: unknown): string[] {
  if (!Array.isArray(value)) return [DEFAULT_PING_URL];
  const urls: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
    } catch {
      continue;
    }
    if (!urls.includes(trimmed)) urls.push(trimmed);
  }
  return urls.slice(0, MAX_PING_URLS);
}

export interface PingCommand {
  file: string;
  args: string[];
}

/**
 * Each platform's ping spells the reply timeout differently: Windows `-w` is
 * milliseconds, Linux `-W` is seconds and macOS `-W` is milliseconds, so the
 * Linux flags would give a Mac 2 ms to answer and every sample would fail.
 * macOS also has no `-6` and pings IPv6 through `ping6`, which has no reply
 * timeout flag (the exec timeout covers it). Without a family flag the OS picks
 * IPv4 for literal IPv4 addresses and most hostnames.
 */
export function pingCommand(
  host: string,
  ipVersion: PingIpVersion,
  platform: NodeJS.Platform,
): PingCommand {
  const ipv6 = ipVersion === 'ipv6';
  if (platform === 'win32') {
    return {
      file: 'ping',
      args: [...(ipv6 ? ['-6'] : []), '-n', '1', '-w', '1500', host],
    };
  }
  if (platform === 'darwin') {
    // Absolute paths, since an app opened from Finder may not have /sbin on PATH.
    return ipv6
      ? { file: '/sbin/ping6', args: ['-c', '1', host] }
      : { file: '/sbin/ping', args: ['-c', '1', '-W', '2000', host] };
  }
  return {
    file: 'ping',
    args: [...(ipv6 ? ['-6'] : []), '-c', '1', '-W', '2', host],
  };
}

/** Round trip in ms from one ping reply, or null when no reply came back. */
export function parsePingLatency(stdout: string, platform: NodeJS.Platform): number | null {
  const match =
    platform === 'win32' ? stdout.match(/time[=<](\d+)ms/i) : stdout.match(/time=([\d.]+)\s*ms/i);
  return match ? Math.round(Number(match[1])) : null;
}

export async function pingHost(
  host: string,
  ipVersion: PingIpVersion = 'ipv4',
  platform: NodeJS.Platform = process.platform,
): Promise<PingResult> {
  const { file, args } = pingCommand(host, ipVersion, platform);
  try {
    const { stdout } = await execFileAsync(file, args, { timeout: 3000 });
    const latencyMs = parsePingLatency(stdout, platform);
    if (latencyMs == null) return { host, latencyMs: null, alive: false };
    return { host, latencyMs, alive: true };
  } catch {
    return { host, latencyMs: null, alive: false };
  }
}

async function timedRequest(url: string, method: 'HEAD' | 'GET'): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  const started = performance.now();
  try {
    const response = await fetch(url, {
      method,
      redirect: 'manual',
      cache: 'no-store',
      signal: controller.signal,
    });
    const status = response.status;
    // Headers are in, which is all the timing needs. Drop the body.
    void response.body?.cancel().catch(() => undefined);
    if (status === 405 && method === 'HEAD') return -1;
    return Math.max(1, Math.round(performance.now() - started));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Any HTTP response proves the connection works, whatever the status code. */
export async function httpProbe(url: string): Promise<PingResult> {
  let latency = await timedRequest(url, 'HEAD');
  if (latency === -1) latency = await timedRequest(url, 'GET');
  if (latency == null || latency < 0) return { host: url, latencyMs: null, alive: false };
  return { host: url, latencyMs: latency, alive: true };
}

export interface PingSettings {
  pingTargets?: string[];
  pingIpVersion?: PingIpVersion;
  pingTargetsIpv6?: string[];
  pingMethod?: PingMethod;
  pingUrls?: string[];
  pingUrlIntervalSeconds?: number;
}

interface HttpCache {
  key: string;
  at: number;
  results: Promise<PingResult[]>;
  /** The newest finished replies, kept from the previous period while a refresh runs. */
  latest: PingResult[] | null;
}

let httpCache: HttpCache | null = null;

/**
 * Callers sample far more often than a URL should be requested (the status bar
 * and dashboard poll every couple of seconds), so replies are reused until the
 * chosen period has passed.
 */
function httpProbeThrottled(urls: string[], intervalSeconds: number): Promise<PingResult[]> {
  const key = urls.join(' ');
  const now = Date.now();
  if (httpCache && httpCache.key === key && now - httpCache.at < intervalSeconds * 1000) {
    return httpCache.results;
  }
  const results = Promise.all(urls.map((url) => httpProbe(url)));
  const entry: HttpCache = {
    key,
    at: now,
    results,
    latest: httpCache?.key === key ? httpCache.latest : null,
  };
  httpCache = entry;
  void results.then((finished) => {
    entry.latest = finished;
  });
  return results;
}

/** The last known URL replies while newer ones load. Only the first call waits. */
async function httpProbeInBackground(
  urls: string[],
  intervalSeconds: number,
): Promise<PingResult[]> {
  const results = httpProbeThrottled(urls, intervalSeconds);
  return httpCache?.latest ?? results;
}

function fastestReply(results: PingResult[]): number | null {
  const times = results.flatMap((result) =>
    result.alive && result.latencyMs != null ? [result.latencyMs] : [],
  );
  return times.length > 0 ? Math.min(...times) : null;
}

function cleanHosts(hosts: string[] | undefined): string[] {
  return (hosts ?? []).map((host) => host.trim()).filter(Boolean);
}

export async function probeAll(
  settings: PingSettings,
  fallbackHosts: string[] = [],
): Promise<PingResult[]> {
  const method = isPingMethod(settings.pingMethod) ? settings.pingMethod : 'icmp';
  const ipVersion = isPingIpVersion(settings.pingIpVersion) ? settings.pingIpVersion : 'ipv4';
  const hosts = cleanHosts(ipVersion === 'ipv6' ? settings.pingTargetsIpv6 : settings.pingTargets);
  const icmpHosts =
    hosts.length > 0 ? hosts : ipVersion === 'ipv6' ? DEFAULT_PING_TARGETS_IPV6 : fallbackHosts;
  const urls = normalizePingUrls(settings.pingUrls);
  const intervalSeconds = normalizePingUrlInterval(settings.pingUrlIntervalSeconds);

  if (method === 'http') return httpProbeThrottled(urls, intervalSeconds);

  const icmp = await Promise.all(icmpHosts.map((host) => pingHost(host, ipVersion)));
  if (method === 'icmp') return icmp;

  if (urls.length === 0) return icmp;

  // Auto: some VPNs answer pings on this machine, so every host looks 1 ms away.
  // A URL request has to cross the tunnel, so believe its time when they differ.
  const ping = fastestReply(icmp.filter((result) => !isLocalHost(result.host)));
  if (ping != null && ping <= SUSPICIOUS_PING_MS) {
    const http = await httpProbeInBackground(urls, intervalSeconds);
    const request = fastestReply(http);
    return request != null && request - ping >= PING_URL_MISMATCH_MS ? http : icmp;
  }

  // Otherwise only reach for HTTP when ping is blocked or unanswered.
  if (icmp.some((result) => result.alive)) return icmp;
  const http = await httpProbeThrottled(urls, intervalSeconds);
  return http.some((result) => result.alive) ? http : icmp;
}

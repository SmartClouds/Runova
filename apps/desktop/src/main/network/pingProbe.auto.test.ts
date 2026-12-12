import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const execFile = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile }));

import { probeAll } from './pingProbe';

type Callback = (error: Error | null, result?: { stdout: string; stderr: string }) => void;

/** Round trip the fake ping command reports per host. A host that is missing never answers. */
let pingMs: Record<string, number> = {};
/** How long the fake URL takes, or null when the request fails. */
let urlMs: number | null = 80;
let clock = 0;
let urlCount = 0;
const fetchMock = vi.fn();

/** The probe caches replies per URL list, so every test asks for its own URL. */
function freshUrl(): string {
  urlCount += 1;
  return `https://probe-${urlCount}.test/generate_204`;
}

beforeEach(() => {
  pingMs = {};
  urlMs = 80;
  clock = 0;
  execFile.mockReset();
  execFile.mockImplementation(
    (_file: string, args: string[], _options: unknown, callback: Callback) => {
      const ms = pingMs[args.at(-1) ?? ''];
      if (ms == null) callback(new Error('Command failed'));
      else callback(null, { stdout: `Reply: bytes=32 time=${ms}ms TTL=57`, stderr: '' });
    },
  );
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => {
    if (urlMs == null) throw new TypeError('fetch failed');
    clock += urlMs;
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('probeAll on Auto when the ping looks too fast', () => {
  it('shows the URL time when a VPN answers the ping in 1 ms', async () => {
    pingMs = { '1.1.1.1': 1 };
    const url = freshUrl();
    expect(
      await probeAll({ pingMethod: 'auto', pingTargets: ['1.1.1.1'], pingUrls: [url] }),
    ).toEqual([{ host: url, latencyMs: 80, alive: true }]);
  });

  it('does the same for IPv6 hosts and a 0 ms reply', async () => {
    const host = '2606:4700:4700::1111';
    pingMs = { [host]: 0 };
    const url = freshUrl();
    const results = await probeAll({
      pingMethod: 'auto',
      pingIpVersion: 'ipv6',
      pingTargetsIpv6: [host],
      pingUrls: [url],
    });
    expect(results).toEqual([{ host: url, latencyMs: 80, alive: true }]);
  });

  it('keeps the ping when the URL is just as fast', async () => {
    pingMs = { '1.1.1.1': 1 };
    urlMs = 3;
    expect(
      await probeAll({ pingMethod: 'auto', pingTargets: ['1.1.1.1'], pingUrls: [freshUrl()] }),
    ).toEqual([{ host: '1.1.1.1', latencyMs: 1, alive: true }]);
  });

  it('keeps the ping when the URL gives no time to compare', async () => {
    pingMs = { '1.1.1.1': 1 };
    urlMs = null;
    expect(
      await probeAll({ pingMethod: 'auto', pingTargets: ['1.1.1.1'], pingUrls: [freshUrl()] }),
    ).toEqual([{ host: '1.1.1.1', latencyMs: 1, alive: true }]);
  });

  it('does not request a URL for a believable ping', async () => {
    pingMs = { '1.1.1.1': 14 };
    const results = await probeAll({
      pingMethod: 'auto',
      pingTargets: ['1.1.1.1'],
      pingUrls: [freshUrl()],
    });
    expect(results).toEqual([{ host: '1.1.1.1', latencyMs: 14, alive: true }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['127.0.0.1', '192.168.1.1', '10.0.0.1', '172.20.0.1', 'localhost'])(
    'trusts 1 ms from %s, which is on this machine or network',
    async (host) => {
      pingMs = { [host]: 1 };
      const results = await probeAll({
        pingMethod: 'auto',
        pingTargets: [host],
        pingUrls: [freshUrl()],
      });
      expect(results).toEqual([{ host, latencyMs: 1, alive: true }]);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('leaves the Ping command method alone', async () => {
    pingMs = { '1.1.1.1': 1 };
    const results = await probeAll({
      pingMethod: 'icmp',
      pingTargets: ['1.1.1.1'],
      pingUrls: [freshUrl()],
    });
    expect(results).toEqual([{ host: '1.1.1.1', latencyMs: 1, alive: true }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refreshes the URL time in the background instead of holding up the sample', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    pingMs = { '1.1.1.1': 1 };
    const url = freshUrl();
    const settings = {
      pingMethod: 'auto' as const,
      pingTargets: ['1.1.1.1'],
      pingUrls: [url],
      pingUrlIntervalSeconds: 5,
    };
    await probeAll(settings);

    let answer: (response: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.setSystemTime(Date.now() + 6000);
    // The second request is still open, so both samples use the last known time.
    expect(await probeAll(settings)).toEqual([{ host: url, latencyMs: 80, alive: true }]);
    expect(await probeAll(settings)).toEqual([{ host: url, latencyMs: 80, alive: true }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    clock += 120;
    answer(new Response(null, { status: 204 }));
    await vi.waitFor(async () =>
      expect(await probeAll(settings)).toEqual([{ host: url, latencyMs: 120, alive: true }]),
    );
  });
});

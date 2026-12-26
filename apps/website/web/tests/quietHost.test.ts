import { describe, expect, it } from 'vitest';
import { type CpuTimes, isHostQuiet, parseProcStat, waitForQuietHost } from '../scripts/quietHost';

const STAT = `cpu  4705 356 584 3699176 23 0 1 7 11 13
cpu0 1393280 32966 572056 13343292 6130 0 17875 0 23933 0
intr 114930548 113199788 3 0 5 263 0 4 [... lots more numbers ...]
ctxt 1990473
`;

describe('parseProcStat', () => {
  it('reads the all-CPU line, counting idle and iowait as idle and leaving guest time out', () => {
    // user nice system idle iowait irq softirq steal: guest and guest_nice are already in user.
    expect(parseProcStat(STAT)).toEqual({
      busy: 4705 + 356 + 584 + 0 + 1 + 7,
      total: 4705 + 356 + 584 + 3699176 + 23 + 0 + 1 + 7,
    });
  });

  it('returns null for text without the cpu line', () => {
    expect(parseProcStat('intr 1 2 3\n')).toBeNull();
    expect(parseProcStat('')).toBeNull();
  });
});

/**
 * A host whose busy share over each sample window is `shares[i]`, on a fake clock that moves only
 * when the code sleeps.
 */
function fakeHost(shares: number[]) {
  let clock = 0;
  let busy = 0;
  let total = 0;
  let window = 0;
  const reads: CpuTimes[] = [];
  const lines: string[] = [];
  return {
    lines,
    reads,
    read: () => {
      const times = { busy, total };
      reads.push(times);
      return times;
    },
    sleep: async (ms: number) => {
      clock += ms;
      const share = shares[Math.min(window, shares.length - 1)];
      window += 1;
      busy += share * 1000;
      total += 1000;
    },
    now: () => clock,
    log: (line: string) => lines.push(line),
  };
}

describe('waitForQuietHost', () => {
  const options = { threshold: 0.25, sampleMs: 5000, needed: 2, maxWaitMs: 60_000 };

  it('goes ahead after two quiet samples on a quiet host', async () => {
    const host = fakeHost([0.05, 0.1]);
    const result = await waitForQuietHost({ ...host, ...options });
    expect(result).toEqual({ quiet: true, waitedMs: 10_000 });
  });

  it('waits through busy samples, then goes ahead after two quiet ones in a row', async () => {
    const host = fakeHost([0.9, 0.8, 0.6, 0.2, 0.1]);
    const result = await waitForQuietHost({ ...host, ...options });
    expect(result).toEqual({ quiet: true, waitedMs: 25_000 });
    expect(host.lines.some((line) => line.includes('90%'))).toBe(true);
  });

  it('does not count a quiet sample that a busy one follows', async () => {
    const host = fakeHost([0.1, 0.9, 0.1, 0.9, 0.1, 0.1]);
    const result = await waitForQuietHost({ ...host, ...options });
    expect(result).toEqual({ quiet: true, waitedMs: 30_000 });
  });

  it('gives up at maxWaitMs, says so, and lets the caller measure anyway', async () => {
    const host = fakeHost([0.95]);
    const result = await waitForQuietHost({ ...host, ...options, maxWaitMs: 20_000 });
    expect(result).toEqual({ quiet: false, waitedMs: 20_000 });
    expect(host.lines.at(-1)).toMatch(/still busy/i);
  });

  it('does not wait at all with no time left', async () => {
    const host = fakeHost([0.95]);
    const result = await waitForQuietHost({ ...host, ...options, maxWaitMs: 0 });
    expect(result).toEqual({ quiet: false, waitedMs: 0 });
    expect(host.reads).toHaveLength(0);
  });

  it('does not wait where the host load cannot be read (not Linux)', async () => {
    const host = fakeHost([0.95]);
    const result = await waitForQuietHost({ ...host, ...options, read: () => null });
    expect(result).toEqual({ quiet: true, waitedMs: 0 });
  });
});

describe('isHostQuiet', () => {
  const options = { threshold: 0.25, sampleMs: 5000 };

  it('looks once and does not wait for a busy host', async () => {
    const host = fakeHost([0.8, 0.1]);
    expect(await isHostQuiet({ ...host, ...options })).toBe(false);
    expect(host.now()).toBe(5000);
    expect(host.lines).toEqual(['Host CPU 80% busy right after measuring']);
  });

  it('says a host under the threshold is quiet', async () => {
    expect(await isHostQuiet({ ...fakeHost([0.1]), ...options })).toBe(true);
  });

  it('takes the host for quiet where its load cannot be read (not Linux)', async () => {
    expect(await isHostQuiet({ ...fakeHost([0.9]), ...options, read: () => null })).toBe(true);
  });
});

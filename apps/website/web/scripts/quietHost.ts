// Waits for the machine to go quiet before a Lighthouse run.
//
// Both Linux CI runners live on one machine, and CuraLink's jobs use it too. When one of them
// runs the desktop end-to-end tests while the other runs Lighthouse, Lighthouse's CPU benchmark
// drops from about 1200 to 350 and every page loses 5 to 10 points: in December 2026 the stack
// check failed in 5 of 8 runs that overlapped like that, and passed on the rerun. The budgets
// and the throttling stay as they are. Instead each URL waits, up to a limit, until the whole
// host is idle enough to measure the page rather than the neighbour.
//
// The job container shares the host's /proc/stat (.github/ci-container/start.sh sets no CPU
// limit), so this sees every process on the machine.
import { readFileSync } from 'node:fs';

export interface CpuTimes {
  /** Jiffies spent on anything but idle and iowait, summed over every CPU. */
  busy: number;
  total: number;
}

/** The all-CPU line of /proc/stat. Guest time is already counted in user, so it is left out. */
export function parseProcStat(text: string): CpuTimes | null {
  const line = text.split('\n').find((row) => /^cpu\s/.test(row));
  if (!line) return null;
  const [user, nice, system, idle, iowait, irq, softirq, steal] = line
    .trim()
    .split(/\s+/)
    .slice(1, 9)
    .map((value) => Number(value) || 0);
  const busy = user + nice + system + irq + softirq + steal;
  return { busy, total: busy + idle + iowait };
}

/** The host's CPU counters, or null where there is no /proc/stat (Windows, macOS). */
export function readHostCpu(): CpuTimes | null {
  if (process.platform !== 'linux') return null;
  try {
    return parseProcStat(readFileSync('/proc/stat', 'utf8'));
  } catch {
    return null;
  }
}

export interface QuietHostOptions {
  read: () => CpuTimes | null;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  log: (line: string) => void;
  /** Busy share of all CPUs under which a sample counts as quiet. */
  threshold: number;
  /** Length of one sample. */
  sampleMs: number;
  /** Quiet samples in a row needed to go ahead. */
  needed: number;
  /** After this long the caller measures anyway, and a busy host can still fail the run. */
  maxWaitMs: number;
}

const percent = (share: number) => `${Math.round(share * 100)}%`;

/** The busy share of all CPUs over one sample, or null where it cannot be read. */
async function busyShare(
  read: QuietHostOptions['read'],
  sleep: QuietHostOptions['sleep'],
  sampleMs: number,
): Promise<number | null> {
  const before = read();
  if (!before) return null;
  await sleep(sampleMs);
  const after = read();
  if (!after) return null;
  const elapsed = after.total - before.total;
  return elapsed > 0 ? (after.busy - before.busy) / elapsed : 0;
}

/** One look at the host, without waiting for it: whether it is quiet over one sample. */
export async function isHostQuiet(
  options: Pick<QuietHostOptions, 'read' | 'sleep' | 'log' | 'threshold' | 'sampleMs'>,
): Promise<boolean> {
  const share = await busyShare(options.read, options.sleep, options.sampleMs);
  if (share === null) return true;
  options.log(`Host CPU ${percent(share)} busy right after measuring`);
  return share < options.threshold;
}

export async function waitForQuietHost(
  options: QuietHostOptions,
): Promise<{ quiet: boolean; waitedMs: number }> {
  const { read, sleep, now, log, threshold, sampleMs, needed, maxWaitMs } = options;
  const start = now();
  const waited = () => now() - start;
  let quietInARow = 0;

  while (waited() < maxWaitMs) {
    const share = await busyShare(read, sleep, sampleMs);
    if (share === null) return { quiet: true, waitedMs: waited() };
    quietInARow = share < threshold ? quietInARow + 1 : 0;
    log(
      `Host CPU ${percent(share)} busy (quiet under ${percent(threshold)}, ${quietInARow}/${needed} quiet in a row, waited ${Math.round(waited() / 1000)} s)`,
    );
    if (quietInARow >= needed) return { quiet: true, waitedMs: waited() };
  }

  if (maxWaitMs > 0) {
    log(
      `Host still busy after ${Math.round(waited() / 1000)} s; measuring anyway, so a slow score here may be the neighbour's load.`,
    );
  }
  return { quiet: false, waitedMs: waited() };
}

// Decides which pages `lighthouse:stack` measures, and which it measures again.
//
// Waiting for a quiet machine (scripts/quietHost.ts) is not enough by itself. On 2026-12-26 the
// host went quiet between two jobs of the other runner, the home page started, and by its last run
// the next job had the CPU 73% to 89% busy. Then one more page waited for the 20 minutes that were
// left, and the home page failed with no time to look again.
//
// So the first pass waits only briefly for each page, and remembers which ones were measured on a
// busy host. A busy host only ever makes a page look slower: one that meets its budgets anyway is
// done. One that misses them is measured again. A page that misses them on a quiet host is slow,
// and is never measured again.

export interface MeasurePagesOptions {
  pages: string[];
  /** Waits until the host is quiet, at most this long. */
  waitForQuiet: (maxWaitMs: number) => Promise<{ quiet: boolean }>;
  /** Whether the host is quiet at this moment. */
  isQuiet: () => Promise<boolean>;
  /** Measures one page, replacing what an earlier call measured for it. */
  measure: (page: string) => void;
  /** The pages that miss a budget, by what was last measured. */
  failing: () => string[];
  now: () => number;
  log: (line: string) => void;
  /** All the time to spend on waiting and on measuring again. */
  extraMs: number;
  /** How long one page waits the first time. */
  firstWaitMs: number;
  /** How long one page waits before it is measured again. */
  againWaitMs: number;
}

/** Measures every page and returns the ones that miss a budget in the end. */
export async function measurePages(options: MeasurePagesOptions): Promise<string[]> {
  const { pages, waitForQuiet, isQuiet, measure, failing, now, log } = options;
  const disturbed = new Set<string>();
  let left = options.extraMs;

  const measureAfterWait = async (page: string, maxWaitMs: number) => {
    const { quiet } = await waitForQuiet(Math.min(left, maxWaitMs));
    const waited = now();
    measure(page);
    const measured = now();
    // Another job can start while the page is measured, so look once more behind it.
    if (quiet && (await isQuiet())) disturbed.delete(page);
    else disturbed.add(page);
    return { waited, measured };
  };

  for (const page of pages) {
    const start = now();
    const { waited, measured } = await measureAfterWait(page, options.firstWaitMs);
    left -= waited - start + (now() - measured);
  }

  while (true) {
    const failed = failing();
    if (failed.length === 0) return failed;
    const slow = failed.filter((page) => !disturbed.has(page));
    if (slow.length > 0) {
      log(`Missed a budget on a quiet host, so not measured again: ${slow.join(', ')}`);
      return failed;
    }
    for (const page of failed) {
      if (left <= 0) {
        log(`No time left to measure again: ${failed.join(', ')}. The host was busy.`);
        return failing();
      }
      log(`${page} missed a budget while the host was busy; measuring it again.`);
      const start = now();
      await measureAfterWait(page, options.againWaitMs);
      left -= now() - start;
    }
  }
}

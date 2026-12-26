import { describe, expect, it } from 'vitest';
import { measurePages } from '../scripts/measurePages';

const MINUTE = 60_000;

/**
 * A run on a fake clock. `host` says for each measurement whether the machine was quiet before and
 * after it, and `misses` whether the page then missed a budget. Past their end both repeat the
 * last value.
 */
function fakeRun(host: [before: boolean, after: boolean][], misses: Record<string, boolean[]>) {
  let clock = 0;
  let count = 0;
  const measured: string[] = [];
  const waits: number[] = [];
  const lines: string[] = [];
  const steps: string[] = [];
  const at = <T>(list: T[], index: number) => list[Math.min(index, list.length - 1)];
  return {
    measured,
    waits,
    lines,
    steps,
    waitForQuiet: async (maxWaitMs: number) => {
      const quiet = at(host, count)[0];
      waits.push(maxWaitMs);
      steps.push('wait');
      clock += quiet ? Math.min(10_000, maxWaitMs) : maxWaitMs;
      return { quiet };
    },
    isQuiet: async () => {
      steps.push('look');
      clock += 5000;
      return at(host, count - 1)[1];
    },
    measure: (page: string) => {
      measured.push(page);
      steps.push(page);
      count += 1;
      clock += MINUTE;
    },
    failing: () =>
      [...new Set(measured)].filter((page) => {
        const times = measured.filter((other) => other === page).length;
        return misses[page] ? at(misses[page], times - 1) : false;
      }),
    now: () => clock,
    log: (line: string) => lines.push(line),
  };
}

const limits = { extraMs: 25 * MINUTE, firstWaitMs: MINUTE, againWaitMs: 5 * MINUTE };
const quiet: [boolean, boolean] = [true, true];

describe('measurePages', () => {
  it('measures every page once when all of them pass', async () => {
    const run = fakeRun([quiet], {});
    expect(await measurePages({ ...run, ...limits, pages: ['/', '/news'] })).toEqual([]);
    expect(run.measured).toEqual(['/', '/news']);
  });

  it('waits for a quiet host before each page and looks once more after it', async () => {
    const run = fakeRun([quiet], {});
    await measurePages({ ...run, ...limits, pages: ['/', '/news'] });
    expect(run.steps).toEqual(['wait', '/', 'look', 'wait', '/news', 'look']);
  });

  it('measures a page again when another job started while it was measured', async () => {
    const run = fakeRun([[true, false], quiet], { '/': [true, false] });
    expect(await measurePages({ ...run, ...limits, pages: ['/', '/news'] })).toEqual([]);
    expect(run.measured).toEqual(['/', '/news', '/']);
  });

  it('measures a page again when the host never went quiet before it', async () => {
    const run = fakeRun([[false, true], quiet], { '/': [true, false] });
    expect(await measurePages({ ...run, ...limits, pages: ['/'] })).toEqual([]);
    expect(run.measured).toEqual(['/', '/']);
  });

  it('does not give a page that is slow on a quiet host a second chance', async () => {
    const run = fakeRun([quiet], { '/': [true, false] });
    expect(await measurePages({ ...run, ...limits, pages: ['/', '/news'] })).toEqual(['/']);
    expect(run.measured).toEqual(['/', '/news']);
  });

  it('fails a page that is still slow once the host is quiet', async () => {
    const run = fakeRun([[true, false], quiet], { '/': [true, true, false] });
    expect(await measurePages({ ...run, ...limits, pages: ['/'] })).toEqual(['/']);
    expect(run.measured).toEqual(['/', '/']);
  });

  it('leaves a page alone that passes on a busy host', async () => {
    const run = fakeRun([[false, false]], {});
    expect(await measurePages({ ...run, ...limits, pages: ['/', '/news'] })).toEqual([]);
    expect(run.measured).toEqual(['/', '/news']);
  });

  it('keeps time to measure again when no page finds the host quiet', async () => {
    const pages = ['/', '/a', '/b', '/c', '/d', '/e', '/f'];
    const run = fakeRun([[false, false]], { '/': [true, true, false] });
    expect(await measurePages({ ...run, ...limits, pages })).toEqual([]);
    expect(run.measured).toEqual([...pages, '/', '/']);
    expect(run.waits.slice(0, 7)).toEqual(pages.map(() => MINUTE));
  });

  it('stops when the time is up on a host that stays busy, and still fails', async () => {
    const run = fakeRun([[false, false]], { '/': [true] });
    expect(await measurePages({ ...run, ...limits, pages: ['/'] })).toEqual(['/']);
    // 25 minutes, less the first wait, is room for four more of about six minutes each.
    expect(run.measured).toHaveLength(5);
    expect(run.now()).toBeLessThan(28 * MINUTE);
    expect(run.lines.at(-1)).toMatch(/no time left/i);
  });
});

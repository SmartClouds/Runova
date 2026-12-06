// Runs Lighthouse CI against the compose stack (apps/website/compose.yaml) with the budgets in
// lighthouserc.stack.json, after seeding the news item and blog post it audits. Start the stack
// first. Uses Playwright's Chromium unless CHROME_PATH is set. Chrome runs with WebGL off, as in
// lighthouserc.json (scripts/lighthouse.ts says why).
//
// It does what `lhci autorun` does, one URL at a time, so that each URL can first wait for the
// CI machine to go quiet (scripts/quietHost.ts says why). The budgets and the number of runs stay
// the same, and every URL is asserted at the end, as autorun would.
import { spawnSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import { SEED_NEWS_SLUG, SEED_POST_SLUG, seed } from '../e2e/stack/seed.ts';
import { STACK_URL } from '../e2e/stack/stackConfig.ts';
import { readHostCpu, waitForQuietHost } from './quietHost.ts';

const pages = [
  '/',
  '/features/relay',
  '/help/relay',
  '/download',
  '/news',
  `/news/${SEED_NEWS_SLUG}`,
  `/blog/${SEED_POST_SLUG}`,
];

/**
 * All the waiting one job may do. The job has 60 minutes and needs about 25 without waiting, and
 * the desktop end-to-end shard that usually overlaps it runs for 25 to 30.
 */
const TOTAL_WAIT_MS = 25 * 60_000;

const CONFIG = '--config=lighthouserc.stack.json';

function lhci(...args: string[]) {
  const result = spawnSync('bunx', ['lhci', ...args, CONFIG], {
    env: { ...process.env, CHROME_PATH: process.env.CHROME_PATH || chromium.executablePath() },
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  return result.status ?? 1;
}

await seed();

let waitLeft = TOTAL_WAIT_MS;
for (const [index, path] of pages.entries()) {
  const { waitedMs } = await waitForQuietHost({
    read: readHostCpu,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    log: (line) => console.log(line),
    threshold: 0.25,
    sampleMs: 5000,
    needed: 2,
    maxWaitMs: waitLeft,
  });
  waitLeft = Math.max(0, waitLeft - waitedMs);

  // The first collect clears what an earlier run left; the others add to it.
  const status = lhci('collect', `--url=${STACK_URL}${path}`, ...(index > 0 ? ['--additive'] : []));
  if (status !== 0) process.exit(status);
}

const asserted = lhci('assert');
// The reports are written even when an assertion fails, so the CI artifact has them.
const uploaded = lhci('upload');
process.exit(asserted || uploaded);

// Runs Lighthouse CI against the compose stack (apps/website/compose.yaml) with the budgets in
// lighthouserc.stack.json, after seeding the news item and blog post it audits. Start the stack
// first. Uses Playwright's Chromium unless CHROME_PATH is set. Chrome runs with WebGL off, as in
// lighthouserc.json (scripts/lighthouse.ts says why).
//
// It does what `lhci autorun` does, one URL at a time, so that each URL can first wait for the
// CI machine to go quiet (scripts/quietHost.ts says why), and one that missed a budget on a busy
// machine can be measured again (scripts/measurePages.ts). The budgets and the number of runs stay
// the same, and every URL is asserted at the end, as autorun would.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { SEED_NEWS_SLUG, SEED_POST_SLUG, seed } from '../e2e/stack/seed.ts';
import { STACK_URL } from '../e2e/stack/stackConfig.ts';
import { measurePages } from './measurePages.ts';
import { isHostQuiet, readHostCpu, waitForQuietHost } from './quietHost.ts';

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
 * All the waiting and measuring again one job may do. The job has 60 minutes and needs about 25
 * without it, and the desktop end-to-end shard that usually overlaps it runs for 25 to 30.
 */
const EXTRA_MS = 25 * 60_000;

const CONFIG = '--config=lighthouserc.stack.json';

/** Where lhci keeps its reports (lhr-*.json and .html) and what it found wrong with them. */
const REPORTS = '.lighthouseci';
const ASSERTED = join(REPORTS, 'assertion-results.json');

function lhci(...args: string[]) {
  const result = spawnSync('bunx', ['lhci', ...args, CONFIG], {
    env: { ...process.env, CHROME_PATH: process.env.CHROME_PATH || chromium.executablePath() },
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  return result.status ?? 1;
}

const reports = () =>
  existsSync(REPORTS) ? readdirSync(REPORTS).filter((name) => name.startsWith('lhr-')) : [];

const removeReports = (names: string[]) => {
  for (const name of names) rmSync(join(REPORTS, name), { force: true });
};

/** The reports each page has now. */
const reportsOf = new Map<string, string[]>();

function measure(page: string) {
  removeReports(reportsOf.get(page) ?? []);
  const others = new Set(reports());
  const status = lhci('collect', `--url=${STACK_URL}${page}`, '--additive');
  if (status !== 0) process.exit(status);
  reportsOf.set(
    page,
    reports().filter((name) => !others.has(name)),
  );
}

function failing(): string[] {
  rmSync(ASSERTED, { force: true });
  if (lhci('assert') === 0) return [];
  const results: { url: string; passed: boolean; level?: string }[] = existsSync(ASSERTED)
    ? JSON.parse(readFileSync(ASSERTED, 'utf8'))
    : [];
  const missed = results.filter((result) => !result.passed && result.level !== 'warn');
  // Without a list lhci itself broke, and that is no page's fault.
  if (missed.length === 0) throw new Error('lhci assert failed without saying which page did.');
  return [...new Set(missed.map((result) => new URL(result.url).pathname))];
}

const host = {
  read: readHostCpu,
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  log: (line: string) => console.log(line),
  threshold: 0.25,
  sampleMs: 5000,
};

await seed();

// What an earlier run left.
removeReports(reports());

const failed = await measurePages({
  pages,
  waitForQuiet: (maxWaitMs) =>
    waitForQuietHost({ ...host, now: () => Date.now(), needed: 2, maxWaitMs }),
  isQuiet: () => isHostQuiet(host),
  measure,
  failing,
  now: () => Date.now(),
  log: host.log,
  extraMs: EXTRA_MS,
  firstWaitMs: 60_000,
  againWaitMs: 5 * 60_000,
});

// The reports are written even when an assertion fails, so the CI artifact has them.
const uploaded = lhci('upload');
process.exit(failed.length > 0 ? 1 : uploaded);

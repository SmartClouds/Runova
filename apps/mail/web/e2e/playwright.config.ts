import { defineConfig, devices } from '@playwright/test';

/**
 * The built web app on the real mail server (E160). Build both first:
 *   node scripts/mail-server.mjs build && pnpm --filter @runova/mail-web build
 */
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.e2e.ts',
  outputDir: '../test-results/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  forbidOnly: Boolean(process.env.CI),
  failOnFlakyTests: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 3,
  reporter: process.env.CI
    ? [['list'], ['github'], ['junit', { outputFile: '../test-results/e2e.xml' }]]
    : 'list',
  use: { ...devices['Desktop Chrome'], trace: 'retain-on-failure', screenshot: 'only-on-failure' },
});

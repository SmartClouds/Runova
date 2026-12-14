import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type Page } from '@playwright/test';
import { Stand } from './server';

/** The apps/mail folder. */
const MAIL = fileURLToPath(new URL('../..', import.meta.url));

/** Pages that break their security policy or throw fail their test, whatever it was about. */
async function watch(page: Page, problems: string[]): Promise<void> {
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) problems.push(message.text());
  });
}

export const test = base.extend<{ stand: Stand }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names of what a fixture needs
  stand: async ({}, use) => {
    const stand = await Stand.start(MAIL, ['--web', join(MAIL, 'web', 'dist')]);
    await use(stand);
    await stand.stop();
  },
  page: async ({ page, stand }, use) => {
    const problems: string[] = [];
    await watch(page, problems);
    await page.goto(stand.at.url);
    await use(page);
    expect(problems).toEqual([]);
  },
});

/** Makes the first owner in the browser, and leaves the guide open. */
export async function setUp(page: Page, stand: Stand): Promise<void> {
  await page.getByLabel('Setup code').fill(stand.at.setupCode);
  await page.getByLabel('Your name').fill('Sam');
  await page.getByLabel('Email address').fill('sam@example.com');
  await page.getByLabel('Password', { exact: true }).fill(stand.at.password);
  await page.getByRole('button', { name: 'Make my account' }).click();
  await expect(page.getByRole('heading', { name: 'Set up your mail server' })).toBeVisible();
}

export async function signIn(page: Page, stand: Stand, email: string): Promise<void> {
  await page.goto(stand.at.url);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(stand.at.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export { expect };

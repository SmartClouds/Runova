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

/** The first owner, a domain that receives, and a service that sends. Leaves the guide at its end. */
export async function setUpToSend(page: Page, stand: Stand): Promise<void> {
  await stand.addZone('example.com');
  await setUp(page, stand);
  await page.getByLabel('Cloudflare token').fill(stand.at.cloudflareToken);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'Use this address' }).click();
  await page.getByRole('button', { name: 'Add example.com' }).click();
  await expect(page.getByText('example.com is being set up.')).toBeVisible();
  await page.getByRole('button', { name: 'Go on' }).click();
  await page.getByLabel('2. Paste it here').fill(stand.at.resendKey);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('That is all')).toBeVisible();
  await stand.skip(120);
}

export async function signOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Account of/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Email address')).toBeVisible();
}

export async function signIn(page: Page, stand: Stand, email: string): Promise<void> {
  await page.goto(stand.at.url);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(stand.at.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** What sticks out on the right, which makes a phone scroll sideways. */
export const tooWide = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return document.documentElement.scrollWidth <= width
      ? []
      : [...document.querySelectorAll('body *')]
          .filter((element) => element.getBoundingClientRect().right > width + 1)
          .slice(0, 5)
          .map(
            (element) =>
              `${element.tagName} ${element.className} ${element.textContent?.slice(0, 40)}`,
          );
  });

/** What a screen reader could not say. */
export const nameless = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('button, a, input, select, textarea')]
      .filter((element) => (element as HTMLElement).offsetParent !== null)
      .filter((element) => {
        const labels = (element as HTMLInputElement).labels;
        return !(
          element.textContent?.trim() ||
          element.getAttribute('aria-label') ||
          element.getAttribute('aria-labelledby') ||
          element.getAttribute('title') ||
          labels?.length
        );
      })
      .map((element) => element.outerHTML.slice(0, 160)),
  );

export { expect };

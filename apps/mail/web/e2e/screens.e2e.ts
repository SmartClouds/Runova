import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { Stand } from './server';
import { expect, setUp, signIn, test } from './stand';

// Every screen, with something in it: in both themes, and as narrow as a phone. Set SHOTS to a folder
// to keep a picture of each.
const SHOTS = process.env.SHOTS;

const PAGES: [name: string, path: string, shows: string][] = [
  ['overview', '/admin', 'Overview'],
  ['domains', '/admin/domains', 'Domains'],
  ['people', '/admin/people', 'People'],
  ['addresses', '/admin/addresses', 'Addresses'],
  ['sending', '/admin/sending', 'Sending'],
  ['log', '/admin/log', 'Log'],
  ['activity', '/admin/activity', 'Activity'],
  ['connection', '/admin/connection', 'Connection'],
  ['backups', '/admin/backups', 'Backups'],
  ['server', '/admin/server', 'Notifications and updates'],
  ['guide', '/admin/setup', 'Set up your mail server'],
  ['account', '/account', 'Account'],
];

async function fill(page: Page, stand: Stand) {
  await stand.addZone('example.com');
  await stand.addZone('second.org');
  await stand.addZone('waits-for-nameservers.net', 'pending');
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
  for (const name of ['kim', 'robin', 'alex']) await stand.addPerson(`${name}@example.com`);
  for (let index = 0; index < 8; index++) {
    await stand.deliver({
      to: `${['kim', 'robin', 'alex'][index % 3]}@example.com`,
      subject:
        ['Lunch on Friday?', 'Your invoice for December', 'Notes from today'][index % 3] ?? '',
      from: ['pat@example.org', 'billing@shop.example.net', 'lee@example.org'][index % 3],
    });
  }
}

/** What sticks out on the right, which makes a phone scroll sideways. */
const tooWide = (page: Page) =>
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

const nameless = (page: Page) =>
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

test('every screen is whole in both themes and on a phone', async ({ page, stand }) => {
  test.setTimeout(240_000);
  await fill(page, stand);

  for (const [view, width, height] of [
    ['light', 1280, 1500],
    ['dark', 1280, 1500],
    ['phone', 375, 780],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: view === 'dark' ? 'dark' : 'light' });
    for (const [name, path, shows] of PAGES) {
      await page.goto(stand.at.url + path);
      await expect(page.getByRole('heading', { level: 1, name: shows })).toBeVisible();
      await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
      if (SHOTS)
        await page.screenshot({ path: join(SHOTS, `${name}-${view}.png`), fullPage: true });
      expect(await tooWide(page), `${name} ${view}`).toEqual([]);
      expect(await nameless(page), `${name} ${view}`).toEqual([]);
    }
  }
});

test('a domain admin sees their domains and nothing of the server', async ({ page, stand }) => {
  await stand.addPerson('sam@example.com', 'owner');
  await stand.addPerson('dom@example.com', 'domainAdmin');
  await signIn(page, stand, 'dom@example.com');

  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Domains', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Backups' })).toHaveCount(0);
  await page.goto(`${stand.at.url}/admin/backups`);
  await expect(page).not.toHaveURL(/backups/);
});

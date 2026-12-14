import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { Stand } from './server';
import { expect, nameless, setUpToSend, signIn, test, tooWide } from './stand';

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
  ['account', '/settings/account', 'Account'],
];

async function fill(page: Page, stand: Stand) {
  await stand.addZone('second.org');
  await stand.addZone('waits-for-nameservers.net', 'pending');
  await setUpToSend(page, stand);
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

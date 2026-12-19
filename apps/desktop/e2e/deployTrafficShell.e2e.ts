import { expect, type Page, test } from '@playwright/test';
import { type LaunchedApp, launchApp } from './app';
import { type DevHost, dotnetAvailable, startDevHost } from './devHost';
import { addSites, devPost, openSection, setStatistics, signIn } from './devTraffic';

/**
 * A web shell that answered (T030) against the DevHost: statistics (and with them detection) on,
 * then the DevHost writes a web shell hunt into a site's log, whose last request found a shell
 * under the uploads folder and got a 200. The core opens the critical "answered" alert at once;
 * its inbox entry and its row in the Overview's Alerts card both lead to the Security card with
 * that attack in full (the card by a link that names the site), the red banner names the path and
 * what to do now, and Block from the banner blocks the address.
 */

test.skip(!dotnetAvailable(), 'needs the .NET SDK to build the server core DevHost');

const BLOG = 'blog.example.com';
const BLOG_ID = 'blog-example-com';
const ATTACKER = '203.0.113.99';
/** FakeTraffic.AnsweredShell in the DevHost. */
const ANSWERED = '/wp-content/uploads/2026/12/wp-update.php';

let devHost: DevHost | undefined;
let launched: LaunchedApp | undefined;

test.beforeAll(async () => {
  test.setTimeout(300_000);
  devHost = await startDevHost();
});

test.afterAll(() => {
  devHost?.stop();
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

interface InboxEntry {
  title: string;
  route?: string;
}

function inbox(page: Page): Promise<InboxEntry[]> {
  return page.evaluate(() =>
    (
      window as unknown as { runova: { appNotifications: { list(): Promise<InboxEntry[]> } } }
    ).runova.appNotifications.list(),
  );
}

test('a web shell that answered goes from the alert to its details, and Block stops the address', async () => {
  test.setTimeout(300_000);
  if (!devHost) throw new Error('The DevHost did not start');
  launched = await launchApp({
    settings: {},
    env: { RUNOVA_DEPLOY_DEV_CORE: String(devHost.port) },
  });
  const { page } = launched;
  await signIn(page);

  await addSites(page, [BLOG]);
  await openSection(page, 'Traffic');
  await setStatistics(page, true);
  await expect(page.getByRole('heading', { name: 'Security' })).toBeVisible({ timeout: 30_000 });

  await devPost(devHost.port, '/dev/sites/attack', {
    siteId: BLOG_ID,
    kind: 'shell',
    address: ATTACKER,
  });

  // The answered alert has its own inbox entry, apart from the attempts one.
  const answered = (entries: InboxEntry[]) =>
    entries.find((entry) => entry.title.startsWith('Web shell answered on'));
  await expect
    .poll(async () => answered(await inbox(page))?.title, { timeout: 60_000 })
    .toMatch(new RegExp(`^Web shell answered on ${BLOG_ID} \\(`));
  await expect
    .poll(
      async () => (await inbox(page)).some((e) => e.title.startsWith('Web shell attempts on')),
      {
        timeout: 60_000,
      },
    )
    .toBe(true);
  const entry = answered(await inbox(page));
  expect(entry?.route).toContain(`traffic=${BLOG_ID}&panel=security&attack=shell`);

  // The Overview's Alerts card names the site the alert is about, and that name opens it: the
  // same place as the inbox entry.
  await openSection(page, 'Overview');
  const alerts = page.getByRole('list', { name: 'Open alerts' });
  const row = alerts.getByRole('listitem').filter({ hasText: /web shell paths? answered on/i });
  await expect(row).toBeVisible({ timeout: 60_000 });
  const place = row.getByRole('button', { name: `Open Traffic: ${BLOG_ID}`, exact: true });
  await expect(place).toHaveText(`Traffic: ${BLOG_ID}`);
  await place.click();

  // The alert opens the shell attack in full, with the red banner first.
  const details = page.getByRole('dialog', { name: ATTACKER });
  await expect(details.getByRole('heading', { name: ATTACKER })).toBeVisible({ timeout: 30_000 });
  await expect(details).toContainText(`Shell upload attempts on ${BLOG}`);
  const banner = details.getByRole('alert', { name: 'A web shell answered' });
  await expect(banner).toBeVisible({ timeout: 30_000 });
  await expect(banner).toContainText(`${BLOG} may be compromised`);
  await expect(banner).toContainText(ANSWERED);
  const steps = banner.getByRole('list', { name: 'What to do now' });
  await expect(steps.getByRole('listitem')).toHaveCount(4);

  // Block from the banner, after the same question as anywhere else.
  await steps.getByRole('button', { name: 'Block this address' }).click();
  const confirm = page.getByRole('dialog', { name: `Block ${ATTACKER}?` });
  await expect(confirm).toContainText('on every site on this server');
  await confirm.getByRole('button', { name: 'Block', exact: true }).click();
  await expect(steps.getByRole('button', { name: 'Block this address' })).toBeHidden({
    timeout: 30_000,
  });
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  const blocked = page.getByRole('table', { name: 'Blocked addresses' });
  await expect(blocked.getByText(ATTACKER, { exact: true })).toBeVisible({ timeout: 30_000 });
});

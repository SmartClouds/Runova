import { expect, type Page, test } from '@playwright/test';
import { type LaunchedApp, launchApp } from './app';
import { type DevHost, dotnetAvailable, startDevHost } from './devHost';
import { addSites, devPost, signIn } from './devTraffic';

/**
 * Files changed since the deployed release (T032) against the DevHost: a site whose upstream is an
 * app the DevHost deploys for real (so the release gets its manifest), then a script planted in
 * the release folder the way an attacker would. The core's check opens the critical alert, its
 * inbox entry opens the site's Files tab with the script listed in red, and marking it as expected
 * with a reason empties the list.
 */

test.skip(!dotnetAvailable(), 'needs the .NET SDK to build the server core DevHost');

const SHOP = 'shop.example.com';
const SHOP_ID = 'shop-example-com';
const PLANTED = 'files/wp-content/uploads/2026/12/cache.php';
// A new script is enough for the file check; it holds no shell, so no malware scanner flags this file (T036).
const PLANTED_CONTENT = "<?php echo 'planted';";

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

test('a script planted in a release raises the alert, shows in the Files tab and can be marked expected', async () => {
  test.setTimeout(300_000);
  if (!devHost) throw new Error('The DevHost did not start');
  launched = await launchApp({
    settings: {},
    env: { RUNOVA_DEPLOY_DEV_CORE: String(devHost.port) },
  });
  const { page } = launched;
  await signIn(page);
  await addSites(page, [SHOP]);

  await devPost(devHost.port, '/dev/sites/release', { siteId: SHOP_ID });
  await devPost(devHost.port, '/dev/sites/files', {
    siteId: SHOP_ID,
    path: PLANTED,
    content: PLANTED_CONTENT,
    where: 'disk',
  });

  const changed = (entries: InboxEntry[]) =>
    entries.find((entry) => entry.title.startsWith('Files changed on'));
  await expect
    .poll(async () => changed(await inbox(page))?.title, { timeout: 60_000 })
    .toMatch(new RegExp(`^Files changed on ${SHOP_ID} \\(`));
  const entry = changed(await inbox(page));
  expect(entry?.route).toContain(`view=websites&site=${SHOP_ID}&tab=files`);
  await page.evaluate((route) => {
    window.location.hash = `#${route}`;
  }, entry?.route ?? '');

  // The entry opens the site on its Files tab, with the planted script first and in red.
  await expect(page.getByRole('tab', { name: 'Files', selected: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('1 file changed since release 1')).toBeVisible({ timeout: 30_000 });
  const added = page.getByRole('list', { name: 'Added' });
  const row = added.locator(`[data-path="${PLANTED}"]`);
  await expect(row).toHaveAttribute('data-script', 'true');
  await expect(row.getByText('New script')).toBeVisible();

  // It shows as text, read-only.
  await row.getByRole('button', { name: `Show ${PLANTED}` }).click();
  const preview = page.getByRole('dialog', { name: PLANTED });
  await expect(preview.getByText(PLANTED_CONTENT)).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();

  // Marked as expected with a reason, it leaves the list and the reason stays with it.
  await row.getByRole('checkbox', { name: `Pick ${PLANTED}` }).click();
  await page.getByRole('button', { name: 'This is expected (1)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Mark 1 file as expected' });
  await dialog.getByRole('textbox', { name: 'Why are they expected?' }).fill('Our own cache file.');
  await dialog.getByRole('button', { name: 'Mark as expected' }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole('list', { name: 'Added' })).toBeHidden();
  await expect(
    page.getByRole('list', { name: 'Expected' }).getByText('Our own cache file.'),
  ).toBeVisible();
  await expect(page.getByText('No file changed since the release.')).toBeVisible();
});

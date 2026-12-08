import { expect, type Locator, type Page, test } from '@playwright/test';
import { type LaunchedApp, launchApp } from './app';
import { type DevHost, dotnetAvailable, startDevHost } from './devHost';
import {
  addSites,
  DEV_PASSWORD,
  devPost,
  openSection,
  setStatistics,
  signIn,
  trafficSettingsButton,
} from './devTraffic';

/**
 * Trap paths (T035) against the DevHost: an Owner turns auto-block on with Trap paths ticked (a new
 * server has it ticked already), sets a trap under /secret-admin on a site's Security tab after the
 * dialog says no real visitor used it, and one request to /secret-admin/x from an address blocks it
 * at once for the ladder's first step, with the card counting the address it caught.
 */

test.skip(!dotnetAvailable(), 'needs the .NET SDK to build the server core DevHost');

const BLOG = 'blog.example.com';
const BLOG_ID = 'blog-example-com';
const ATTACKER = '198.51.100.35';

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

async function stepUpIfAsked(page: Page, done: Locator): Promise<void> {
  const proof = page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(proof.or(done)).toBeVisible({ timeout: 30_000 });
  if (await proof.isVisible()) {
    await proof.getByLabel('Password', { exact: true }).fill(DEV_PASSWORD);
    await proof.getByRole('button', { name: 'Confirm' }).click();
  }
}

test('one request to a trap path blocks the address at once', async () => {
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

  // Auto-block on; a new server already takes trap paths.
  await trafficSettingsButton(page).click();
  const settings = page.getByRole('dialog', { name: 'Traffic settings' });
  await settings.getByRole('tab', { name: 'Auto-block' }).click();
  await settings.getByRole('switch', { name: 'Block attackers by itself' }).click();
  await expect(settings.getByRole('checkbox', { name: 'Trap paths' })).toBeChecked();
  await settings.getByRole('button', { name: 'Save auto-block' }).click();
  const saved = page.getByText('Auto-block is on.');
  await stepUpIfAsked(page, saved);
  await expect(saved).toBeVisible({ timeout: 30_000 });
  await settings.getByRole('button', { name: 'Close' }).last().click();
  await expect(settings).toBeHidden();

  // A trap under /secret-admin, set on the site's Security tab.
  await openSection(page, 'Websites');
  await page
    .getByRole('button', { name: new RegExp(`^${BLOG.replaceAll('.', '\\.')}`) })
    .first()
    .click();
  await page.getByRole('tab', { name: 'Security' }).click();
  await expect(page.getByRole('heading', { name: 'Trap paths' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('No traps on this site yet.')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Add trap' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a trap path' });
  await dialog.getByLabel('Path', { exact: true }).fill('/Secret-Admin/');
  await dialog.getByRole('radio', { name: 'This path and everything under it' }).check();
  await expect(
    dialog.getByText('No real visitor got an answer here in the last 7 days.'),
  ).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Add trap' }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  const traps = page.getByRole('list', { name: 'Traps' });
  await expect(traps.getByText('/secret-admin', { exact: true })).toBeVisible();

  // One request walks into it.
  await devPost(devHost.port, '/dev/sites/attack', {
    siteId: BLOG_ID,
    kind: 'trap',
    address: ATTACKER,
    path: '/secret-admin/x',
  });

  // The card counts the address and says it was blocked.
  const card = page.getByRole('region', { name: 'Trap paths' });
  await expect(async () => {
    await card.getByRole('button', { name: 'Read again' }).click();
    await expect(card.getByText('1 address caught')).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 90_000 });
  const recent = card.getByRole('list', { name: 'Caught lately' });
  await expect(recent.getByText(ATTACKER)).toBeVisible();
  await expect(recent.getByText('Blocked')).toBeVisible({ timeout: 30_000 });
  await expect(traps.getByText('Caught 1')).toBeVisible();

  // The blocked list has it as an automatic block for the first step, 1 hour.
  await openSection(page, 'Traffic');
  const row = page
    .getByRole('table', { name: 'Blocked addresses' })
    .getByRole('row')
    .filter({ hasText: ATTACKER });
  await expect(async () => {
    await page.reload();
    await expect(row).toBeVisible({ timeout: 15_000 });
  }).toPass({ timeout: 90_000 });
  await expect(row).toContainText('Automatic');
  await expect(row).toContainText(/in (59m|1h)/);
});

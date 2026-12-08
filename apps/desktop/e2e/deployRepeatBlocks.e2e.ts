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
 * Longer blocks for repeat attackers (T034) against the DevHost: an Owner turns auto-block on and
 * reads what the ladder does, a scan from one address is blocked for the first step (1 hour), the
 * address is just let in, and a second scan from it is blocked for the second step (1 day) with a
 * "2nd time" chip that lists the first block.
 */

test.skip(!dotnetAvailable(), 'needs the .NET SDK to build the server core DevHost');

const BLOG = 'blog.example.com';
const BLOG_ID = 'blog-example-com';
const ATTACKER = '198.51.100.41';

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

/** The blocked list's row for the attacker, read again until the core's auto-block shows in it. */
async function blockedRow(page: Page): Promise<Locator> {
  const blocked = page.getByRole('table', { name: 'Blocked addresses' });
  const row = blocked.getByRole('row').filter({ hasText: ATTACKER });
  await expect(async () => {
    // The list refreshes once a minute; a reload reads it now.
    await page.reload();
    await expect(row).toBeVisible({ timeout: 15_000 });
  }).toPass({ timeout: 90_000 });
  return row;
}

async function scan(): Promise<void> {
  if (!devHost) throw new Error('The DevHost did not start');
  await devPost(devHost.port, '/dev/sites/attack', {
    siteId: BLOG_ID,
    kind: 'scan',
    address: ATTACKER,
  });
}

test('a returning attacker is blocked for longer the second time', async () => {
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

  // Auto-block on, with the default ladder said in words.
  await trafficSettingsButton(page).click();
  const settings = page.getByRole('dialog', { name: 'Traffic settings' });
  await settings.getByRole('tab', { name: 'Auto-block' }).click();
  await settings.getByRole('switch', { name: 'Block attackers by itself' }).click();
  const sentence = settings.getByRole('status');
  await expect(sentence).toContainText('A first offence is blocked for 1 hour.');
  await expect(sentence).toContainText('A second offence within 30 days is blocked for 1 day.');
  await settings.getByRole('button', { name: 'Save auto-block' }).click();
  const saved = page.getByText('Auto-block is on.');
  await stepUpIfAsked(page, saved);
  await expect(saved).toBeVisible({ timeout: 30_000 });
  await settings.getByRole('button', { name: 'Close' }).last().click();
  await expect(settings).toBeHidden();

  // The first scan takes the first step.
  await scan();
  let row = await blockedRow(page);
  await expect(row).toContainText('Automatic');
  await expect(row).toContainText(/in (59m|1h)/);
  await expect(row.getByRole('button', { name: /\d+(st|nd|rd|th) time/ })).toHaveCount(0);

  // Just let it in: the count stays.
  await row.getByRole('button', { name: `Unblock ${ATTACKER}` }).click();
  const letIn = page.getByRole('dialog', { name: `Let ${ATTACKER} back in?` });
  await expect(letIn.getByRole('radio', { name: /Just let them in now/ })).toBeChecked();
  await expect(letIn).toContainText('that is its 2nd time and it is blocked for 1 day.');
  await letIn.getByRole('button', { name: 'Unblock', exact: true }).click();
  await expect(page.getByText('No address is blocked.')).toBeVisible({ timeout: 30_000 });

  // The second scan takes the second step, and says it is the second time.
  await scan();
  row = await blockedRow(page);
  await expect(row).toContainText(/in (23h|1d)/);
  await row.getByRole('button', { name: '2nd time' }).click();
  const earlier = page.getByRole('dialog', { name: 'Earlier blocks that count' });
  await expect(earlier).toContainText('1st time');
  await expect(earlier.getByRole('listitem')).toHaveCount(1);
});

import { expect, type Locator, type Page, test } from '@playwright/test';
import { type LaunchedApp, launchApp } from './app';
import { type DevHost, dotnetAvailable, startDevHost } from './devHost';
import { DEV_PASSWORD, devPost, signIn } from './devTraffic';

/**
 * The Server changes card (T037) against the DevHost: an SSH key planted in root's authorized_keys
 * on the DevHost's pretend server raises the critical alert, the card names the key by its type,
 * fingerprint and comment, and "This was me" (after the step-up) takes it into the baseline, so
 * the card is empty again and lists what the core watches.
 */

test.skip(!dotnetAvailable(), 'needs the .NET SDK to build the server core DevHost');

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

/** Answers the step-up dialog when the core asks for one, or returns once `done` is on screen. */
async function stepUpIfAsked(page: Page, done: Locator): Promise<void> {
  const proof = page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(proof.or(done)).toBeVisible({ timeout: 30_000 });
  if (await proof.isVisible()) {
    await proof.getByLabel('Password', { exact: true }).fill(DEV_PASSWORD);
    await proof.getByRole('button', { name: 'Confirm' }).click();
  }
}

test('a planted SSH key raises the alert and "This was me" accepts it', async () => {
  test.setTimeout(300_000);
  if (!devHost) throw new Error('The DevHost did not start');
  launched = await launchApp({
    settings: {},
    env: { RUNOVA_DEPLOY_DEV_CORE: String(devHost.port) },
  });
  const { page } = launched;
  await signIn(page);

  const planted = await devPost<{ found: number; fingerprint: string }>(
    devHost.port,
    '/dev/server/changes',
    { kind: 'key', comment: 'attacker-laptop' },
  );
  expect(planted.found).toBe(1);
  expect(planted.fingerprint).toMatch(/^SHA256:/);

  // The alert reaches the inbox, and its link opens Security's Changes tab.
  const title = /^Something changed on /;
  await expect
    .poll(async () => (await inbox(page)).find((entry) => title.test(entry.title))?.route, {
      timeout: 60_000,
    })
    .toContain('view=security&tab=changes');
  const entry = (await inbox(page)).find((item) => title.test(item.title));
  await page.evaluate((route) => {
    window.location.hash = `#${route}`;
  }, entry?.route ?? '');
  await expect(page.getByRole('tab', { name: 'Changes', selected: true })).toBeVisible({
    timeout: 30_000,
  });

  // The card names the key as a person reads it.
  const list = page.getByRole('list', { name: 'Changes' });
  const row = list.locator('[data-kind="sshKey"]');
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  await expect(
    row.getByText(`New SSH key for root: ED25519 ${planted.fingerprint} comment 'attacker-laptop'`),
  ).toBeVisible();
  await expect(row.getByText('Critical')).toBeVisible();

  // "This was me", with a note, after the step-up.
  await row.getByRole('button', { name: 'This was me' }).click();
  const dialog = page.getByRole('dialog', { name: 'Was this change you?' });
  await dialog.getByLabel(/Note/).fill('My new laptop');
  await dialog.getByRole('button', { name: 'Yes, this was me' }).click();
  const empty = page.getByText(/Nothing changed since the baseline was taken/);
  await stepUpIfAsked(page, empty);
  await expect(empty).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('list', { name: 'What the core watches' })).toContainText(
    '/etc/ld.so.preload',
  );

  // It stays settled on the next check, and All shows who accepted it with the note.
  await page.getByRole('button', { name: 'Check now' }).click();
  await expect(empty).toBeVisible();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  const settled = page.getByRole('list', { name: 'Changes' }).locator('[data-kind="sshKey"]');
  await expect(settled.getByText('My new laptop')).toBeVisible({ timeout: 30_000 });
  await expect(settled.getByText('This was me')).toBeVisible();
});

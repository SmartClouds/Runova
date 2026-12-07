import { expect, type Page, test } from '@playwright/test';
import { type LaunchedApp, launchApp } from './app';
import { type DevHost, dotnetAvailable, startDevHost } from './devHost';
import { devPost, signIn } from './devTraffic';

/**
 * The SSH guard (T031) against the DevHost: the DevHost writes wrong SSH passwords from one address
 * into its pretend sshd log and has the guard read them at once. The guard raises its alert (the
 * DevHost's sshd accepts passwords), the inbox entry opens the SSH sign-ins tab, the card shows the
 * count, the address and the user name tried with the password banner, and an Admin blocks the
 * address at the pretend firewall and lets it back in.
 */

test.skip(!dotnetAvailable(), 'needs the .NET SDK to build the server core DevHost');

/** The DevHost's default guesser, which is not the address the app connects from. */
const GUESSER = '198.51.100.24';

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

test('SSH password guessing raises the alert, shows on the card, and the guesser is blocked and let back in', async () => {
  test.setTimeout(300_000);
  if (!devHost) throw new Error('The DevHost did not start');
  launched = await launchApp({
    settings: {},
    env: { RUNOVA_DEPLOY_DEV_CORE: String(devHost.port) },
  });
  const { page } = launched;
  await signIn(page);

  // One more wrong password than the guard allows, from one address, read at once.
  const seeded = await devPost<{ added: number }>(devHost.port, '/dev/ssh/failures', {
    address: GUESSER,
    user: 'oracle',
  });
  expect(seeded.added).toBe(11);

  // The inbox names it, and the entry opens the SSH sign-ins tab.
  const title = /^Someone is guessing SSH passwords on /;
  await expect
    .poll(async () => (await inbox(page)).find((entry) => title.test(entry.title))?.title, {
      timeout: 60_000,
    })
    .toMatch(title);
  const entry = (await inbox(page)).find((item) => title.test(item.title));
  expect(entry?.route).toContain('view=security&tab=ssh');
  await page.evaluate((route) => {
    window.location.hash = `#${route}`;
  }, entry?.route ?? '');

  // The card: the count, the address, the user name tried, and the banner about passwords.
  await expect(page.getByRole('tab', { name: 'SSH sign-ins' })).toHaveAttribute(
    'data-state',
    'active',
    { timeout: 30_000 },
  );
  const addresses = page.getByRole('table', { name: 'Addresses that guessed' });
  const row = addresses.getByRole('row').filter({ hasText: GUESSER });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText('11');
  await expect(page.getByRole('list', { name: 'User names tried' })).toContainText('oracle');
  await expect(page.getByText(/^sshd on DevHost still accepts passwords/)).toBeVisible();
  await expect(page.getByText('No address is blocked from SSH.')).toBeVisible();

  // Block: the preview says what happens, then the firewall drops the address.
  await row.getByRole('button', { name: `Block ${GUESSER}` }).click();
  const confirm = page.getByRole('dialog', { name: `Block ${GUESSER} from SSH?` });
  await expect(confirm).toContainText('The block ends by itself.');
  await confirm.getByRole('button', { name: 'Block', exact: true }).click();
  const blocked = page.getByRole('table', { name: 'Blocked from SSH' });
  await expect(blocked.getByText(GUESSER, { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(blocked).toContainText('Guessed 11 SSH passwords');
  await expect(row).toContainText('Blocked', { timeout: 30_000 });

  // Unblock asks too, then the list is empty again.
  await blocked.getByRole('button', { name: `Unblock ${GUESSER}` }).click();
  const letIn = page.getByRole('dialog', { name: `Let ${GUESSER} back in?` });
  await letIn.getByRole('button', { name: 'Unblock', exact: true }).click();
  await expect(page.getByText('No address is blocked from SSH.')).toBeVisible({ timeout: 30_000 });
  await expect(row.getByRole('button', { name: `Block ${GUESSER}` })).toBeVisible();
});

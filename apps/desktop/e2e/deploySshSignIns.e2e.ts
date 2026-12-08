import { expect, type Locator, type Page, test } from '@playwright/test';
import { type LaunchedApp, launchApp } from './app';
import { type DevHost, dotnetAvailable, startDevHost } from './devHost';
import { DEV_PASSWORD, devPost, openSection, signIn } from './devTraffic';
import { type FakeTelegramApi, startFakeTelegramApi } from './fakeTelegramApi';

/**
 * SSH sign-ins (T033) against the DevHost, which writes accepted sign-ins into its pretend sshd log
 * and has the guard read them at once. An Owner sets Telegram up; the first sign-in of `deploy`
 * (from the Netherlands) is a new place, a second one from the same network is not and stays
 * quiet, and one from Brazil is a new country: the fake Bot API gets a warning naming Brazil and
 * the address. The inbox entry opens the SSH tab, the card marks the Brazilian sign-in as a new
 * place, its address opens with its sign-ins, and an Admin blocks it with T031's block.
 */

test.skip(!dotnetAvailable(), 'needs the .NET SDK to build the server core DevHost');

const TOKEN = '7700000002:AAHe2eSshSignIns9v2Lw8YtPz5rNc4mBq7s';
const CHAT = '-1001234567891';
const KEY = 'ED25519 SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU';
/** Not the DevHost's own app address (203.0.113.50), which stays quiet by design. */
const HOME = '198.51.100.24';
const HOME_AGAIN = '198.51.100.30';
const FAR = '192.0.2.77';

let devHost: DevHost | undefined;
let telegram: FakeTelegramApi | undefined;
let launched: LaunchedApp | undefined;

test.beforeAll(async () => {
  test.setTimeout(300_000);
  telegram = await startFakeTelegramApi();
  devHost = await startDevHost({
    args: [`--Core:Telegram:ApiBase=http://127.0.0.1:${telegram.port}/`],
  });
});

test.afterAll(async () => {
  devHost?.stop();
  await telegram?.stop();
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

async function stepUpIfAsked(page: Page, done: Locator): Promise<void> {
  const proof = page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(proof.or(done)).toBeVisible({ timeout: 30_000 });
  if (await proof.isVisible()) {
    await proof.getByLabel('Password', { exact: true }).fill(DEV_PASSWORD);
    await proof.getByRole('button', { name: 'Confirm' }).click();
  }
}

function seed(port: number, body: Record<string, string>): Promise<{ added: number }> {
  return devPost<{ added: number }>(port, '/dev/ssh/sign-ins', body);
}

function sent(text: string): string | undefined {
  return telegram?.messages.find((message) => message.text.includes(text))?.text;
}

test('a sign-in from a new country reaches Telegram, is marked on the card, and its address is blocked', async () => {
  test.setTimeout(300_000);
  if (!devHost || !telegram) throw new Error('The DevHost or the fake Telegram did not start');
  launched = await launchApp({
    settings: {},
    env: { RUNOVA_DEPLOY_DEV_CORE: String(devHost.port) },
  });
  const { page } = launched;
  await signIn(page);

  // Telegram, set up by the Owner.
  await openSection(page, 'Notifications');
  await expect(page.getByText('Not set up', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('switch', { name: 'SSH sign-ins' })).toBeChecked();
  await page.getByLabel('Server name', { exact: true }).fill('e2e-box');
  await page.getByLabel('Bot token', { exact: true }).fill(TOKEN);
  await page.getByLabel('Chat ID', { exact: true }).fill(CHAT);
  await page.getByRole('button', { name: 'Turn on Telegram alerts' }).click();
  const waiting = page.getByText('On, nothing sent yet', { exact: true });
  await stepUpIfAsked(page, waiting);
  await expect(waiting).toBeVisible({ timeout: 30_000 });

  // The first sign-in of deploy is a new place: there is none before it.
  await seed(devHost.port, { address: HOME, user: 'deploy', key: KEY, country: 'NL' });
  await expect
    .poll(() => sent(`deploy signed in from ${HOME}`), { timeout: 60_000 })
    .toContain('This is the first sign-in this server has seen for deploy.');

  // The same network again is known, so it stays quiet; Brazil is a new country.
  await seed(devHost.port, { address: HOME_AGAIN, user: 'deploy', key: KEY, country: 'NL' });
  await seed(devHost.port, { address: FAR, user: 'deploy', method: 'password', country: 'BR' });
  await expect.poll(() => sent(`deploy signed in from ${FAR}`), { timeout: 60_000 }).toBeTruthy();
  const far = sent(`deploy signed in from ${FAR}`) ?? '';
  expect(far).toMatch(/^🟠 Warning on e2e-box: SSH sign-in from a new place\n/);
  expect(far).toContain(`deploy signed in from ${FAR} (Brazil) with a password.`);
  expect(far).toContain('deploy never signed in from Brazil before.');
  expect(far).toContain(`Not you? Block ${FAR} in Runova`);
  expect(sent(HOME_AGAIN)).toBeUndefined();

  // The inbox names it and opens the SSH tab.
  const title = /^SSH sign-in from a new place on /;
  await expect
    .poll(async () => (await inbox(page)).filter((entry) => title.test(entry.title)).length, {
      timeout: 60_000,
    })
    .toBe(2);
  const entry = (await inbox(page)).find((item) => title.test(item.title));
  expect(entry?.route).toContain('view=security&tab=ssh');
  await page.evaluate((route) => {
    window.location.hash = `#${route}`;
  }, entry?.route ?? '');

  // The card: newest first, the Brazilian sign-in marked, the known one not.
  const table = page.getByRole('table', { name: 'SSH sign-ins' });
  const farRow = table.getByRole('row').filter({ hasText: FAR });
  await expect(farRow).toBeVisible({ timeout: 30_000 });
  await expect(farRow).toContainText('New place');
  await expect(farRow).toContainText('Brazil');
  await expect(farRow).toContainText('Password');
  const knownRow = table.getByRole('row').filter({ hasText: HOME_AGAIN });
  await expect(knownRow).toContainText('Key');
  await expect(knownRow).not.toContainText('New place');

  // Its address: the sign-ins from it, no key logged, and Block.
  await farRow.getByRole('button', { name: `Details for ${FAR}` }).click();
  const dialog = page.getByRole('dialog', { name: FAR });
  await expect(dialog).toContainText('never signed in from this country before');
  await expect(dialog).toContainText('sshd did not log which key was used.');
  await expect(dialog.getByRole('table', { name: 'Sign-ins from this address' })).toContainText(
    'deploy',
  );
  await dialog.getByRole('button', { name: `Block ${FAR}` }).click();
  const confirm = page.getByRole('dialog', { name: `Block ${FAR} from SSH?` });
  await confirm.getByRole('button', { name: 'Block', exact: true }).click();
  await expect(dialog.getByText(/Blocked from SSH, ends/)).toBeVisible({ timeout: 30_000 });
});

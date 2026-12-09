import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { type LaunchedApp, launchApp } from './app';
import { type DevHost, dotnetAvailable, startDevHost } from './devHost';
import { DEV_PASSWORD, openSection, signIn } from './devTraffic';

/**
 * Shared blocklists (T039) against the DevHost: a list server of the test's own stands in for the
 * providers, the Owner turns FireHOL level 1 on (accepting its terms, with a step-up), the core
 * downloads and filters it, and the address check names FireHOL for a listed address and no list
 * for one it does not hold.
 */

test.skip(!dotnetAvailable(), 'needs the .NET SDK to build the server core DevHost');

/** What the pretend FireHOL serves: two networks in use, and a private range the core leaves out. */
const FIREHOL = [
  '#',
  '# firehol_level1',
  '#',
  '45.148.10.0/24',
  '50.16.16.211',
  '10.0.0.0/8',
  '',
].join('\n');

let lists: Server | undefined;
let devHost: DevHost | undefined;
let launched: LaunchedApp | undefined;

test.beforeAll(async () => {
  test.setTimeout(300_000);
  lists = createServer((request, response) => {
    if (request.url === '/firehol-level1') {
      response.writeHead(200, { 'content-type': 'text/plain', etag: '"e2e-1"' });
      response.end(FIREHOL);
      return;
    }
    response.writeHead(503);
    response.end();
  });
  await new Promise<void>((resolve) => lists?.listen(0, '127.0.0.1', resolve));
  const { port } = lists.address() as AddressInfo;
  devHost = await startDevHost({
    args: [`--DevHost:BlocklistBaseUrl=http://127.0.0.1:${port}/`],
  });
});

test.afterAll(async () => {
  devHost?.stop();
  await new Promise<void>((resolve) => (lists ? lists.close(() => resolve()) : resolve()));
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** Answers the step-up dialog when the core asks for one, or returns once `done` is on screen. */
async function stepUpIfAsked(page: Page, done: Locator): Promise<void> {
  const proof = page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(proof.or(done)).toBeVisible({ timeout: 30_000 });
  if (await proof.isVisible()) {
    await expect(proof).toContainText('Accepting the terms of FireHOL level 1');
    await proof.getByLabel('Password', { exact: true }).fill(DEV_PASSWORD);
    await proof.getByRole('button', { name: 'Confirm' }).click();
  }
}

test('the Owner turns FireHOL on and the address check names it', async () => {
  test.setTimeout(300_000);
  if (!devHost) throw new Error('The DevHost did not start');
  launched = await launchApp({
    settings: {},
    env: { RUNOVA_DEPLOY_DEV_CORE: String(devHost.port) },
  });
  const { page } = launched;
  await signIn(page);
  await openSection(page, 'Security');
  await page.getByRole('tab', { name: 'Blocklists' }).click();

  const card = page.getByRole('list', { name: 'Blocklists' });
  const firehol = card.getByRole('listitem').filter({ hasText: 'FireHOL level 1' });
  await expect(firehol.getByText('Off', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(firehol.getByRole('button', { name: /Terms of use/ })).toBeVisible();

  // Turning it on accepts the terms, then asks for the password.
  await firehol.getByRole('switch', { name: 'Turn on FireHOL level 1' }).click();
  const confirm = page.getByRole('dialog', { name: 'Turn on FireHOL level 1?' });
  await expect(confirm).toContainText('you accept the terms of use of FireHOL level 1');
  await confirm.getByRole('button', { name: 'Accept the terms and turn on' }).click();
  const inUse = firehol.getByText('In use', { exact: true });
  await stepUpIfAsked(page, inUse);

  // Two networks in use; the private range is left out and says why.
  await expect(inUse).toBeVisible({ timeout: 60_000 });
  await expect(firehol.getByText('2 of 3 blocked')).toBeVisible();
  await expect(firehol.getByText('Left out: 1 private or reserved')).toBeVisible();

  // The check names FireHOL for a listed address, and no list for another.
  const address = page.getByLabel('Check an address');
  await address.fill('45.148.10.77');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  const found = page.getByRole('list', { name: 'Lists holding the address' });
  await expect(found).toContainText('FireHOL level 1');
  await expect(found).toContainText('45.148.10.0/24');
  await expect(found).toContainText('Refused by nginx');

  await address.fill('198.51.100.20');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.getByText('No list you use holds 198.51.100.20.')).toBeVisible();
});

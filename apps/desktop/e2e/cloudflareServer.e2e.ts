import { expect, type Page, test } from '@playwright/test';
import { type LaunchedApp, launchApp } from './app';
import { type DevHost, dotnetAvailable, startDevHost } from './devHost';
import {
  E2E_CLOUDFLARE_TOKEN,
  type FakeCloudflareServer,
  openZone,
  startFakeCloudflare,
} from './fakeCloudflareServer';

/**
 * Cloudflare and a server together (E14 T6, T7) in the built app: the recorded Cloudflare fake
 * on loopback stands in for api.cloudflare.com, and the DevHost runs the real core with a pretend
 * firewall. The account token is saved, a zone-scoped DNS token is made and sent to the DevHost
 * (which never shows it back), and the DevHost is locked to Cloudflare's ranges with the
 * firewall's own countdown, kept over a new connection. Then the DevHost goes behind a Cloudflare
 * Tunnel (E95): made at the fake, connected by the DevHost's pretend cloudflared, its names
 * routed, its web ports closed with the countdown, and turned off again. Last, secure access (E186)
 * runs up to its proof: nobody can reach the DevHost through a domain, so it has to stop there with
 * every port still open, and undo what it made.
 */

test.skip(!dotnetAvailable(), 'needs the .NET SDK to build the server core DevHost');

const DEV_PASSWORD = 'runova-local-password';

let devHost: DevHost | undefined;
let cloudflare: FakeCloudflareServer | undefined;
let launched: LaunchedApp | undefined;

test.beforeAll(async () => {
  test.setTimeout(300_000);
  devHost = await startDevHost();
  cloudflare = await startFakeCloudflare();
});

test.afterAll(async () => {
  devHost?.stop();
  await cloudflare?.close();
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

async function saveToken(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Cloudflare: domains and DNS/ }).click();
  await page.getByLabel('API token').fill(E2E_CLOUDFLARE_TOKEN);
  await page.getByRole('button', { name: 'Save and check' }).click();
  await openZone(page);
}

async function openFirewall(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Servers' })
    .getByRole('button', { name: /DevHost/ })
    .click();
  await page
    .getByRole('navigation', { name: 'Server sections' })
    .getByRole('button', { name: 'Firewall' })
    .click();
}

async function keepChange(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Keep changes' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Keep changes' }).click();
}

async function signIn(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Deploy' }).click();
  await expect(page.getByText('Sign in to manage this core.')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in to DevHost' });
  await dialog.getByLabel('Password', { exact: true }).fill(DEV_PASSWORD);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(/Signed in as/)).toBeVisible();
}

test('sends the DevHost a DNS token and locks it to Cloudflare', async () => {
  test.setTimeout(240_000);
  if (!devHost || !cloudflare) throw new Error('DevHost or the Cloudflare fake did not start');
  launched = await launchApp({
    settings: {},
    env: {
      RUNOVA_DEPLOY_DEV_CORE: String(devHost.port),
      RUNOVA_E2E_CLOUDFLARE_API: cloudflare.base,
    },
  });
  const { page } = launched;
  await signIn(page);

  // The account token, checked against the recorded API.
  await page.getByRole('button', { name: /Cloudflare: domains and DNS/ }).click();
  await page.getByLabel('API token').fill(E2E_CLOUDFLARE_TOKEN);
  await page.getByRole('button', { name: 'Save and check' }).click();
  await openZone(page);

  // A DNS token for the zone, made with the account token and sent to the DevHost.
  await page.getByRole('tab', { name: 'Servers' }).click();
  const servers = page.getByRole('list', { name: 'Servers' });
  await expect(servers.getByText('No DNS token for example.com')).toBeVisible({ timeout: 30_000 });
  await servers.getByRole('button', { name: 'Make a DNS token' }).click();
  await expect(servers.getByText(/Holds a DNS token/)).toBeVisible({ timeout: 30_000 });
  const minted = cloudflare.fake.requests.find(
    (request) => request.path === '/user/tokens' && request.method === 'POST',
  );
  expect(minted).toBeTruthy();
  expect(Object.keys(cloudflare.fake.tokens)).toHaveLength(2);

  // The origin lock on the DevHost's firewall, kept from the countdown banner.
  await openFirewall(page);
  await page.getByRole('radio', { name: 'Cloudflare IPs only' }).click();
  await expect(page.getByText('Off: every address reaches ports 80 and 443')).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole('button', { name: 'Lock to Cloudflare' }).click();
  const review = page.getByRole('dialog', { name: /Lock DevHost to Cloudflare/ });
  await expect(review.getByText(/firewall commands/)).toBeVisible({ timeout: 30_000 });
  await review.getByRole('button', { name: 'Lock to Cloudflare' }).click();
  await expect(page.getByRole('button', { name: 'Keep changes' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Keep changes' }).click();
  await expect(page.getByText('On: only Cloudflare reaches ports 80 and 443')).toBeVisible({
    timeout: 60_000,
  });
});

test('puts the DevHost behind a Cloudflare Tunnel and turns it off again', async () => {
  test.setTimeout(240_000);
  if (!devHost || !cloudflare) throw new Error('DevHost or the Cloudflare fake did not start');
  launched = await launchApp({
    settings: {},
    env: {
      RUNOVA_DEPLOY_DEV_CORE: String(devHost.port),
      RUNOVA_E2E_CLOUDFLARE_API: cloudflare.base,
    },
  });
  const { page } = launched;
  await signIn(page);
  await saveToken(page);
  await openFirewall(page);

  // The tunnel hands every request to nginx, so nginx has to be Runova's first.
  await page
    .getByRole('navigation', { name: 'Server sections' })
    .getByRole('button', { name: 'Websites' })
    .click();
  const setUpNginx = page.getByRole('button', { name: /Set up nginx for Runova|Install nginx/ });
  await expect(setUpNginx.or(page.getByText('Managed by Runova'))).toBeVisible({ timeout: 30_000 });
  if (await setUpNginx.isVisible()) {
    await setUpNginx.click();
    const job = page
      .getByRole('dialog')
      .filter({ has: page.getByRole('log', { name: 'Job log' }) });
    await expect(job.getByRole('status')).toHaveText(/Done/, { timeout: 60_000 });
    await job.getByRole('button', { name: 'Close' }).last().click();
    await expect(page.getByText('Managed by Runova')).toBeVisible({ timeout: 30_000 });
  }
  await page
    .getByRole('navigation', { name: 'Server sections' })
    .getByRole('button', { name: 'Firewall' })
    .click();

  await page.getByRole('radio', { name: 'Cloudflare Tunnel' }).click();
  await expect(page.getByText('Off: no tunnel on this server')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Set up tunnel' }).click();
  const setup = page.getByRole('dialog', { name: /behind a Cloudflare Tunnel/ });
  await expect(setup.getByRole('region', { name: 'Firewall commands' })).toBeVisible({
    timeout: 30_000,
  });
  const lost = setup.getByRole('checkbox', { name: /stops? answering/ });
  if (await lost.isVisible()) await lost.check();
  await setup.getByRole('button', { name: 'Set up tunnel' }).click();
  await keepChange(page);
  await expect(
    page.getByText('On: no open web ports, everything comes through the tunnel'),
  ).toBeVisible({
    timeout: 60_000,
  });
  const tunnel = [...cloudflare.fake.tunnels.values()][0];
  expect(tunnel?.configSrc).toBe('cloudflare');
  expect(JSON.stringify(tunnel?.config)).toContain('http://127.0.0.2:');

  // The Firewall section has a Turn off of its own; this one is the tunnel card's.
  const card = page
    .getByText('How Cloudflare reaches this server')
    .locator('xpath=ancestor::*[.//button[normalize-space()="Turn off"]][1]');
  await card.getByRole('button', { name: 'Turn off' }).click();
  const off = page.getByRole('dialog', { name: /Turn the tunnel off/ });
  await off.getByRole('button', { name: 'Turn off' }).click();
  await keepChange(page);
  await expect(page.getByText('Off: no tunnel on this server')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => tunnel?.deleted, { timeout: 30_000 }).toBe(true);
});

test('stops secure access before any port closes when the domain cannot be reached', async () => {
  test.setTimeout(240_000);
  if (!devHost || !cloudflare) throw new Error('DevHost or the Cloudflare fake did not start');
  launched = await launchApp({
    settings: {},
    env: {
      RUNOVA_DEPLOY_DEV_CORE: String(devHost.port),
      RUNOVA_E2E_CLOUDFLARE_API: cloudflare.base,
    },
  });
  const { page } = launched;
  await signIn(page);
  await saveToken(page);
  await page
    .getByRole('navigation', { name: 'Servers' })
    .getByRole('button', { name: /DevHost/ })
    .click();
  const sections = page.getByRole('navigation', { name: 'Server sections' });
  await sections.getByRole('button', { name: 'Security' }).click();
  await page.getByRole('tab', { name: 'Connection' }).click();

  await expect(page.getByLabel('Name for this server')).toHaveValue('runova-devhost', {
    timeout: 30_000,
  });
  await expect(page.getByText('runova-devhost.example.com is free')).toBeVisible();
  await page.getByRole('button', { name: 'Turn on secure access' }).click();
  const proof = page.getByRole('dialog', { name: 'Confirm it is you' });
  const steps = page.getByRole('list', { name: 'Steps' });
  await expect(proof.or(steps)).toBeVisible({ timeout: 30_000 });
  if (await proof.isVisible()) {
    await proof.getByLabel('Password', { exact: true }).fill(DEV_PASSWORD);
    await proof.getByRole('button', { name: 'Confirm' }).click();
  }

  await expect(steps.getByText(/No port was closed/)).toBeVisible({ timeout: 90_000 });
  const names = () =>
    [...(cloudflare?.fake.zones.values() ?? [])].flatMap((zone) =>
      zone.records.map((record) => record.name),
    );
  expect(names()).toContain('runova-devhost.example.com');
  await sections.getByRole('button', { name: 'Firewall' }).click();
  await expect(page.getByText(/ports 80 and 443 are still open to everyone/)).toBeVisible({
    timeout: 30_000,
  });

  await sections.getByRole('button', { name: 'Security' }).click();
  await page.getByRole('tab', { name: 'Connection' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByLabel('Name for this server')).toBeVisible({ timeout: 60_000 });
  expect(names()).not.toContain('runova-devhost.example.com');
});

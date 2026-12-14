import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type { PinnedImage } from '@runova/core';
import { Stand } from '../../mail/web/e2e/server';
import { type LaunchedApp, launchApp } from './app';
import { type DevHost, dotnetAvailable, startDevHost } from './devHost';
import {
  E2E_CLOUDFLARE_TOKEN,
  type FakeCloudflareServer,
  startFakeCloudflare,
} from './fakeCloudflareServer';
import { APP_ROOT } from './paths';

/**
 * Mail from nothing to a domain that receives (E161), against a real server core and a real mail
 * server. The core's Docker is pretended, so the test starts the mail server where the core would
 * have, with the code the app made up for it. The app makes its Cloudflare token, the address and
 * the owner by itself, and the panel in the app adds the domain.
 */

test.skip(!dotnetAvailable(), 'needs the .NET SDK to build the servers');

const MAIL = join(APP_ROOT, '..', 'mail');
const DEV_PASSWORD = 'runova-local-password';
const MAIL_IMAGE: PinnedImage = {
  repository: 'ghcr.io/aminsafaei/runova-mail',
  tag: '4.9.0',
  digest: `sha256:${'a'.repeat(64)}`,
  platforms: ['linux/amd64'],
  source: 'ghcr',
  publisher: 'Runova',
  resolvedAt: '2026-12-14',
};

let devHost: DevHost;
let cloudflare: FakeCloudflareServer;
let stand: Stand | undefined;
let launched: LaunchedApp | undefined;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

/** Set SHOTS to a folder to keep a picture of each step. */
async function shot(page: Page, name: string): Promise<void> {
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}.png`) });
}

/** The code in the settings of the app the core was given. Undefined while it has none. */
function setupCode(): string | undefined {
  const stacks = join(devHost.data, 'stacks');
  try {
    return readdirSync(stacks, { recursive: true, encoding: 'utf-8' })
      .filter((path) => path.endsWith('.env'))
      .map(
        (path) =>
          readFileSync(join(stacks, path), 'utf-8').match(
            /^MAIL_SETUP_CODE=["']?([^"'\r\n]+)/m,
          )?.[1],
      )
      .find(Boolean);
  } catch {
    return undefined;
  }
}

test.beforeAll(async () => {
  test.setTimeout(300_000);
  execFileSync('dotnet', ['build', join(MAIL, Stand.project), '--nologo', '-v', 'quiet'], {
    stdio: 'inherit',
  });
  devHost = await startDevHost();
  cloudflare = await startFakeCloudflare({
    onToken: async (value) => {
      await stand?.acceptToken(value);
    },
  });
});

test.afterEach(async () => {
  await launched?.close();
  await stand?.stop();
  launched = undefined;
  stand = undefined;
});

test.afterAll(async () => {
  devHost?.stop();
  await cloudflare?.close();
});

test('installs a mail server with one press and adds a domain with another', async () => {
  test.setTimeout(240_000);
  const port = await freePort();
  launched = await launchApp({
    settings: {},
    env: {
      RUNOVA_DEPLOY_DEV_CORE: String(devHost.port),
      RUNOVA_DEPLOY_DEV_MAIL: String(port),
      RUNOVA_E2E_CLOUDFLARE_API: cloudflare.base,
      RUNOVA_E2E_MAIL_IMAGE: JSON.stringify(MAIL_IMAGE),
    },
  });
  const { page } = launched;

  await page.getByRole('link', { name: 'Deploy' }).click();
  await expect(page.getByText('Sign in to manage this core.')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in to DevHost' });
  await dialog.getByLabel('Password', { exact: true }).fill(DEV_PASSWORD);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(/Signed in as/)).toBeVisible();

  // Mail sends whoever has no Cloudflare yet to the page for it.
  await page.getByRole('link', { name: 'Mail', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Connect Cloudflare' })).toBeVisible();
  await shot(page, '1-nothing');
  await page.getByRole('button', { name: 'Connect Cloudflare' }).click();
  await page.getByLabel('API token').fill(E2E_CLOUDFLARE_TOKEN);
  await page.getByRole('button', { name: 'Save and check' }).click();
  await expect(page.getByText('Pick a domain to manage')).toBeVisible();

  await page.getByRole('link', { name: 'Mail', exact: true }).click();
  await expect(page.getByText('The mail server gets the address mail.example.com.')).toBeVisible();
  await page.getByLabel('Your name').fill('Sam');
  await page.getByLabel('Email address').fill('sam@example.org');
  await page.getByLabel('Password', { exact: true }).fill('correct horse battery staple');
  await shot(page, '2-form');
  await page.getByRole('button', { name: 'Install', exact: true }).click();
  // The server asks for its password again before anything is put there.
  const confirm = page.getByRole('dialog', { name: 'Confirm it is you' });
  await confirm.getByLabel('Password', { exact: true }).fill(DEV_PASSWORD);
  await confirm.getByRole('button', { name: 'Confirm' }).click();
  const steps = page.getByRole('list', { name: 'Install steps' });
  await expect(steps.getByText('The mail server and its storage')).toBeVisible();

  await expect.poll(setupCode, { timeout: 60_000 }).toBeTruthy();
  await shot(page, '3-steps');
  stand = await Stand.start(MAIL, [`--port=${port}`, `--code=${setupCode()}`]);
  await stand.addZone('example.com');

  // The guide opens by itself, with Cloudflare and the address done.
  await expect(page.getByRole('heading', { name: 'Set up your mail server' })).toBeVisible({
    timeout: 60_000,
  });
  await expect
    .poll(() => stand?.records('example.com'))
    .toEqual([expect.stringContaining('mail.example.com')]);

  await shot(page, '4-guide');

  const panel = page.getByRole('navigation', { name: 'Mail server' });
  await panel.getByRole('button', { name: 'Domains' }).click();
  const domain = page.getByRole('listitem').filter({ hasText: 'example.com' });
  await domain.getByRole('button', { name: /^Add/ }).click();
  await expect.poll(async () => (await stand?.records('example.com'))?.join('\n')).toContain('MX');
  await shot(page, '5-domains');

  // What the app keeps is enough to come back to the same place.
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await page.getByRole('link', { name: 'Mail', exact: true }).click();
  await expect(panel).toBeVisible();
  await page.getByRole('button', { name: /^Mail server / }).click();
  await page.getByRole('menuitem', { name: 'Disconnect' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByText('Your own email server')).toBeVisible();
});

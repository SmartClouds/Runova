import { expect, type Page, test } from '@playwright/test';
import { type LaunchedApp, launchApp } from './app';
import { type DevHost, dotnetAvailable, startDevHost } from './devHost';
import { addSites, devPost, openSection, setStatistics, signIn } from './devTraffic';

/**
 * The firewall for requests (T041) against the DevHost: an Admin installs it from a site's
 * Security tab, turns the site on in Detect only and applies it, the DevHost writes what the
 * firewall would have refused, the list shows it, "Allow this here" previews the scoped exclusion
 * and adds it, and switching to Block warns first because the requests looked like normal visitors.
 */

test.skip(!dotnetAvailable(), 'needs the .NET SDK to build the server core DevHost');

const BLOG = 'blog.example.com';
const BLOG_ID = 'blog-example-com';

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

async function saveAndApply(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Save changes/ }).click();
  const bar = page.getByRole('region', { name: 'Apply changes' });
  await expect(bar.getByText(/Saved changes are waiting/)).toBeVisible({ timeout: 30_000 });
  await bar.getByRole('button', { name: /Apply changes/ }).click();
  await expect(bar).toBeHidden({ timeout: 60_000 });
}

test('from what Detect only found to an exclusion and Block', async () => {
  test.setTimeout(300_000);
  if (!devHost) throw new Error('The DevHost did not start');
  launched = await launchApp({
    settings: {},
    env: { RUNOVA_DEPLOY_DEV_CORE: String(devHost.port) },
  });
  const { page } = launched;
  await signIn(page);
  await addSites(page, [BLOG]);
  // Statistics on turns attack detection on, which reads what the firewall finds.
  await openSection(page, 'Traffic');
  await setStatistics(page, true);

  await openSection(page, 'Websites');
  await page
    .getByRole('button', { name: new RegExp(`^${BLOG.replaceAll('.', '\\.')}`) })
    .first()
    .click();
  await page.getByRole('tab', { name: 'Security' }).click();
  const section = page.getByRole('region', { name: 'Firewall for requests' });

  // Not on the server yet: install it, a job.
  await section.getByRole('button', { name: 'Install the firewall' }).click();
  const job = page.getByRole('dialog').filter({ has: page.getByRole('log', { name: 'Job log' }) });
  await expect(job.getByRole('status')).toHaveText(/Done/, { timeout: 120_000 });
  await job.getByRole('button', { name: 'Close' }).last().click();
  await expect(job).toBeHidden();
  await expect(section.getByText('Core Rule Set 4.31.0')).toBeVisible({ timeout: 30_000 });

  // A new site is Off, and Block waits for Detect only.
  const modes = section.getByRole('radiogroup', { name: 'Firewall mode' });
  await expect(modes.getByRole('radio', { name: /^Off/ })).toHaveAttribute('aria-checked', 'true');
  await expect(modes.getByRole('radio', { name: /^Block/ })).toBeDisabled();
  await modes.getByRole('radio', { name: /^Detect only/ }).click();
  await saveAndApply(page);
  await expect(modes.getByRole('radio', { name: /^Block/ })).toBeEnabled({ timeout: 30_000 });

  // Requests the firewall would have refused, from a visitor that looks normal.
  await devPost(devHost.port, '/dev/sites/waf', { siteId: BLOG_ID, count: 3 });
  const found = section.getByRole('list', { name: 'Would have been blocked' });
  await expect(async () => {
    await section.getByRole('button', { name: 'Read again' }).click();
    await expect(found).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  await expect(found.getByText('/search', { exact: true })).toBeVisible();
  await expect(found.getByText('942100', { exact: true })).toBeVisible();

  // Allow this here: the preview first, then the exclusion on the site.
  await section.getByRole('button', { name: 'Allow this here: 942100 on /search' }).click();
  const allow = page.getByRole('dialog', { name: 'Allow this here' });
  await expect(
    allow.getByText('Rule 942100 no longer checks requests under /search.'),
  ).toBeVisible();
  await expect(allow.getByText(/SecRule REQUEST_FILENAME "@beginsWith \/search"/)).toBeVisible();
  await allow.getByRole('button', { name: 'Add exclusion' }).click();
  await expect(allow).toBeHidden();
  await expect(
    section
      .getByRole('list', { name: 'Exclusions' })
      .getByText('Rule 942100 no longer checks requests under /search.'),
  ).toBeVisible();

  // Block warns first: those requests looked like normal visitors.
  await modes.getByRole('radio', { name: /^Block/ }).click();
  const warning = page.getByRole('dialog', { name: 'Switch to Block?' });
  await expect(warning.getByText(/came from visitors who look normal/)).toBeVisible();
  await warning.getByRole('button', { name: 'Switch to Block' }).click();
  await expect(modes.getByRole('radio', { name: /^Block/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await saveAndApply(page);
  await expect(page.getByRole('region', { name: 'Apply changes' })).toBeHidden();
});

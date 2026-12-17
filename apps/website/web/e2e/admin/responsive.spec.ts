import type { Page } from '@playwright/test';
import { apiCall, expect, test, uniqueTitle } from './fixtures';

// The admin on a phone: nothing scrolls sideways, the menu is a drawer, and a list's rows are
// cards that can still be selected and acted on.
test.use({ storageState: async ({ adminSession }, use) => use(adminSession) });

const PAGES = [
  '/admin',
  '/admin/news',
  '/admin/news/new',
  '/admin/blog',
  '/admin/blog/new',
  '/admin/reports',
  '/admin/users',
  '/admin/users/new',
  '/admin/plans',
  '/admin/plans/payments',
  '/admin/plans/settings',
  '/admin/monitoring-nodes',
  '/admin/api-clients',
  '/admin/api-clients/new',
  '/admin/settings',
  '/admin/settings/analytics',
];

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function fits(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('Loading.')).toHaveCount(0);
  await expect.poll(() => sideways(page), path).toBeLessThanOrEqual(0);
}

// Rows with long words, which are what widens a page. Made once for each worker.
const wide = { clientId: '', adminId: '' };

test.beforeAll(async ({ owner }) => {
  const long = uniqueTitle('Wide').replace(/\s+/g, '-');
  await apiCall(owner, 'POST', '/news', {
    slug: long.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    title: `${long}-${'unbroken'.repeat(6)}`,
    summary: 'A draft with a title that has nowhere to break.',
    bodyMarkdown: 'Draft.',
    category: 'release',
    severity: 'info',
    technologies: [],
    cveIds: [],
    cvssScore: null,
    sourceLinks: [],
    tags: [],
    status: 'draft',
    publishedAt: null,
  });
  const created = await apiCall(owner, 'POST', '/api-clients', {
    name: `${long}-${'client'.repeat(6)}`,
    scopes: ['news:write', 'posts:write'],
    ipAllowlist: [],
    expiresAt: null,
  });
  wide.clientId = (await created.json()).client.id;
  const me = await (await owner.get('/api/v1/users?role=Admin&pageSize=1')).json();
  wide.adminId = me.items[0].id;
});

// One test for each page and width, so a slow machine cannot run a single test out of time.
const SIDEWAYS: { name: string; path: () => string }[] = [
  ...PAGES.map((path) => ({ name: path, path: () => path })),
  { name: '/admin/api-clients/:id', path: () => `/admin/api-clients/${wide.clientId}` },
  { name: '/admin/users/:id', path: () => `/admin/users/${wide.adminId}` },
];

for (const width of [320, 390]) {
  for (const { name, path } of SIDEWAYS) {
    test(`${name} does not scroll sideways on a phone ${width} px wide`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await fits(page, path());
    });
  }
}

test('the menu opens as a drawer on a phone and gives focus back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/admin/users');
  const menu = page.getByRole('navigation', { name: 'Admin' });
  await expect(menu).toBeHidden();

  const open = page.getByRole('button', { name: 'Open menu' });
  await open.click();
  const drawer = page.getByRole('dialog', { name: 'Admin menu' });
  await expect(drawer.getByRole('button', { name: 'Close menu' })).toBeFocused();
  await expect(menu).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(open).toBeFocused();

  await open.click();
  await menu.getByRole('link', { name: 'News' }).click();
  await expect(page).toHaveURL(/\/admin\/news$/);
  await expect(menu).toBeHidden();
});

test('an Admin disables a user from their card on a phone, and enables them again', async ({
  page,
  owner,
}) => {
  const name = uniqueTitle('Card');
  const email = `${name.replace(/\W+/g, '-').toLowerCase()}@e2e.runovahq.test`;
  await apiCall(owner, 'POST', '/users', { email, displayName: name, roles: ['Editor'] });

  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`/admin/users?q=${encodeURIComponent(email)}`);

  await page.getByRole('checkbox', { name: `Select ${name}` }).check();
  await page.getByRole('button', { name: 'Disable', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: `Disable ${name}?` });
  await dialog.getByRole('button', { name: 'Disable' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Disabled 1 of 1.' })).toBeVisible();
  const card = page.getByRole('row', { name: new RegExp(email) });
  await expect(card).toContainText('Disabled');

  await page.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Enable' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Enabled 1 of 1.' })).toBeVisible();
  await expect(card).not.toContainText('Disabled');
});

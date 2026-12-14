import { expect, setUp, test } from './stand';

test('from an empty server to one that receives and sends', async ({ page, stand }) => {
  await stand.addZone('example.com');
  await stand.addZone('second.org');
  await setUp(page, stand);

  await page.getByLabel('Cloudflare token').fill(stand.at.cloudflareToken);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByLabel('Address', { exact: true })).toHaveValue('mail.example.com');
  await page.getByRole('button', { name: 'Use this address' }).click();
  await page.getByRole('button', { name: 'Add example.com' }).click();
  await expect(page.getByText('example.com is being set up.')).toBeVisible();
  await page.getByRole('button', { name: 'Go on' }).click();
  await page.getByLabel('2. Paste it here').fill(stand.at.resendKey);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('That is all')).toBeVisible();
  await page.getByRole('button', { name: 'Go to the overview' }).click();

  // A second domain is one press.
  await page.getByLabel('Mail server').getByRole('button', { name: 'Domains' }).click();
  await page.getByRole('button', { name: 'Add second.org' }).click();
  await stand.skip(120);
  await expect(page.getByText('Receives')).toHaveCount(2);
  await expect(page.getByText('Sends', { exact: true })).toHaveCount(2);
  expect((await stand.records('second.org')).join('\n')).toContain('MX second.org');

  await page.getByRole('button', { name: 'second.org' }).click();
  await expect(page).toHaveURL(/\/admin\/domains\/[0-9a-f-]+$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'second.org' })).toBeVisible();
});

test('asks before the mail of another service stops', async ({ page, stand }) => {
  await stand.addZone('example.com');
  await stand.addRecord('example.com', 'MX', 'aspmx.l.google.com', 1);
  await setUp(page, stand);
  await page.getByLabel('Cloudflare token').fill(stand.at.cloudflareToken);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'Use this address' }).click();

  await page.getByRole('button', { name: 'Add example.com' }).click();
  await expect(page.getByText('aspmx.l.google.com')).toBeVisible();
  await page.getByRole('button', { name: 'Leave it as it is' }).click();
  expect((await stand.records('example.com')).join('\n')).toContain('aspmx.l.google.com');

  await page.getByRole('button', { name: 'Add example.com' }).click();
  await page.getByRole('button', { name: 'Replace it' }).click();
  await expect(page.getByText('example.com is being set up.')).toBeVisible();
  expect((await stand.records('example.com')).join('\n')).not.toContain('aspmx.l.google.com');
});

test('gives somebody a mailbox, and they choose their own password', async ({
  page,
  stand,
  browser,
}) => {
  await setUp(page, stand);
  await page.goto(`${stand.at.url}/admin/people`);
  await page.getByRole('button', { name: 'Add somebody' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Kim');
  await page.getByLabel('Email address').fill('kim@example.com');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const password = (await page.locator('[role=dialog] code').textContent()) ?? '';
  await page.getByRole('button', { name: 'I saved it' }).click();
  await expect(page.getByRole('button', { name: 'Kim' })).toBeVisible();

  const other = await (await browser.newContext()).newPage();
  await other.goto(stand.at.url);
  await other.getByLabel('Email address').fill('kim@example.com');
  await other.getByLabel('Password', { exact: true }).fill(password);
  await other.getByRole('button', { name: 'Sign in' }).click();
  await other.getByLabel('Password you were given').fill(password);
  await other.getByLabel('New password').fill('four words of their own');
  await other.getByRole('button', { name: 'Save and go on' }).click();
  await expect(other.getByRole('heading', { name: 'Account' })).toBeVisible();
  await other.close();

  // Removing somebody needs the password again, a while after signing in.
  await stand.skip(20 * 60);
  await page.getByRole('button', { name: 'Kim' }).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('textbox').last().fill('kim@example.com');
  await page.getByRole('button', { name: 'Delete everything' }).click();
  await page.getByLabel('Password', { exact: true }).fill(stand.at.password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/admin\/people$/);
  await expect(page.getByText('Kim is deleted.')).toBeVisible();
});

test('works with the keyboard alone', async ({ page, stand }) => {
  await setUp(page, stand);
  await page.goto(`${stand.at.url}/admin/people`);
  await page.getByRole('button', { name: 'Add somebody' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
  await page.keyboard.type('Robin');
  await page.keyboard.press('Tab');
  await page.keyboard.type('robin@example.com');
  await page.keyboard.press('Enter');
  await expect(page.locator('[role=dialog] code')).toBeVisible();
  await page.getByRole('button', { name: 'I saved it' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Robin' })).toBeVisible();
});

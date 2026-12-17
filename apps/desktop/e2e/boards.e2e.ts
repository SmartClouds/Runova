import { expect, type Page, test } from '@playwright/test';
import { type LaunchedApp, launchApp } from './app';
import { type FakeAccountServer, startFakeAccountServer } from './fakeAccountServer';

/**
 * Boards in the app (E143), against a fake website API: the whole way from a button to the server
 * and back, through main, which holds the token. What a board can do is tested where its files are
 * shared with the website, and there against the real API (apps/website/web/e2e/admin).
 */

let server: FakeAccountServer;
let launched: LaunchedApp;

test.afterEach(async () => {
  await launched?.close();
  await server?.close();
});

const list = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const card = (page: Page, title: string) => page.getByRole('link', { name: title, exact: true });

/** Signs in from the page that explains boards, as someone who opens them first would. */
async function open(): Promise<Page> {
  server ??= await startFakeAccountServer();
  launched = await launchApp({ settings: {}, env: { RUNOVA_ACCOUNT_API_URL: server.base } });
  const { app, page } = launched;
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url: string) => {
      await fetch(url);
    };
  });
  await page.getByRole('link', { name: 'Boards' }).click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Boards', level: 1 })).toBeVisible();
  return page;
}

test.beforeEach(() => {
  server = undefined as unknown as FakeAccountServer;
});

test('makes a board, moves a card by mouse and keyboard, and gives it a text and a file', async () => {
  const page = await open();
  await page.getByRole('button', { name: 'Make the first board' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Launch');
  await page.getByRole('button', { name: 'Create board' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Launch' })).toBeVisible();

  await list(page, 'To do').getByRole('button', { name: 'Add a card' }).click();
  const field = page.getByLabel('New card in To do');
  await field.fill('Write the brief');
  await field.press('Enter');
  await field.fill('Book the venue');
  await field.press('Enter');
  await field.press('Escape');
  await expect
    .poll(() => server.boards.titles('Launch'))
    .toEqual({ 'To do': ['Write the brief', 'Book the venue'], Doing: [], Done: [] });

  await card(page, 'Write the brief').dragTo(list(page, 'Doing').getByRole('list'));
  await expect(list(page, 'Doing').getByRole('link', { name: 'Write the brief' })).toBeVisible();
  await card(page, 'Book the venue').focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect
    .poll(() => server.boards.titles('Launch').Doing?.sort())
    .toEqual(['Book the venue', 'Write the brief']);

  await card(page, 'Write the brief').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /description/i }).click();
  await dialog.getByRole('textbox', { name: 'Description' }).fill('Two pages, **no more**.');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByRole('strong')).toHaveText('no more');
  expect(server.boards.description('Write the brief')).toBe('Two pages, **no more**.');

  await dialog.getByRole('button', { name: 'File or link' }).click();
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(dialog.getByText('notes.txt')).toBeVisible();
  await expect.poll(() => server.boards.uploads()).toEqual([{ name: 'notes.txt', text: 'hello' }]);
  await expect(dialog.getByRole('button', { name: /notes\.txt/ }).first()).toBeVisible();
});

test('shows what someone else does, and a message leads to its card', async () => {
  server = await startFakeAccountServer();
  const made = server.boards.add('Website', ['To do', 'Done']);
  const page = await open();
  await expect.poll(() => server.boards.listening()).toBe(1);
  await card(page, 'Website').click();
  await expect(list(page, 'To do')).toBeVisible();

  const { id } = server.boards.addCard(made.id, made.lists[0], 'From a teammate');
  await expect(list(page, 'To do').getByRole('link', { name: 'From a teammate' })).toBeVisible();

  await page.getByRole('link', { name: 'Dashboard' }).click();
  server.boards.notify({
    id: 5,
    kind: 'board-assigned',
    title: 'Ana put you on From a teammate',
    body: 'Website, To do',
    severity: null,
    scopeId: null,
    itemId: `card-${id}`,
    inventoryId: null,
    createdAt: new Date().toISOString(),
    readAt: null,
  });
  // The Open of this message's own toast: another toast in the corner may have one too.
  const toast = page.getByRole('listitem').filter({ hasText: 'Ana put you on From a teammate' });
  await expect(toast).toBeVisible();
  await toast.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('From a teammate').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { level: 1, name: 'Website' })).toBeVisible();

  // The palette finds the board by its name.
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('Website');
  await page.getByRole('option', { name: /Website.*Studio/ }).click();
  await expect(list(page, 'To do')).toBeVisible();
});

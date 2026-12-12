// Boards (E141) against the real API: two people on one board see each other's changes as they
// happen, a card is dragged, written on and gets a file, the keyboard does what the mouse does, a
// Viewer only reads, a private board stays closed to the team, and all of it fits a phone.
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import {
  apiCall,
  createEditor,
  type Editor,
  expect,
  newApiContext,
  SIGNED_OUT,
  signIn,
  test,
} from './fixtures';
import { nextCode } from './totp';

test.use({ storageState: SIGNED_OUT });
// Every new account turns two-factor on and each code works once, so the tests wait on the clock.
test.describe.configure({ timeout: 240_000 });

interface Person {
  account: Editor;
  api: APIRequestContext;
}

async function person(owner: APIRequestContext, worker: number): Promise<Person> {
  const account = await createEditor(owner, worker);
  const api = await newApiContext();
  await signIn(api, account.email, account.password, await nextCode(account));
  return { account, api };
}

/** A page signed in as them. Anything the Content Security Policy stops fails the test. */
async function pageOf(
  browser: Browser,
  { api }: Person,
  viewport = { width: 1280, height: 800 },
): Promise<Page> {
  const phone = viewport.width < 600;
  const context = await browser.newContext({
    storageState: await api.storageState(),
    ignoreHTTPSErrors: true,
    viewport,
    ...(phone && { isMobile: true, hasTouch: true }),
  });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) throw new Error(message.text());
  });
  return page;
}

async function makeTeam(lead: Person, others: { who: Person; role: string }[]): Promise<number> {
  const name = `Studio ${Date.now().toString(36)}`;
  const { id } = await (await apiCall(lead.api, 'POST', '/teams', { name })).json();
  for (const { who, role } of others) {
    await apiCall(lead.api, 'POST', `/teams/${id}/invitations`, { email: who.account.email, role });
    const { items } = await (await who.api.get('/api/v1/invitations')).json();
    const invitation = items.find((each: { teamId: number }) => each.teamId === id);
    await apiCall(who.api, 'POST', `/invitations/${invitation.id}/acceptances`);
  }
  return id;
}

interface Made {
  id: number;
  lists: number[];
}

async function makeBoard(
  api: APIRequestContext,
  teamId: number,
  name: string,
  visibility = 'team',
): Promise<Made> {
  const lists = ['To do', 'Doing', 'Done'];
  const board = await (
    await apiCall(api, 'POST', '/boards', { teamId, name, visibility, background: 'ocean', lists })
  ).json();
  const content = await (await api.get(`/api/v1/boards/${board.id}`)).json();
  return { id: board.id, lists: content.lists.map((list: { id: number }) => list.id) };
}

const addCard = (api: APIRequestContext, listId: number, title: string) =>
  apiCall(api, 'POST', `/board-lists/${listId}/cards`, { title });

const list = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const card = (page: Page, title: string) => page.getByRole('link', { name: title, exact: true });
const shot = async (page: Page, name: string) =>
  test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' });

test('two people work on one board and see each other move', async ({ browser, owner }, info) => {
  const mia = await person(owner, info.workerIndex);
  const kai = await person(owner, info.workerIndex);
  await makeTeam(mia, [{ who: kai, role: 'member' }]);

  // Making a board opens it.
  const page = await pageOf(browser, mia);
  await page.goto('/account/boards');
  await page.getByRole('button', { name: 'Make the first board' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Launch');
  await page.getByRole('button', { name: 'Create board' }).click();
  await expect(page).toHaveURL(/\/account\/boards\/\d+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Launch' })).toBeVisible();

  const todo = list(page, 'To do');
  await todo.getByRole('button', { name: 'Add a card' }).click();
  const field = page.getByLabel('New card in To do');
  await field.fill('Write the brief');
  await field.press('Enter');
  await field.fill('Book the venue');
  await field.press('Enter');
  await field.press('Escape');
  await expect(card(page, 'Book the venue')).toBeVisible();

  const other = await pageOf(browser, kai);
  await other.goto(page.url());
  await expect(card(other, 'Write the brief')).toBeVisible();

  // Dragged by one, moved for both, and still there after a reload.
  await card(page, 'Write the brief').dragTo(list(page, 'Doing').getByRole('list'));
  await expect(list(page, 'Doing').getByRole('link', { name: 'Write the brief' })).toBeVisible();
  await expect(list(other, 'Doing').getByRole('link', { name: 'Write the brief' })).toBeVisible();
  await page.reload();
  await expect(list(page, 'Doing').getByRole('link', { name: 'Write the brief' })).toBeVisible();

  // The keyboard does the same.
  await card(page, 'Book the venue').focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect(list(other, 'Doing').getByRole('link')).toHaveText([
    'Book the venue',
    'Write the brief',
  ]);
  await expect(card(page, 'Book the venue')).toBeFocused();

  // And the other way round. The box for done comes out when the pointer is on the card.
  await card(other, 'Book the venue').hover();
  await other.getByRole('button', { name: 'Mark Book the venue as done' }).click();
  await expect(
    page.getByRole('button', { name: 'Book the venue is done. Reopen it' }),
  ).toBeVisible();
  await shot(page, 'board');
});

test('a card holds text, people, a checklist, a file and what others say', async ({
  browser,
  owner,
}, info) => {
  const mia = await person(owner, info.workerIndex);
  const kai = await person(owner, info.workerIndex);
  const teamId = await makeTeam(mia, [{ who: kai, role: 'member' }]);
  const board = await makeBoard(mia.api, teamId, 'Launch');
  await addCard(mia.api, board.lists[0], 'Write the brief');

  const page = await pageOf(browser, mia);
  await page.goto(`/account/boards/${board.id}`);
  await card(page, 'Write the brief').click();
  await expect(page).toHaveURL(/\?card=\d+$/);
  const dialog = page.getByRole('dialog').first();

  await dialog
    .getByRole('textbox', { name: 'Description' })
    .or(dialog.getByRole('button', { name: /description/i }))
    .first()
    .click();
  await dialog.getByRole('textbox', { name: 'Description' }).fill('The **why** of it.');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('strong', { hasText: 'why' })).toBeVisible();

  await dialog.getByRole('button', { name: 'Join' }).click();
  await expect(dialog.getByRole('button', { name: 'You are on it' })).toBeVisible();

  await dialog.getByRole('button', { name: 'Checklist' }).click();
  await page.getByRole('button', { name: 'Add it' }).click();
  const item = dialog.getByLabel('New item in Checklist');
  await item.fill('Ask the client');
  await item.press('Enter');
  await dialog.getByRole('checkbox', { name: 'Ask the client' }).check();
  await expect(dialog.getByText('1 of 1')).toBeVisible();

  // A picture can be seen at once: its preview comes from the API, inside the page's policy.
  const picture = await page.screenshot({ clip: { x: 0, y: 0, width: 200, height: 120 } });
  await dialog.getByRole('button', { name: 'File or link' }).click();
  await page
    .locator('input[type=file]')
    .last()
    .setInputFiles({ name: 'sketch.png', mimeType: 'image/png', buffer: picture });
  await expect(dialog.getByText('sketch.png')).toBeVisible();

  // Kai says something while the card is open here.
  const id = new URL(page.url()).searchParams.get('card');
  await apiCall(kai.api, 'POST', `/cards/${id}/comments`, { text: 'Looks **good** to me.' });
  await expect(dialog.getByText('Looks good to me.')).toBeVisible();
  await dialog.getByLabel('New comment').fill('Thank you.');
  await dialog.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(dialog.getByText('Thank you.')).toBeVisible();
  await shot(page, 'card');

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('1 of 1 items done')).toBeAttached();

  // What Mia gets told opens the card from the list of messages.
  await page.goto('/account/notifications');
  await page
    .getByRole('link', { name: /commented/ })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/account/boards/${board.id}\\?card=${id}$`));
  await expect(page.getByRole('dialog').getByText('Thank you.')).toBeVisible();
});

test('a Viewer reads, and a private board stays closed to the team', async ({
  browser,
  owner,
}, info) => {
  const mia = await person(owner, info.workerIndex);
  const kai = await person(owner, info.workerIndex);
  const teamId = await makeTeam(mia, [{ who: kai, role: 'viewer' }]);
  const open = await makeBoard(mia.api, teamId, 'Launch');
  const secret = await makeBoard(mia.api, teamId, 'Salaries', 'private');
  await addCard(mia.api, open.lists[0], 'Write the brief');
  await addCard(mia.api, secret.lists[0], 'A raise');

  const page = await pageOf(browser, kai);
  await page.goto('/account/boards');
  await expect(page.getByRole('link', { name: 'Launch' })).toBeVisible();
  await expect(page.getByText('Salaries')).toHaveCount(0);

  await page.goto(`/account/boards/${open.id}`);
  await expect(page.getByText('Read only')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a card' })).toHaveCount(0);

  await page.goto(`/account/boards/${secret.id}`);
  await expect(page.getByText('There is no board here for you')).toBeVisible();
  await expect(page.getByText('A raise')).toHaveCount(0);
});

test('boards fit a phone', async ({ browser, owner }, info) => {
  const mia = await person(owner, info.workerIndex);
  const teamId = await makeTeam(mia, []);
  const board = await makeBoard(mia.api, teamId, 'A board with quite a long name for a phone');
  await addCard(mia.api, board.lists[0], 'Write the brief');
  const page = await pageOf(browser, mia, { width: 360, height: 780 });
  const fits = async (what: string) => {
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over, `${what} scrolls sideways`).toBeLessThanOrEqual(0);
    await shot(page, `phone ${what}`);
  };

  await page.goto('/account/boards');
  await expect(page.getByRole('link', { name: /A board with/ })).toBeVisible();
  await fits('home');
  await page.getByRole('link', { name: /A board with/ }).click();
  await expect(card(page, 'Write the brief')).toBeVisible();
  await fits('board');

  // No dragging needed: the card's menu moves it.
  await page.getByRole('button', { name: 'Actions for Write the brief' }).tap();
  await page.getByRole('menuitem', { name: 'Move to list' }).tap();
  await page.getByRole('menuitem', { name: 'Done', exact: true }).tap();
  await expect(list(page, 'Done').getByRole('link', { name: 'Write the brief' })).toBeAttached();

  await card(page, 'Write the brief').tap();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Dates' })).toBeVisible();
  await fits('card');
});

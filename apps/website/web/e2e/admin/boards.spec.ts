// Boards (E141) against the real API: two people on one board see each other's changes as they
// happen, a card is dragged, written on and gets a file, the keyboard does what the mouse does, a
// Viewer only reads, a private board stays closed to the team, and all of it fits a phone. Then what
// E142 adds: the other views, automation, the share link, and boards as files.
import { readFileSync } from 'node:fs';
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

const addCard = (api: APIRequestContext, listId: number, title: string, more: object = {}) =>
  apiCall(api, 'POST', `/board-lists/${listId}/cards`, { title, ...more });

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

test('everyone puts the boards in an order of their own', async ({ browser, owner }, info) => {
  const mia = await person(owner, info.workerIndex);
  const kai = await person(owner, info.workerIndex);
  const teamId = await makeTeam(mia, [{ who: kai, role: 'member' }]);
  for (const name of ['Archive', 'Hiring', 'Launch', 'Roadmap'])
    await makeBoard(mia.api, teamId, name);
  // The boards on a page, as far as they are drawn.
  const tiles = (page: Page) => page.locator('[data-reorder-id]');
  const shows = (page: Page, names: string[]) =>
    expect(tiles(page).getByRole('link')).toHaveText(names);
  const middle = async (page: Page, at: number) => {
    const box = await tiles(page).nth(at).boundingBox();
    if (!box) throw new Error(`There is no board ${at}.`);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };

  const page = await pageOf(browser, mia);
  const second = await pageOf(browser, mia);
  const teammate = await pageOf(browser, kai);
  for (const each of [page, second, teammate]) {
    await each.goto('/account/boards');
    await shows(each, ['Archive', 'Hiring', 'Launch', 'Roadmap']);
  }

  // Dragged by its picture. The others make room, and letting go does not open it.
  const [from, to] = [await middle(page, 0), await middle(page, 2)];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await expect(tiles(page).first()).toHaveAttribute('data-lifted', 'true');
  await shot(page, 'home, dragging');
  await page.mouse.up();
  await shows(page, ['Hiring', 'Launch', 'Archive', 'Roadmap']);
  await expect(page).toHaveURL(/\/account\/boards\/?$/);
  // The same person's other page follows, and a teammate keeps their own order.
  await shows(second, ['Hiring', 'Launch', 'Archive', 'Roadmap']);
  await teammate.reload();
  await shows(teammate, ['Archive', 'Hiring', 'Launch', 'Roadmap']);

  // The keyboard does the same, and it is all there after a reload.
  await page.getByRole('button', { name: 'Move Roadmap' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: 'Move Roadmap' })).toBeFocused();
  await shows(second, ['Hiring', 'Launch', 'Roadmap', 'Archive']);
  await page.reload();
  await shows(page, ['Hiring', 'Launch', 'Roadmap', 'Archive']);

  // On a phone a finger drags it by its handle, and the page does not scroll away under it.
  const phone = await pageOf(browser, mia, { width: 360, height: 780 });
  await phone.goto('/account/boards');
  await shows(phone, ['Hiring', 'Launch', 'Roadmap', 'Archive']);
  const grip = await phone.getByRole('button', { name: 'Move Hiring' }).boundingBox();
  if (!grip) throw new Error('There is no handle.');
  const [first, next] = [await middle(phone, 0), await middle(phone, 1)];
  const finger = await phone.context().newCDPSession(phone);
  const start = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', way = 0) =>
    finger.send('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        type === 'touchEnd'
          ? []
          : [{ x: start.x + (next.x - first.x) * way, y: start.y + (next.y - first.y) * way }],
    });
  await touch('touchStart');
  for (let step = 1; step <= 10; step += 1) await touch('touchMove', step / 10);
  await expect(tiles(phone).first()).toHaveAttribute('data-lifted', 'true');
  await shot(phone, 'phone home, dragging');
  await touch('touchEnd');
  await shows(phone, ['Launch', 'Hiring', 'Roadmap', 'Archive']);
  await shows(second, ['Launch', 'Hiring', 'Roadmap', 'Archive']);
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

test('the same cards show in every view, and a day is changed in the calendar', async ({
  browser,
  owner,
}, info) => {
  const mia = await person(owner, info.workerIndex);
  const board = await makeBoard(mia.api, await makeTeam(mia, []), 'Launch');
  // Noon, so no time zone makes another day of it.
  const due = new Date();
  due.setDate(15);
  due.setHours(12, 0, 0, 0);
  await addCard(mia.api, board.lists[0], 'Write the brief', { dueAt: due.toISOString() });
  await addCard(mia.api, board.lists[1], 'Pick a font');

  const page = await pageOf(browser, mia);
  await page.goto(`/account/boards/${board.id}`);
  await expect(card(page, 'Write the brief')).toBeVisible();

  await page.keyboard.press('2');
  await expect(page).toHaveURL(/view=table/);
  await expect(page.getByRole('row', { name: /Pick a font/ })).toBeVisible();

  await page.keyboard.press('3');
  const bar = page.locator('[data-bar]').getByRole('link', { name: /Write the brief/ });
  await bar.focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect
    .poll(async () => {
      const content = await (await mia.api.get(`/api/v1/boards/${board.id}`)).json();
      const changed = content.cards.find((each: { title: string }) =>
        each.title.startsWith('Write'),
      );
      return Date.parse(changed.dueAt) - due.getTime();
    })
    .toBe(86_400_000);

  await page.keyboard.press('4');
  await expect(page.getByRole('region', { name: 'To do' })).toContainText('Write the brief');

  await page.keyboard.press('5');
  await expect(page.getByRole('button', { name: /2\s*Open/ })).toBeVisible();

  // A view has an address, so it opens again as it was, and Back leaves it.
  await page.reload();
  await expect(page.getByRole('button', { name: /2\s*Open/ })).toBeVisible();

  await page.goto('/account/boards/search?q=font');
  await page.getByRole('link', { name: /Pick a font/ }).click();
  await expect(page.getByRole('dialog').getByText('Pick a font').first()).toBeVisible();
});

test('a rule made in the editor runs', async ({ browser, owner }, info) => {
  const mia = await person(owner, info.workerIndex);
  const board = await makeBoard(mia.api, await makeTeam(mia, []), 'Launch');
  await addCard(mia.api, board.lists[0], 'Write the brief');
  const page = await pageOf(browser, mia);
  await page.goto(`/account/boards/${board.id}`);
  await page.getByRole('button', { name: 'Board menu' }).click();
  await page.getByRole('button', { name: 'Automation' }).click();
  await page.getByRole('button', { name: 'New rule' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Finished is done');
  await page.getByRole('combobox', { name: 'When' }).selectOption('card-completed');
  await page.getByRole('combobox', { name: 'Action 1' }).selectOption('move');
  await page.getByRole('combobox', { name: 'List', exact: true }).selectOption('Done');
  await page.getByRole('button', { name: 'Save the rule' }).click();
  await expect(
    page.getByText(/When a card is marked as done, move it to the .* of "Done"\./).first(),
  ).toBeVisible();
  await page.keyboard.press('Escape');

  await card(page, 'Write the brief').hover();
  await page.getByRole('button', { name: 'Mark Write the brief as done' }).click();
  await expect(list(page, 'Done').getByRole('link', { name: 'Write the brief' })).toBeVisible();
});

test('a share link opens signed out, tells nobody, and dies when it is turned off', async ({
  browser,
  owner,
}, info) => {
  const mia = await person(owner, info.workerIndex);
  const board = await makeBoard(mia.api, await makeTeam(mia, []), 'Launch', 'private');
  const made = await (await addCard(mia.api, board.lists[0], 'Write the brief')).json();
  await apiCall(mia.api, 'POST', `/cards/${made.id}/comments`, { text: 'Between us.' });

  const page = await pageOf(browser, mia);
  await page.goto(`/account/boards/${board.id}`);
  await page.getByRole('button', { name: 'Board menu' }).click();
  await page.getByRole('button', { name: 'Share with a link' }).click();
  await page.getByRole('button', { name: 'Make a link' }).click();
  const url = await page.getByRole('textbox', { name: 'Link' }).inputValue();
  const token = new URL(url).pathname.split('/').at(-1) ?? '';
  expect(token.length).toBeGreaterThan(20);

  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    ignoreHTTPSErrors: true,
  });
  const visitor = await context.newPage();
  const home = new URL(url).origin;
  const asked: { url: string; referrer: string | undefined }[] = [];
  visitor.on('request', (request) =>
    asked.push({ url: request.url(), referrer: request.headers().referer }),
  );
  const answer = await visitor.goto(url);
  expect(answer?.headers()['x-robots-tag']).toContain('noindex');
  expect(answer?.headers()['referrer-policy']).toBe('no-referrer');
  await expect(visitor.getByRole('heading', { name: 'Launch' })).toBeVisible();
  await card(visitor, 'Write the brief').click();
  await expect(visitor.getByRole('dialog', { name: 'Write the brief' })).toBeVisible();
  await expect(visitor.getByText('Between us.')).toHaveCount(0);
  await expect(visitor.getByText(mia.account.email)).toHaveCount(0);
  await shot(visitor, 'shared board');
  // The address is the key: nothing outside the site hears of it, and nothing in it passes it on.
  expect(asked.filter((each) => new URL(each.url).origin !== home)).toEqual([]);
  expect(asked.filter((each) => each.referrer?.includes(token))).toEqual([]);

  await page.getByRole('button', { name: 'Turn it off' }).click();
  await page.getByRole('button', { name: 'Turn off the link' }).click();
  await expect(page.getByRole('button', { name: 'Make a link' })).toBeVisible();
  await visitor.goto(url);
  await expect(visitor.getByText('This link does not work')).toBeVisible();
  await expect(visitor.getByText('Write the brief')).toHaveCount(0);
});

test('a board goes out as a file and comes in again', async ({ browser, owner }, info) => {
  const mia = await person(owner, info.workerIndex);
  const board = await makeBoard(mia.api, await makeTeam(mia, []), 'Launch');
  await addCard(mia.api, board.lists[1], 'Write the brief');
  const page = await pageOf(browser, mia);
  await page.goto(`/account/boards/${board.id}`);
  await page.getByRole('button', { name: 'Board menu' }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const started = page.waitForEvent('download');
  await page.getByRole('link', { name: /JSON/ }).click();
  const file = await (await started).path();

  await page.goto('/account/boards');
  await page.getByRole('button', { name: 'Import' }).click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'launch.json',
    mimeType: 'application/json',
    buffer: readFileSync(file),
  });
  await page.getByRole('textbox', { name: 'Name' }).fill('Launch again');
  await page.getByRole('button', { name: 'Import the board' }).click();
  await page.getByRole('link', { name: 'Open the board' }).click();
  await expect(page.getByRole('heading', { name: 'Launch again' })).toBeVisible();
  await expect(list(page, 'Doing').getByRole('link', { name: 'Write the brief' })).toBeVisible();
});

test('every view fits a phone', async ({ browser, owner }, info) => {
  const mia = await person(owner, info.workerIndex);
  const board = await makeBoard(mia.api, await makeTeam(mia, []), 'Launch');
  await addCard(mia.api, board.lists[0], 'Write the brief for everyone who has to read it', {
    dueAt: new Date(Date.now() + 864e5).toISOString(),
  });
  const page = await pageOf(browser, mia, { width: 360, height: 780 });
  for (const view of ['table', 'calendar', 'timeline', 'dashboard']) {
    await page.goto(`/account/boards/${board.id}?view=${view}`);
    await expect(page.getByText(/Write the brief|Cards by list/).first()).toBeVisible();
    // The sheet itself may scroll (a table is wide), but nothing is cut off where it can not.
    const cut = await page.evaluate(() =>
      [...document.querySelectorAll('main *')]
        .filter((each) => {
          const style = getComputedStyle(each);
          return (
            style.overflowX === 'hidden' &&
            style.textOverflow !== 'ellipsis' &&
            each.clientWidth > 100 &&
            each.scrollWidth > each.clientWidth + 1
          );
        })
        .map((each) => each.className),
    );
    expect(cut, view).toEqual([]);
    const over = await page.evaluate(() => {
      const scroller = document.querySelector('main .board-scroll');
      return scroller ? scroller.scrollWidth - scroller.clientWidth : 0;
    });
    if (view === 'calendar' || view === 'dashboard')
      expect(over, `${view} scrolls sideways`).toBeLessThanOrEqual(1);
    await shot(page, `phone ${view}`);
  }
});

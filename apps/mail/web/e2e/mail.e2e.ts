import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { Stand } from './server';
import { expect, nameless, setUpToSend, signIn, signOut, test, tooWide } from './stand';

// Somebody's own mail (E162): what comes in, is read, answered, sorted and found.
const SHOTS = process.env.SHOTS;

/** Opens the mail of somebody on a server that receives and sends. */
async function openMail(page: Page, stand: Stand, email = 'kim@example.com') {
  await setUpToSend(page, stand);
  await stand.addPerson(email);
  await signOut(page);
  await signIn(page, stand, email);
  await expect(page).toHaveURL(/\/mail\/inbox$/);
}

const row = (page: Page, subject: string) =>
  page
    .getByRole('list', { name: 'Conversations' })
    .getByRole('listitem')
    .filter({ hasText: subject });

const raw = (headers: string[], body: string) =>
  Buffer.from([...headers, 'MIME-Version: 1.0', '', body].join('\r\n')).toString('base64');

const VERIFIED = 'Authentication-Results: mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass';
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('a letter comes in by itself, is answered, and the answer goes out', async ({
  page,
  stand,
}) => {
  await openMail(page, stand);
  await expect(page.getByText('Your inbox is empty')).toBeVisible();

  // Nobody presses anything for it to appear.
  await stand.deliver({
    to: 'kim@example.com',
    subject: 'Lunch on Friday?',
    from: 'Pat Moss <pat@example.org>',
    text: 'Shall we say noon?',
  });
  await expect(page).toHaveTitle('(1) Inbox - Runova Mail');
  await row(page, 'Lunch on Friday?').click();
  await expect(page.getByRole('heading', { name: 'Lunch on Friday?' })).toBeVisible();
  await expect(
    page.frameLocator('iframe[title^="Letter from"]').getByText('Shall we say noon?'),
  ).toBeVisible();
  await expect(page).toHaveTitle('Inbox - Runova Mail');

  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  const composer = page.getByRole('dialog', { name: 'Re: Lunch on Friday?' });
  await expect(composer.getByRole('textbox', { name: 'Text' })).toBeFocused();
  await page.keyboard.press('Control+b');
  await page.keyboard.type('Noon');
  await page.keyboard.press('Control+b');
  await page.keyboard.type(' is fine.');
  await composer
    .locator('input[type=file]')
    .last()
    .setInputFiles({
      name: 'menu.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Soup'),
    });
  await expect(composer.getByRole('button', { name: 'Remove menu.txt' })).toBeVisible();
  await composer.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Sent.', { exact: true })).toBeVisible();
  expect(await stand.sent()).toEqual([]);

  await stand.skip(30);
  await expect.poll(async () => (await stand.sent()).length).toBe(1);
  const body = JSON.stringify((await stand.sent())[0]?.body);
  expect(body).toContain('<strong>Noon</strong> is fine.');
  expect(body).toContain('Shall we say noon?');
  expect(body).toContain('menu.txt');
  expect(body).toContain('pat@example.org');

  // The answer is in the same conversation, and it stays there after a reload.
  await page.reload();
  await expect(page.getByRole('article', { name: /^From/ })).toHaveCount(2);
});

test('a letter that was sent can be taken back, and nothing is lost with the page', async ({
  page,
  stand,
}) => {
  await openMail(page, stand);
  await expect(page.getByText('Your inbox is empty')).toBeVisible();
  await page.keyboard.press('c');
  let composer = page.getByRole('dialog', { name: 'New message' });
  await expect(composer.getByLabel('To')).toBeFocused();
  await page.keyboard.type('pat@example.org,');
  await composer.getByLabel('Subject').fill('Plans');
  await page.keyboard.press('Tab');
  await page.keyboard.type('First words');
  await page.keyboard.press('Control+Enter');
  await page.getByRole('button', { name: 'Undo' }).click();
  composer = page.getByRole('dialog', { name: 'Plans' });
  await expect(composer.getByRole('textbox', { name: 'Text' })).toContainText('First words');

  // The line goes down, somebody writes on and closes the page.
  await page.route('**/api/v1/mail/drafts/**', (route) => route.abort());
  // The reopened editor puts the caret at the start a moment after it mounts. Wait for that, or
  // on a slow runner it lands after Ctrl+End and the words go in front (CI 50335829176).
  await expect(composer.getByRole('textbox', { name: 'Text' })).toBeFocused();
  await composer.getByRole('textbox', { name: 'Text' }).press('Control+End');
  await page.keyboard.type(' and last ones');
  await expect(composer.getByText('Not saved yet')).toBeVisible();
  await page.unroute('**/api/v1/mail/drafts/**');
  await page.reload();
  await expect(
    page.getByRole('dialog', { name: 'Plans' }).getByRole('textbox', { name: 'Text' }),
  ).toContainText('First words and last ones');
  await page.getByRole('button', { name: 'Save and close' }).click();
  await page
    .getByRole('navigation', { name: 'Mailbox' })
    .getByRole('button', { name: /^Drafts/ })
    .click();
  await expect(row(page, 'Plans')).toBeVisible();
  await stand.skip(120);
  expect(await stand.sent()).toEqual([]);
});

test('a hostile letter runs nothing, loads nothing and stays in its frame', async ({
  page,
  stand,
}) => {
  const asked: string[] = [];
  await page.route('https://tracker.example/**', (route) => {
    asked.push(route.request().url());
    return route.fulfill({ contentType: 'image/png', body: Buffer.from(PNG, 'base64') });
  });
  await openMail(page, stand);
  const html = [
    '<base href="https://tracker.example/"><meta http-equiv="refresh" content="0;url=https://tracker.example/">',
    '<style>body{position:fixed;inset:0;background:url(https://tracker.example/css.png)} @import "https://tracker.example/a.css";</style>',
    '<script>parent.document.title="owned"</script>',
    '<img src="https://tracker.example/open.png" onerror="parent.document.title=\'owned\'" onload="parent.document.title=\'owned\'">',
    '<svg onload="parent.document.title=\'owned\'"></svg>',
    '<div style="position:fixed;top:0;left:0;width:9999px;height:9999px;background:red">Cover</div>',
    '<a href="javascript:parent.document.title=\'owned\'">Press me</a>',
    '<form action="https://tracker.example/"><input name="password"><button>Sign in</button></form>',
    '<iframe src="https://tracker.example/frame"></iframe><p>Hello</p>',
  ].join('\n');
  await stand.deliver({
    to: 'kim@example.com',
    subject: 'x',
    from: 'win@tracker.example',
    raw: raw(
      [
        VERIFIED,
        'From: Win <win@tracker.example>',
        'To: kim@example.com',
        'Subject: <img src=x onerror=alert(1)> You won',
        'Message-ID: <hostile@tracker.example>',
        'Content-Type: text/html; charset=utf-8',
      ],
      html,
    ),
  });
  await row(page, 'You won').click();
  const frame = page.frameLocator('iframe[title="Letter from win@tracker.example"]');
  await expect(frame.getByText('Hello')).toBeVisible();
  await frame.getByText('Press me').click();
  await expect(page).toHaveTitle('Inbox - Runova Mail');
  expect(asked).toEqual([]);
  // What it draws ends where its frame does.
  const card = await page.getByRole('article', { name: 'From Win' }).boundingBox();
  const drawn = await page.locator('iframe[title^="Letter from"]').boundingBox();
  expect((drawn?.x ?? 0) + (drawn?.width ?? 0)).toBeLessThanOrEqual(
    (card?.x ?? 0) + (card?.width ?? 0) + 1,
  );

  // Pictures come when the reader wants them, and only those.
  await page.getByRole('button', { name: 'Show them' }).click();
  await expect.poll(() => asked).toContain('https://tracker.example/open.png');
  expect(asked.filter((url) => !url.endsWith('.png'))).toEqual([]);
  await expect(page).toHaveTitle('Inbox - Runova Mail');
});

test('mail is sorted, found and brought back with the keyboard', async ({ page, stand }) => {
  await openMail(page, stand);
  for (const subject of ['Invoice 100%', 'Invoice 200', 'Holiday'])
    await stand.deliver({ to: 'kim@example.com', subject, from: 'pat@example.org' });
  await expect(page.getByRole('list', { name: 'Conversations' }).getByRole('listitem')).toHaveCount(
    3,
  );

  await page.keyboard.press('j');
  await page.keyboard.press('x');
  await page.keyboard.press('e');
  await expect(page.getByText('Archived.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Conversations' }).getByRole('listitem')).toHaveCount(
    2,
  );
  await page.keyboard.press('z');
  await expect(page.getByRole('list', { name: 'Conversations' }).getByRole('listitem')).toHaveCount(
    3,
  );

  await page.keyboard.press('/');
  await page.keyboard.type('subject:invoice 100%');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Invoice 100%')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Conversations' }).getByRole('listitem')).toHaveCount(
    1,
  );
  await page.goBack();
  await expect(page.getByRole('list', { name: 'Conversations' }).getByRole('listitem')).toHaveCount(
    3,
  );

  // A folder, and a rule that fills it.
  await page.getByRole('button', { name: 'New folder' }).click();
  await page.getByLabel('Name').fill('Bills');
  await page.keyboard.press('Enter');
  const nav = page.getByRole('navigation', { name: 'Mailbox' });
  await expect(nav.getByRole('button', { name: 'Bills' })).toBeVisible();
  await page.goto(`${stand.at.url}/settings/rules`);
  await page.getByRole('button', { name: 'New rule' }).click();
  await page.getByLabel('Name').fill('Bills');
  await page.getByLabel('Subject has').fill('invoice');
  await page.getByLabel('Move it to').selectOption('Bills');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('If subject has "invoice": move to Bills.')).toBeVisible();
  await stand.deliver({ to: 'kim@example.com', subject: 'Invoice 300', from: 'pat@example.org' });
  await page.getByRole('button', { name: 'Back to the mail' }).click();
  await nav.getByRole('button', { name: /^Bills/ }).click();
  await expect(row(page, 'Invoice 300')).toBeVisible();

  await row(page, 'Invoice 300').dragTo(nav.getByRole('button', { name: /^Archive/ }));
  await expect(page.getByText('Invoice 300')).toHaveCount(0);
});

test('every screen of the mail is whole in both themes and on a phone', async ({ page, stand }) => {
  test.setTimeout(240_000);
  await openMail(page, stand);
  await stand.deliver({
    to: 'kim@example.com',
    subject: 'x',
    from: 'news@shop.example.net',
    raw: raw(
      [
        VERIFIED,
        'From: The Shop <news@shop.example.net>',
        'To: kim@example.com',
        'Subject: Your order is on its way',
        'Message-ID: <order@shop.example.net>',
        'Content-Type: multipart/mixed; boundary=b',
      ],
      [
        '--b\r\nContent-Type: text/html; charset=utf-8\r\n',
        '<table width="560" align="center" style="font-family:Georgia;background:#fff7ed"><tr><td style="padding:24px"><h1 style="color:#9a3412">On its way</h1><p>Your parcel comes on <b>Friday</b>.</p><p><img src="https://shop.example.net/parcel.png" width="200" height="80" alt="A parcel"></p><p><a href="https://shop.example.net/track" style="background:#9a3412;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Follow it</a></p></td></tr></table>',
        '--b\r\nContent-Type: application/pdf; name="invoice.pdf"\r\nContent-Disposition: attachment; filename="invoice.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0xLjQK',
        `--b\r\nContent-Type: image/png; name="parcel.png"\r\nContent-Disposition: attachment; filename="parcel.png"\r\nContent-Transfer-Encoding: base64\r\n\r\n${PNG}`,
        '--b--',
      ].join('\r\n'),
    ),
  });
  const words: [string, string, string][] = [
    [
      'Pat Moss <pat@example.org>',
      'Lunch on Friday?',
      'Shall we say noon? The place on the corner has a new menu.',
    ],
    [
      'Lee Adams <lee@example.org>',
      'Notes from today',
      'Thanks everybody. Here is what we decided, and who does what.',
    ],
    [
      'Robin Vale <robin@example.org>',
      'Pictures of the trip',
      'They are all in the shared folder now.',
    ],
    [
      'billing@host.example.net',
      'Your invoice for December',
      'It is attached. Nothing to do, it is paid.',
    ],
  ];
  for (const [from, subject, text] of words)
    await stand.deliver({ to: 'kim@example.com', from, subject, text });
  await expect(page.getByRole('list', { name: 'Conversations' }).getByRole('listitem')).toHaveCount(
    5,
  );

  const look = async (name: string, view: string) => {
    await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
    if (SHOTS) {
      // What slides in has arrived.
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(SHOTS, `mail-${name}-${view}.png`) });
    }
    expect(await tooWide(page), `${name} ${view}`).toEqual([]);
    expect(await nameless(page), `${name} ${view}`).toEqual([]);
  };

  for (const [view, width, height] of [
    ['light', 1280, 800],
    ['dark', 1280, 800],
    ['phone', 375, 780],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: view === 'dark' ? 'dark' : 'light' });
    await page.goto(`${stand.at.url}/mail/inbox`);
    await expect(row(page, 'Your order is on its way')).toBeVisible();
    await look('list', view);
    await row(page, 'Your order is on its way').click();
    await expect(page.getByRole('button', { name: 'Show them' })).toBeVisible();
    // A letter made for a wide page is drawn smaller, and not cut off.
    const letter = page.locator('iframe[title^="Letter from"]');
    await expect
      .poll(() =>
        letter.evaluate((frame: HTMLIFrameElement) => {
          const inside = frame.contentDocument?.documentElement;
          return (inside?.scrollWidth ?? 0) - (inside?.clientWidth ?? 0);
        }),
      )
      .toBeLessThanOrEqual(1);
    await look('letter', view);

    await page.getByRole('button', { name: 'Reply', exact: true }).click();
    const composer = page.getByRole('dialog', { name: /^Re:/ });
    await composer.getByRole('textbox', { name: 'Text' }).click();
    await page.keyboard.type('Thank you. I will be there on Friday.');
    await composer.getByRole('button', { name: 'Show the letter below' }).click();
    await look('composer', view);
    await composer.getByRole('button', { name: 'Throw away' }).click();
    await page
      .getByRole('dialog', { name: /Throw this/ })
      .getByRole('button', { name: 'Throw away' })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.goto(`${stand.at.url}/mail/spam`);
    await expect(page.getByRole('region', { name: 'Spam' })).toBeVisible();
    await look('empty', view);
    for (const tab of ['general', 'addresses', 'sorting', 'rules', 'senders']) {
      await page.goto(`${stand.at.url}/settings/${tab}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(
        page.getByRole('navigation', { name: 'Settings' }).locator('[aria-current]'),
      ).toBeInViewport({ ratio: 0.9 });
      await look(tab, view);
    }
  }
});

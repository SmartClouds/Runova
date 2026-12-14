import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, signIn, signOut, test } from './stand';

// The pictures of Runova Mail on runovahq.com (E168), of a made-up company's mail. They go next to
// those of the desktop app (apps/desktop/e2e/websiteShots.e2e.ts), in the same size.
test.skip(process.env.RUNOVA_WEBSITE_SHOTS !== '1', 'Made only with RUNOVA_WEBSITE_SHOTS=1');
test.use({
  viewport: { width: 1600, height: 1000 },
  deviceScaleFactor: 2,
  colorScheme: 'dark',
  timezoneId: 'Europe/Amsterdam',
});

const SHOTS = fileURLToPath(
  new URL('../../../website/web/src/assets/screenshots/', import.meta.url),
);

async function capture(page: Page, name: string, route: string, alt: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(1000, 4);
  await page.addStyleTag({
    content: `[data-sonner-toaster] { display: none !important; }
      *, *::before, *::after {
        animation-duration: 0s !important; transition: none !important; caret-color: transparent !important;
      }`,
  });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  const file = join(SHOTS, 'manifest.json');
  const entries: { name: string }[] = JSON.parse(readFileSync(file, 'utf8'));
  const entry = { name, route, theme: 'dark', alt };
  const at = entries.findIndex((each) => each.name === name);
  if (at < 0) entries.push(entry);
  else entries[at] = entry;
  writeFileSync(file, `${JSON.stringify(entries, null, 2)}\n`);
}

const LETTERS: [from: string, subject: string, text: string][] = [
  [
    'Canal Print <orders@canalprint.example>',
    'Your proof is ready',
    'Have a look at the colors before we print the winter catalog.',
  ],
  [
    'Tom Becker <tom@northwind.example>',
    'Photos of the workshop',
    'The last twelve are the best ones. I would put the one with the lathe on the cover.',
  ],
  [
    'Harbor Freight <notices@harborfreight.example>',
    'Pallet 4471 arrives on Thursday',
    'The driver calls half an hour before, between 9:00 and 12:00.',
  ],
  [
    'Mila Novak <mila@oakandash.example>',
    'Forty oak shelves for our new shop',
    'We open in March and would like to see a sample first.',
  ],
  [
    'Dana Reyes <dana@northwind.example>',
    'Agenda for Monday',
    'The launch, the return page, and who answers the shop mail in the holidays.',
  ],
  [
    'Payroll <payroll@ledgerworks.example>',
    'Your pay slip for November',
    'It is ready in your account.',
  ],
  [
    'Jonas Lind <jonas@lindtimber.example>',
    'New price list for birch plywood',
    'Prices go up by two percent in January. Orders from before stay as they are.',
  ],
];

const CONVERSATION = [
  [
    'Lena Fischer <lena@studiofischer.example>',
    'Packaging for the new storefront',
    'Hi Priya,\r\n\r\nThe boxes can be printed on both sides for the same price. Would you like the inside in the new blue, or plain?\r\n\r\nI need to know by Wednesday to have them with you before the launch.\r\n\r\nLena',
  ],
  [
    'Tom Becker <tom@northwind.example>',
    'Re: Packaging for the new storefront',
    'The blue inside looks great next to the shelves. It also hides the scratches from the workshop.\r\n\r\nTom',
  ],
] as const;

/** The inside of a box, in the new blue. */
async function drawBox(page: Page): Promise<string> {
  const sheet = await page.context().newPage();
  await sheet.setViewportSize({ width: 600, height: 600 });
  await sheet.setContent(`<body style="margin:0;height:100vh;background:#e8e2d6">
    <div style="position:absolute;inset:90px;background:#1d4ed8;box-shadow:inset 0 0 90px #0b1f66">
    <div style="position:absolute;inset:110px;background:#2f6bff;box-shadow:0 0 60px #0b1f66">`);
  const picture = await sheet.screenshot();
  await sheet.close();
  return picture.toString('base64');
}

/** A letter with a picture attached to it. */
const withFile = (text: string, picture: string) => [
  'Content-Type: multipart/mixed; boundary="part"',
  '',
  '--part',
  'Content-Type: text/plain; charset=utf-8',
  '',
  text,
  '--part',
  'Content-Type: image/png; name="inside-blue.png"',
  'Content-Disposition: attachment; filename="inside-blue.png"',
  'Content-Transfer-Encoding: base64',
  '',
  ...(picture.match(/.{1,76}/g) ?? []),
  '--part--',
];

test('the mail and the domains', async ({ page, stand }) => {
  test.setTimeout(180_000);
  for (const zone of ['northwind.example', 'northwind-studio.example']) await stand.addZone(zone);
  await page.getByLabel('Setup code').fill(stand.at.setupCode);
  await page.getByLabel('Your name').fill('Dana Reyes');
  await page.getByLabel('Email address').fill('dana@northwind.example');
  await page.getByLabel('Password', { exact: true }).fill(stand.at.password);
  await page.getByRole('button', { name: 'Make my account' }).click();
  await page.getByLabel('Cloudflare token').fill(stand.at.cloudflareToken);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'Use this address' }).click();
  await page.getByRole('button', { name: 'Add northwind.example' }).click();
  await expect(page.getByText('northwind.example is being set up.')).toBeVisible();
  await page.getByRole('button', { name: 'Go on' }).click();
  await page.getByLabel('2. Paste it here').fill(stand.at.resendKey);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('That is all')).toBeVisible();
  await stand.skip(120);

  await stand.addZone('northwind-outlet.example');
  await page.goto(`${stand.at.url}/admin/domains`);
  await page.getByRole('button', { name: /^Add northwind-studio/ }).click();
  await stand.skip(120);
  await page.reload();
  await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
  await expect(page.getByText('northwind-outlet.example').first()).toBeVisible();
  await capture(
    page,
    'mail-domains',
    '/mail',
    "The Domains page of Runova Mail: two of Northwind's domains receive and send, and a third one waits with an Add button next to it.",
  );

  // The server's clock is ahead by what was skipped. Its letters come in on one morning.
  let ahead = 240;
  const skip = async (seconds: number) => {
    ahead += seconds;
    await stand.skip(seconds);
  };
  const now = () => new Date(Date.now() + ahead * 1000);
  const minutes = now().getUTCHours() * 60 + now().getUTCMinutes();
  await skip(((24 + 5) * 60 - minutes) * 60);

  const priya = 'priya@northwind.example';
  await stand.addPerson(priya);
  for (const [from, subject, text] of LETTERS) {
    await stand.deliver({ to: priya, from, subject, text });
    await skip(31 * 60);
  }
  const picture = await drawBox(page);
  let before = '';
  for (const [index, [from, subject, text]] of CONVERSATION.entries()) {
    const id = `<${index}.packaging@mail.example>`;
    const headers = [
      `From: ${from}`,
      `To: Priya Shah <${priya}>`,
      `Subject: ${subject}`,
      `Message-ID: ${id}`,
      ...(before ? [`In-Reply-To: ${before}`, `References: ${before}`] : []),
      'Authentication-Results: mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass',
      'MIME-Version: 1.0',
      ...(before ? ['Content-Type: text/plain; charset=utf-8', '', text] : withFile(text, picture)),
    ];
    const raw = Buffer.from(headers.join('\r\n')).toString('base64');
    await stand.deliver({ to: priya, from, subject, raw });
    await skip(17 * 60);
    before = id;
  }

  await page.clock.setFixedTime(now());
  await signOut(page);
  await signIn(page, stand, priya);
  const list = page.getByRole('list', { name: 'Conversations' });
  await expect(list.getByRole('listitem')).toHaveCount(LETTERS.length + 1);
  for (const [name, color] of [
    ['Launch', 'purple'],
    ['Suppliers', 'orange'],
  ] as const) {
    await page.getByRole('button', { name: 'New label' }).click();
    await page.getByLabel('Name').fill(name);
    await page.getByRole('radio', { name: color }).press('Space');
    await page.getByLabel('Name').press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  const label = async (name: string) => {
    await page.getByRole('toolbar').getByRole('button', { name: 'Labels' }).click();
    await page.getByRole('menuitemcheckbox', { name }).click();
    await page.keyboard.press('Escape');
  };
  // Not all of it is new.
  for (const [subject, its] of [
    ['Your pay slip for November', null],
    ['Agenda for Monday', 'Launch'],
    ['Pallet 4471', 'Suppliers'],
  ] as const) {
    await list.getByRole('listitem').filter({ hasText: subject }).click();
    await expect(page.locator('iframe[title^="Letter from"]').first()).toBeVisible();
    if (its) await label(its);
    await page.goBack();
  }
  await list.getByRole('listitem').filter({ hasText: 'Packaging for' }).click();
  await expect(
    page
      .frameLocator('iframe[title^="Letter from"]')
      .last()
      .getByText(/looks great/),
  ).toBeVisible();
  await label('Launch');
  await page.getByRole('toolbar').getByRole('button', { name: 'Star' }).click();
  await expect(page.getByText('inside-blue.png')).toBeVisible();
  await capture(
    page,
    'mail',
    '/mail',
    'An inbox in Runova Mail in the browser, with a conversation about packaging open next to the list of letters.',
  );
});

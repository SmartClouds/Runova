import type { FolderDto, IdentityDto, MailboxDto, MessageDto } from '@runova/mail-ui';
import { describe, expect, it } from 'vitest';
import { answerTo, isBlank, newLetter, splitText, wholeText, withSignature } from './answer';
import {
  boxPictures,
  fit,
  foldQuote,
  hidePictures,
  letterDocument,
  showPictures,
  textToHtml,
} from './letter';
import { hueOf, isAddress, readPeople, whoIsIn } from './people';
import { findPlace, ownFolders, slugOf } from './places';
import { laterTimes, when } from './when';

const folder = (kind: string, change: Partial<FolderDto> = {}): FolderDto => ({
  id: kind,
  kind,
  name: kind,
  parentId: null,
  position: 0,
  total: 0,
  unread: 0,
  ...change,
});
const trips = folder('custom', { id: 'trips', name: 'Trips' });
const mailbox: MailboxDto = {
  revision: 1,
  usedBytes: 0,
  quotaBytes: 1,
  folders: [
    folder('inbox'),
    folder('custom', { id: 'rome', name: 'Rome', parentId: 'trips' }),
    trips,
    folder('custom', { id: 'bills', name: 'Bills' }),
  ],
  labels: [{ id: 'red', name: 'Later', color: 'red' }],
};

describe('places', () => {
  it('finds a folder, a label and a search by the address bar', () => {
    expect(findPlace('inbox', mailbox)).toMatchObject({
      title: 'Inbox',
      query: { folder: 'inbox' },
    });
    expect(findPlace(slugOf(trips), mailbox)).toMatchObject({ title: 'Trips' });
    expect(findPlace('l-red', mailbox)).toMatchObject({ title: 'Later', query: { label: 'red' } });
    expect(findPlace('search', mailbox, 'a b')?.query).toEqual({ q: 'a b' });
    expect(findPlace('starred', mailbox)?.query).toEqual({ view: 'starred' });
    expect(findPlace('f-gone', mailbox)).toBeNull();
  });

  it('puts a folder below the one it is in', () => {
    const order = ownFolders(mailbox.folders).map(({ folder: { name }, depth }) => [name, depth]);
    expect(order).toEqual([
      ['Bills', 0],
      ['Trips', 0],
      ['Rome', 1],
    ]);
  });
});

describe('people', () => {
  it('reads what somebody pastes', () => {
    const pasted = 'Kim Moss <KIM@example.org>, "Lee, Jo" <lee@example.org>; me@x.org\n';
    expect(readPeople(pasted)).toEqual([
      { name: 'Kim Moss', address: 'kim@example.org' },
      { name: 'Lee, Jo', address: 'lee@example.org' },
      { name: null, address: 'me@x.org' },
    ]);
    expect(['a@b.co', 'a@b', 'a b@c.de', '<a@b.co>'].map(isAddress)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it('names the people of a conversation in little room', () => {
    const own = new Set(['sam@example.com']);
    const kim = { name: 'Kim Moss', address: 'kim@example.org' };
    const sam = { name: 'Sam', address: 'sam@example.com' };
    const named = (name: string) => ({ name, address: `${name}@x.org` });
    expect(whoIsIn([kim], own)).toBe('Kim Moss');
    expect(whoIsIn([kim, sam], own)).toBe('Kim, me');
    expect(whoIsIn([kim, named('A'), named('B'), named('C'), sam], own)).toBe('Kim, …, C, me');
    expect(hueOf('kim@example.org')).toBe(hueOf('kim@example.org'));
  });
});

describe('times', () => {
  const now = new Date(2026, 11, 16, 12).getTime();

  it('are as short as they can be', () => {
    expect(when(new Date(2026, 11, 16, 9, 5).getTime(), now)).toBe('09:05');
    expect(when(new Date(2026, 2, 3).getTime(), now)).toBe('Mar 3');
    expect(when(new Date(2025, 2, 3).getTime(), now)).toBe('Mar 3, 2025');
  });

  it('to send at lie ahead and none is there twice', () => {
    for (let day = 1; day <= 7; day++) {
      for (const hour of [0, 12, 23]) {
        const from = new Date(2026, 11, day, hour);
        const times = laterTimes(from);
        expect(times.every(({ at }) => at > from.getTime())).toBe(true);
        expect(new Set(times.map(({ at }) => at)).size).toBe(times.length);
      }
    }
  });
});

const LOOK = { isDark: true, hasImages: false, ink: '#eee', link: '#0f0' };
const letter = (change: Partial<MessageDto>, look = LOOK) =>
  letterDocument({ id: 'm', html: null, text: null, attachments: [], ...change }, look);

describe('a letter', () => {
  it('loads nothing from the internet until it may', () => {
    const { document } = letter({ html: '<p>Hi</p>' });
    expect(document).toContain("img-src 'self' data:\"");
    expect(document).toContain("default-src 'none'");
    expect(document).not.toContain('script-src');
    const asked = letter({ html: '<p>Hi</p>' }, { ...LOOK, hasImages: true });
    expect(asked.document).toContain("img-src 'self' https: data:");
  });

  it('is on white paper only when it has colors of its own', () => {
    expect(letter({ html: '<p>Hi</p>' }).isWhite).toBe(false);
    expect(letter({ html: '<p style="color:#111">Hi</p>' }).isWhite).toBe(true);
    expect(letter({ html: '<table bgcolor="#fff"></table>' }).isWhite).toBe(true);
    expect(letter({ text: 'color: red' }).isWhite).toBe(false);
  });

  it('shows text as text, with links that work', () => {
    const html = textToHtml(
      'Hi <b>\nsee https://example.org/a?b=1&c=2. Bye <www.example.net>\n\n> earlier\n> words',
    );
    expect(html).toContain('Hi &lt;b&gt;');
    expect(html).toContain('href="https://example.org/a?b=1&amp;c=2"');
    expect(html).toContain('>https://example.org/a?b=1&amp;c=2</a>. Bye');
    expect(html).toContain('&lt;<a href="https://www.example.net"');
    expect(html.indexOf('<details')).toBeLessThan(html.indexOf('&gt; earlier'));
    expect(textToHtml('> only this')).not.toContain('<details');
  });

  it('folds away what it answers, and nothing else', () => {
    const quote = '<div class="gmail_quote">On Monday:<blockquote>Shall we?</blockquote></div>';
    expect(foldQuote(`<div>Yes.</div>${quote}`)).toMatch(/Yes\.<\/div><details.*Shall we\?/s);
    const thunderbird =
      '<p>Yes.</p><div class="moz-cite-prefix">Kim wrote:</div><blockquote type="cite">Hm</blockquote>';
    expect(foldQuote(thunderbird)).toMatch(/Yes\.<\/p><details.*Kim wrote:.*Hm/s);
    // Nothing but a quote, and answers in between, have to be seen.
    expect(foldQuote(quote)).toBe(quote);
    const between = '<p>Hi</p><blockquote type="cite">Shall we?</blockquote><p>Yes</p>';
    expect(foldQuote(between)).toBe(between);
  });

  it('finds its pictures among its files, and puts the names back', () => {
    const files = [
      { index: 2, contentId: 'a b@x' },
      { index: 3, contentId: null },
    ];
    const shown = showPictures('<img src="cid:a%20b@x"><img src="cid:%other">', 'm', files);
    expect(shown).toBe(
      '<img src="/api/v1/mail/messages/m/attachments/2?inline=true"><img src="cid:%other">',
    );
    expect(hidePictures(shown, 'm', files)).toContain('"cid:a b@x"');
  });
});

const identity = (address: string, change: Partial<IdentityDto> = {}): IdentityDto => ({
  addressId: address,
  address,
  name: 'Sam',
  signature: '',
  isDefault: false,
  ...change,
});
const identities = [
  identity('sam@example.com', { isDefault: true, signature: '<p>Sam</p>' }),
  identity('info@example.com'),
];
const person = (name: string) => ({ name, address: `${name.toLowerCase()}@example.org` });
const SAM = { name: null, address: 'sam@example.com' };

const message = (change: Partial<MessageDto['summary']> = {}, rest: Partial<MessageDto> = {}) =>
  ({
    summary: {
      id: 'm1',
      from: person('Kim'),
      to: [{ name: null, address: 'info@example.com' }, person('Lee')],
      subject: 'Lunch',
      sentAt: new Date(2026, 11, 1, 10).getTime(),
      receivedAt: 0,
      ...change,
    },
    cc: [person('Max'), SAM],
    bcc: [],
    replyTo: [],
    html: '<p>Shall we?</p>',
    text: 'Shall we?',
    attachments: [],
    ...rest,
  }) as unknown as MessageDto;

const addresses = (list: { address: string }[]) => list.map(({ address }) => address);

describe('an answer', () => {
  it('goes back to who wrote, from the address they wrote to', () => {
    const answer = answerTo(message(), 'reply', identities);
    expect(answer).toMatchObject({ subject: 'Re: Lunch', answersId: 'm1', cc: [] });
    expect(addresses(answer.to)).toEqual(['kim@example.org']);
    expect(answer.from).toBe('sam@example.com');
    expect(answer.quote).toContain('Kim &lt;kim@example.org&gt; wrote:');
    expect(answer.quote).toContain('<p>Shall we?</p>');
    expect(answerTo(message({}, { cc: [] }), 'reply', identities).from).toBe('info@example.com');
  });

  it('to all leaves oneself out and names nobody twice', () => {
    const copied = message({}, { cc: [person('Max'), person('Lee'), SAM] });
    const all = answerTo(copied, 'replyAll', identities);
    expect(addresses(all.to)).toEqual(['kim@example.org', 'lee@example.org']);
    expect(addresses(all.cc)).toEqual(['max@example.org']);
    const note = message({ from: SAM, to: [SAM] }, { cc: [] });
    expect(addresses(answerTo(note, 'replyAll', identities).to)).toEqual(['sam@example.com']);
  });

  it('goes where the sender wants it, and on from a letter of ones own', () => {
    const list = message({}, { replyTo: [person('List')] });
    expect(addresses(answerTo(list, 'reply', identities).to)).toEqual(['list@example.org']);
    const own = message({ from: SAM, to: [person('Lee')] });
    expect(addresses(answerTo(own, 'reply', identities).to)).toEqual(['lee@example.org']);
  });

  it('does not say Re twice, and a forward names who it was for', () => {
    const again = answerTo(message({ subject: 'RE: Lunch' }), 'reply', identities);
    expect(again.subject).toBe('RE: Lunch');
    const forward = answerTo(message({ subject: '<b>' }), 'forward', identities);
    expect(forward).toMatchObject({ to: [], isForward: true, subject: 'Fwd: <b>' });
    expect(forward.quote).toContain('<b>Subject:</b> &lt;b&gt;');
    expect(forward.quote).toContain('<b>Cc:</b> Max');
    const plain = message({}, { html: null, text: '1 < 2' });
    expect(answerTo(plain, 'forward', identities).quote).toContain('1 &lt; 2');
  });

  it('is saved as one letter and taken apart again', () => {
    const answer = answerTo(message(), 'reply', identities);
    const parts = splitText(wholeText(answer));
    expect(parts).toEqual({ html: answer.html, quote: answer.quote });
    expect(splitText('<p>Hi</p>')).toEqual({ html: '<p>Hi</p>', quote: null });
  });

  it('changes its signature with the address it is from', () => {
    const { html } = newLetter(identities);
    const written = html.replace('<p></p>', '<p>Hi</p>');
    expect(withSignature(written, identities[1])).toBe('<p>Hi</p>');
    expect(withSignature('<p>Hi</p>', identities[0])).toBe(written);
    expect(withSignature(written, identities[0])).toBe(written);
  });

  it('is blank while only the signature is in it', () => {
    const fresh = newLetter(identities);
    expect(fresh.html).toContain('<p>Sam</p>');
    expect(isBlank(fresh.html)).toBe(true);
    expect(isBlank(`<p>Hi</p>${fresh.html}`)).toBe(false);
    expect(newLetter([]).from).toBeNull();
  });
});

describe('pictures that are not loaded', () => {
  it('leave a box of their size, and what only counts readers leaves nothing', () => {
    const box = boxPictures(
      '<p><img src="https://x.org/a.png" width="200" height="80" alt="A &lt;b&gt; parcel"><img src="https://x.org/1.gif" width="1" height="1" alt="x"><img></p>',
    );
    expect(box).toBe(
      '<p><span class="runova_picture" style="width: 200px; height: 80px;">A &lt;b&gt; parcel</span></p>',
    );
  });

  it('are not those that came with the letter', () => {
    const own = '<img src="/api/v1/a?inline=true"><img src="data:image/png;base64,AA">';
    expect(boxPictures(own)).toBe(own);
  });
});

describe('a letter that is too wide', () => {
  const page = (scrollWidth: number, clientWidth: number) => {
    const letter = document.implementation.createHTMLDocument();
    Object.defineProperties(letter.documentElement, {
      scrollWidth: { value: scrollWidth },
      clientWidth: { value: clientWidth },
    });
    fit(letter);
    return letter.body.style.zoom;
  };

  it('is drawn smaller, but never so small that nobody can read it', () => {
    expect(page(600, 600)).toBe('');
    expect(page(640, 512)).toBe('0.8');
    expect(page(9999, 400)).toBe('0.5');
    expect(page(600, 0)).toBe('');
  });
});

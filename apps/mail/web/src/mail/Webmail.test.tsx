import { act, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Refusal } from '../../../../../packages/mail-ui/src/testing/mail';
import { folder, KIM, mailbox, message, SAM, summary, thread } from './testing/samples';
import { open, server } from './testing/show';

vi.mock('./live', () => ({ useLive: () => undefined }));
const composer = vi.hoisted(() => ({ openings: [] as unknown[] }));
vi.mock('./Composer', () => ({
  default: ({ opening }: { opening: unknown }) => {
    composer.openings.push(opening);
    return <div role="dialog">Composer</div>;
  },
}));

const actions = (mail: ReturnType<typeof server>) => mail.sent('POST /mail/actions');
const list = () => screen.findByRole('list', { name: 'Conversations' });

beforeEach(() => {
  localStorage.clear();
  composer.openings.length = 0;
});

describe('the places', () => {
  it('lists what is there, and goes where somebody presses', async () => {
    const mail = server();
    const { user, place } = open(mail);
    const nav = await screen.findByRole('navigation', { name: 'Mailbox' });
    expect(within(nav).getByRole('button', { name: /^Inbox/ })).toHaveTextContent('Inbox1');
    expect(await list()).toHaveTextContent('Lunch');
    expect(document.title).toBe('(1) Inbox - Runova Mail');

    await user.click(within(nav).getByRole('button', { name: 'Trips' }));
    expect(place.current).toBe('/mail/f-trips');
    await waitFor(() => expect(mail.requests.at(-1)?.path).toContain('folder=trips'));
    await user.click(within(nav).getByRole('button', { name: 'Later' }));
    await waitFor(() => expect(mail.requests.at(-1)?.path).toContain('label=later'));
  });

  it('comes to the inbox when a place is not there', async () => {
    const { place } = open(server(), '/mail/f-gone');
    await list();
    expect(place.current).toBe('/mail/inbox');
  });

  it('says what is empty, what failed, and shows only unread mail', async () => {
    const mail = server({ 'GET /mail/threads': { items: [], next: null } });
    const { user, place } = open(mail);
    expect(await screen.findByText('Your inbox is empty')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Unread' }));
    expect(await screen.findByText('Everything is read')).toBeVisible();
    expect(mail.requests.at(-1)?.path).toContain('view=unread');
    await user.click(screen.getByRole('button', { name: 'Show all' }));
    expect(place.current).toBe('/mail/inbox');
  });

  it('tries again when the list cannot be read', async () => {
    const mail = server({ 'GET /mail/threads': new Refusal(409, 'conflict', 'Broken.') });
    const { user } = open(mail);
    expect(await screen.findByText('Broken.')).toBeVisible();
    mail.answers['GET /mail/threads'] = { items: [thread('two')], next: null };
    await user.click(screen.getByRole('button', { name: /again/i }));
    expect(await screen.findByText('About two')).toBeVisible();
  });

  it('reads the next page', async () => {
    const mail = server({
      'GET /mail/threads': ({ path }: { path: string }) =>
        path.includes('cursor=7')
          ? { items: [thread('three')], next: null }
          : { items: [thread('two')], next: '7' },
    });
    const { user } = open(mail);
    await user.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('About three')).toBeVisible();
    expect(screen.getByText('About two')).toBeVisible();
  });

  it('makes a folder and a label, and says when a name is taken', async () => {
    const mail = server({ 'POST /mail/folders': new Refusal(409, 'conflict', 'Taken.') });
    const { user } = open(mail);
    await user.click(await screen.findByRole('button', { name: 'New folder' }));
    await user.type(await screen.findByLabelText('Name'), 'Bills');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Taken.')).toBeVisible();
    mail.answers['POST /mail/folders'] = folder('custom', { id: 'bills', name: 'Bills' });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mail.sent('POST /mail/folders').at(-1)).toEqual({ name: 'Bills', parentId: null });

    mail.answers['POST /mail/labels'] = { id: 'x', name: 'Work', color: 'green' };
    await user.click(screen.getByRole('button', { name: 'New label' }));
    await user.type(await screen.findByLabelText('Name'), 'Work');
    await user.click(screen.getByRole('radio', { name: 'green' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(mail.sent('POST /mail/labels')).toEqual([{ name: 'Work', color: 'green' }]),
    );
  });
});

describe('the list', () => {
  it('does something to what was chosen', async () => {
    const mail = server();
    const { user } = open(mail);
    await user.click(await screen.findByRole('checkbox', { name: 'Choose Lunch' }));
    expect(screen.getByText('1 chosen')).toBeVisible();
    await user.click(screen.getByRole('checkbox', { name: 'Choose all' }));
    expect(screen.getByText('2 chosen')).toBeVisible();
    const bar = screen.getByRole('toolbar');
    await user.click(within(bar).getByRole('button', { name: 'Archive' }));

    await waitFor(() =>
      expect(actions(mail)).toEqual([
        { action: 'archive', threadIds: ['one', 'two'], inFolderId: 'inbox' },
      ]),
    );
    expect(screen.queryByText('2 chosen')).not.toBeInTheDocument();
    expect(await screen.findByText('2 conversations archived.')).toBeVisible();
  });

  it('chooses everything between two', async () => {
    const items = ['a', 'b', 'c', 'd'].map((id) => thread(id));
    const { user } = open(server({ 'GET /mail/threads': { items, next: null } }));
    await user.click(await screen.findByRole('checkbox', { name: 'Choose About a' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('checkbox', { name: 'Choose About c' }));
    await user.keyboard('{/Shift}');
    expect(screen.getByText('3 chosen')).toBeVisible();
  });

  it('moves and labels through the menus', async () => {
    const mail = server();
    const { user } = open(mail);
    await user.click(await screen.findByRole('checkbox', { name: 'Choose Lunch' }));
    await user.click(within(screen.getByRole('toolbar')).getByRole('button', { name: 'Labels' }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Later' }));
    await waitFor(() =>
      expect(actions(mail)).toEqual([{ action: 'label', threadIds: ['one'], labelId: 'later' }]),
    );
    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Move to' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Trips' }));
    await waitFor(() =>
      expect(actions(mail).at(-1)).toEqual({
        action: 'move',
        threadIds: ['one'],
        folderId: 'trips',
        inFolderId: 'inbox',
      }),
    );
  });

  it('takes what is dragged onto a folder', async () => {
    const mail = server();
    open(mail);
    const row = (await within(await list()).findByText('Lunch')).closest('li');
    const target = screen.getByRole('button', { name: 'Trips' });
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (type: string, text: string) => data.set(type, text),
      getData: (type: string) => data.get(type) ?? '',
      get types() {
        return [...data.keys()];
      },
    };
    if (!row) throw new Error('no row');
    fireEvent.dragStart(row, { dataTransfer });
    const over = createEvent.dragOver(target, { dataTransfer });
    fireEvent(target, over);
    expect(over.defaultPrevented).toBe(true);
    fireEvent.drop(target, { dataTransfer });
    await waitFor(() =>
      expect(actions(mail)).toEqual([
        { action: 'move', folderId: 'trips', threadIds: ['one'], inFolderId: 'inbox' },
      ]),
    );
    // Only the server puts mail into Sent.
    const sent = createEvent.dragOver(screen.getByRole('button', { name: 'Sent' }), {
      dataTransfer,
    });
    fireEvent(screen.getByRole('button', { name: 'Sent' }), sent);
    expect(sent.defaultPrevented).toBe(false);
  });

  it('deletes from the trash only after a question, and empties it', async () => {
    const mail = server({ 'POST /mail/folders/trash/empty': { changed: 2, messages: [] } });
    const { user } = open(mail, '/mail/trash');
    await user.click(await screen.findByRole('checkbox', { name: 'Choose Lunch' }));
    await user.click(screen.getByRole('button', { name: 'Delete for good' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(actions(mail)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Put it back' }));
    await waitFor(() =>
      expect(actions(mail)).toEqual([
        { action: 'restore', threadIds: ['one'], inFolderId: 'trash' },
      ]),
    );
    await user.click(await screen.findByRole('button', { name: 'Empty' }));
    await user.click(await screen.findByRole('button', { name: 'Delete everything' }));
    await waitFor(() => expect(mail.sent('POST /mail/folders/trash/empty')).toHaveLength(1));
  });

  it('throws a draft away without the conversation it answers', async () => {
    const items = [thread('one', { subject: 'Re: Lunch', sendState: 'draft', to: [KIM] })];
    const mail = server({ 'GET /mail/threads': { items, next: null } });
    const { user } = open(mail, '/mail/drafts');
    expect(await screen.findByText('To: Kim Moss')).toBeVisible();
    expect(screen.getByText('Draft')).toBeVisible();
    await user.click(screen.getByRole('checkbox', { name: 'Choose Re: Lunch' }));
    await user.click(
      within(screen.getByRole('toolbar')).getByRole('button', { name: 'Throw away' }),
    );
    await waitFor(() =>
      expect(actions(mail)).toEqual([
        { action: 'trash', threadIds: ['one'], inFolderId: 'drafts' },
      ]),
    );
  });
});

describe('a conversation', () => {
  it('opens with what is new in it, which is read then', async () => {
    const mail = server();
    const { user, place } = open(mail);
    await user.click(await screen.findByRole('button', { name: /Lunch$/ }));
    expect(place.current).toBe('/mail/inbox/one');
    const reading = screen.getByRole('region', { name: 'Conversation' });
    expect(await within(reading).findByRole('heading', { name: 'Lunch' })).toBeVisible();

    const frame = await within(reading).findByTitle('Letter from kim@example.org');
    expect(frame).toHaveAttribute(
      'sandbox',
      'allow-same-origin allow-popups allow-popups-to-escape-sandbox',
    );
    expect(frame.getAttribute('srcdoc')).toContain('Shall we have lunch?');
    await waitFor(() => expect(actions(mail)).toEqual([{ action: 'read', messageIds: ['m2'] }]));
    expect(mail.requests.some(({ path }) => path.includes('/messages/m1'))).toBe(false);

    await user.click(within(reading).getAllByRole('button', { name: 'Kim Moss' })[0] as Element);
    await waitFor(() => expect(within(reading).getAllByTitle(/^Letter from/)).toHaveLength(2));
  });

  it('closes when it is thrown away', async () => {
    const mail = server();
    const { user, place } = open(mail, '/mail/inbox/one');
    const reading = await screen.findByRole('region', { name: 'Conversation' });
    await user.click(await within(reading).findByRole('button', { name: 'Move to the trash' }));
    await waitFor(() => expect(place.current).toBe('/mail/inbox'));
    await waitFor(() =>
      expect(actions(mail)).toContainEqual({ action: 'trash', threadIds: ['one'] }),
    );
  });

  it('loads pictures from the internet when asked, or always for a sender', async () => {
    const remote = message(summary('m3'), { hasRemoteImages: true });
    const mail = server({
      'GET /mail/messages/m3': ({ path }: { path: string }) =>
        path.includes('images=true') ? { ...remote, html: '<img src="https://x.org/a">' } : remote,
    });
    const { user } = open(mail, '/mail/inbox/two');
    expect(await screen.findByText(/not loaded/)).toBeVisible();
    expect(screen.getByTitle(/^Letter from/).getAttribute('srcdoc')).toContain(
      "img-src 'self' data:\"",
    );
    await user.click(screen.getByRole('button', { name: 'Always from this sender' }));
    await waitFor(() =>
      expect(screen.getByTitle(/^Letter from/).getAttribute('srcdoc')).toContain('https://x.org/a'),
    );
    expect(localStorage.getItem('runova-mail-preferences')).toContain('kim@example.org');
    expect(screen.queryByText(/not loaded/)).not.toBeInTheDocument();
  });

  it('loads no pictures for a sender that only looks like one to always load them for', async () => {
    localStorage.setItem(
      'runova-mail-preferences',
      JSON.stringify({ imagesFrom: ['kim@example.org'] }),
    );
    const forged = message(summary('m3'), { hasRemoteImages: true, senderCheck: 'fail' });
    const mail = server({ 'GET /mail/messages/m3': forged });
    const { user } = open(mail, '/mail/inbox/two');
    expect(await screen.findByText(/Nothing proves/)).toBeVisible();
    expect(await screen.findByText(/not loaded/)).toBeVisible();
    const asked = () => mail.requests.filter(({ path }) => path.includes('images=true'));
    expect(asked()).toEqual([]);
    // It can still be asked for, this once.
    expect(screen.queryByRole('button', { name: 'Always from this sender' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show them' }));
    await waitFor(() => expect(asked()).toHaveLength(1));
  });

  it('warns about a sender nothing proves, and blocks one', async () => {
    const mail = server({
      'GET /mail/messages/m3': message(summary('m3'), { senderCheck: 'fail' }),
      'POST /mail/senders': { id: 's', sender: KIM.address, allow: false },
    });
    const { user } = open(mail, '/mail/inbox/two');
    expect(await screen.findByText(/Nothing proves/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'More for this message' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Block kim@example.org' }));
    await waitFor(() =>
      expect(mail.sent('POST /mail/senders')).toEqual([{ sender: KIM.address, allow: false }]),
    );
  });

  it('says what became of a letter that was sent', async () => {
    const sent = summary('m3', { from: SAM, to: [KIM], sendState: 'sent', folderId: 'sent' });
    const bounced = [{ address: KIM.address, state: 'bounced', detail: 'No such user', at: 1 }];
    const mail = server({
      'GET /mail/threads/two': [sent],
      'GET /mail/messages/m3': message(sent, { deliveries: bounced }),
    });
    open(mail, '/mail/sent/two');
    expect(await screen.findByText(/came back: No such user/)).toBeVisible();
  });

  it('takes one back that waits to go', async () => {
    const later = summary('m3', { from: SAM, sendState: 'scheduled', sendAt: Date.now() + 1e7 });
    const mail = server({
      'GET /mail/threads/two': [later],
      'GET /mail/messages/m3': message(later),
      'POST /mail/drafts/m3/cancel': { id: 'm3', sendState: 'draft', sendAt: null },
    });
    const { user } = open(mail, '/mail/drafts/two');
    await user.click(await screen.findByRole('button', { name: 'Do not send' }));
    expect(await screen.findByText('It is a draft again.')).toBeVisible();
  });

  it('shows the files that are not in the text', async () => {
    const file = { fileName: 'plan.pdf', contentType: 'application/pdf', size: 2048 };
    const attachments = [
      { ...file, index: 0, contentId: null, inline: false },
      { ...file, index: 1, fileName: 'logo.png', contentId: 'logo', inline: true },
      {
        ...file,
        index: 2,
        fileName: 'cat.png',
        contentType: 'image/png',
        contentId: null,
        inline: false,
      },
    ];
    const mail = server({
      'GET /mail/messages/m3': message(summary('m3'), {
        attachments,
        html: '<img src="cid:logo">',
      }),
      'GET /mail/messages/m3/attachments/0': undefined,
    });
    const { user } = open(mail, '/mail/inbox/two');
    const files = await screen.findByRole('list', { name: 'Files' });
    expect(within(files).getAllByRole('listitem')).toHaveLength(2);
    await user.click(within(files).getByRole('button', { name: 'Save plan.pdf' }));
    expect(mail.requests.at(-1)?.saveAs).toBe('plan.pdf');
    await user.click(within(files).getByRole('button', { name: 'Show cat.png' }));
    expect(await screen.findByRole('img', { name: 'cat.png' })).toBeVisible();
  });

  it('leaves out what is in the trash, and shows it when asked', async () => {
    const mail = server({
      'GET /mail/threads/one': [summary('m1'), summary('m2', { folderId: 'trash' })],
    });
    const { user } = open(mail, '/mail/inbox/one');
    const note = await screen.findByText(/1 message of this conversation is elsewhere/);
    expect(screen.getAllByRole('article')).toHaveLength(1);
    await user.click(within(note).getByRole('button', { name: 'Show' }));
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });

  it('answers, forwards and goes on with a draft', async () => {
    const draft = summary('m2', { sendState: 'draft', folderId: 'drafts', from: SAM });
    const mail = server({
      'GET /mail/threads/one': [summary('m1'), draft],
      'GET /mail/drafts/m2': {
        ...{ id: 'm2', version: 3, threadId: 'one', from: SAM, to: [KIM], cc: [], bcc: [] },
        ...{
          subject: 'Re: Lunch',
          html: '<p>Yes</p>',
          answersId: 'm1',
          isForward: false,
          files: [],
        },
      },
    });
    const { user } = open(mail, '/mail/inbox/one');
    await user.click(await screen.findByRole('button', { name: 'Reply' }));
    await waitFor(() =>
      expect(composer.openings.at(-1)).toMatchObject({
        draft: { version: 0, writing: { subject: 'Re: Lunch', to: [KIM], answersId: 'm1' } },
      }),
    );
    const card = screen.getByRole('article', { name: 'Draft' });
    await user.click(within(card).getByRole('button'));
    await waitFor(() =>
      expect(composer.openings.at(-1)).toMatchObject({
        id: 'm2',
        draft: { version: 3, writing: { html: '<p>Yes</p>' } },
      }),
    );
  });
});

describe('the keys', () => {
  const press = (key: string) =>
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });

  it('walk, open, sort and undo', async () => {
    const mail = server();
    const { place } = open(mail);
    await within(await list()).findByText('Lunch');
    press('j');
    press('j');
    press('o');
    await waitFor(() => expect(place.current).toBe('/mail/inbox/two'));
    press('k');
    await waitFor(() => expect(place.current).toBe('/mail/inbox/one'));
    press('e');
    await waitFor(() => expect(place.current).toBe('/mail/inbox'));
    await waitFor(() =>
      expect(actions(mail)).toContainEqual({
        action: 'archive',
        threadIds: ['one'],
        inFolderId: 'inbox',
      }),
    );
    await screen.findByText('1 conversation archived.');
    press('z');
    await waitFor(() =>
      expect(actions(mail).at(-1)).toEqual({
        action: 'move',
        folderId: 'inbox',
        messageIds: ['m1'],
      }),
    );
  });

  it('choose, open the menus, write, and list themselves', async () => {
    const mail = server();
    const { user, place } = open(mail);
    await within(await list()).findByText('Lunch');
    press('j');
    press('v');
    expect(await screen.findByRole('menu')).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    press('?');
    expect(await screen.findByRole('heading', { name: 'Keys' })).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByText('Keys')).not.toBeInTheDocument());
    press('g');
    press('t');
    await waitFor(() => expect(place.current).toBe('/mail/sent'));
    press('c');
    await waitFor(() => expect(composer.openings).toHaveLength(1));
  });
});

describe('the search', () => {
  it('is an address, and the form writes it', async () => {
    const mail = server();
    const { user, place } = open(mail);
    await user.type(await screen.findByLabelText('Search mail'), 'lunch{Enter}');
    expect(place.current).toBe('/mail/search?q=lunch');
    await waitFor(() => expect(mail.requests.at(-1)?.path).toContain('q=lunch'));

    await user.click(screen.getByRole('button', { name: 'Search options' }));
    const form = await screen.findByRole('form', { name: 'Search options' });
    expect(within(form).getByLabelText('Has the words')).toHaveValue('lunch');
    await user.type(within(form).getByLabelText('From'), 'Kim Moss');
    await user.click(within(form).getByRole('checkbox', { name: 'Has files' }));
    await user.click(within(form).getByRole('button', { name: 'Search' }));
    await waitFor(() =>
      expect(new URLSearchParams(place.current.split('?')[1]).get('q')).toBe(
        'from:"Kim Moss" has:attachment lunch',
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    await waitFor(() => expect(place.current).toBe('/mail/inbox'));
  });
});

it('says that somebody has no address to write from', async () => {
  const mail = server({ 'GET /mail/identities': [], 'GET /mail': mailbox({ labels: [] }) });
  const { user } = open(mail);
  await user.click(await screen.findByRole('button', { name: 'Write' }));
  expect(await screen.findByText(/no address to write from/)).toBeVisible();
  expect(composer.openings).toHaveLength(0);
});

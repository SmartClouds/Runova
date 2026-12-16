import type { MailRequest } from '@runova/mail-ui';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode, RefObject } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Refusal } from '../../../../../packages/mail-ui/src/testing/mail';
import type { TextHandle } from './Editor';
import { setPreferences } from './preferences';
import { identity, KIM, message, SAM, summary } from './testing/samples';
import { open, server } from './testing/show';

vi.mock('./live', () => ({ useLive: () => undefined }));
// What the editor itself does has its own tests. Here it is a field with the text.
vi.mock('./Editor', async () => {
  const { useEffect, useState } = await import('react');
  return {
    Editor: ({
      html,
      handle,
      tools,
      onChange,
      onFiles,
    }: {
      html: string;
      handle: RefObject<TextHandle | null>;
      tools: ReactNode;
      onChange: (html: string) => void;
      onFiles: (files: File[], isInText: boolean) => void;
    }) => {
      const [value, setValue] = useState(html);
      useEffect(() => {
        handle.current = {
          focus: () => undefined,
          replace: setValue,
          addPicture: (url) => onChange(`${value}<img src="${url}">`),
        };
      });
      return (
        <>
          <textarea
            aria-label="Text"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              onChange(event.target.value);
            }}
            onPaste={() => onFiles([new File(['x'], 'cat.png', { type: 'image/png' })], true)}
          />
          {tools}
        </>
      );
    },
  };
});

interface Saved {
  version: number;
  html: string;
  subject: string;
  to: { address: string }[];
  from: string;
}

/** A server that also keeps drafts, each with a version. */
function writing(given: Record<string, unknown> = {}) {
  const kept = { version: 0, files: 0 };
  const mail = server();
  const base = mail.answers;
  const drafts: Record<string, unknown> = {};
  mail.answers = new Proxy(base, {
    has: (_, key) => resolve(String(key)) !== undefined || key in base,
    get: (_, key: string) => resolve(key) ?? base[key],
  });
  function resolve(route: string): unknown {
    const [method = '', path = ''] = route.split(' ');
    const name = `${method} ${path.replace(/^\/mail\/drafts\/[^/]+/, 'draft')}`;
    if (name in given) return given[name];
    if (name === 'PUT draft')
      return ({ json }: MailRequest) => ({ ...(json as object), version: ++kept.version });
    if (name === 'DELETE draft') return () => undefined;
    if (name === 'POST draft/files')
      return ({ path: asked }: MailRequest) => {
        const query = new URLSearchParams(asked.split('?')[1]);
        const inline = query.get('inline') === 'true';
        const index = kept.files++;
        return {
          ...{ index, fileName: query.get('name'), contentType: query.get('type'), size: 4096 },
          ...{ inline, contentId: inline ? `p${index}` : null },
        };
      };
    if (name === 'POST draft/files/copy')
      return () => [
        {
          index: 9,
          fileName: 'plan.pdf',
          contentType: 'application/pdf',
          size: 10,
          inline: false,
          contentId: null,
        },
      ];
    if (/^DELETE draft\/files/.test(name)) return () => undefined;
    if (name === 'POST draft/send') return { id: 'x', sendState: 'scheduled', sendAt: 1 };
    if (name === 'POST draft/cancel') return { id: 'x', sendState: 'draft', sendAt: null };
    return drafts[route];
  }
  const requests = (method: string, end = '') =>
    mail.requests.filter(
      (one) =>
        one.method === method &&
        new RegExp(`/mail/drafts/[^/]+${end}$`).test(one.path.split('?')[0] ?? ''),
    );
  return {
    mail,
    saves: () => requests('PUT').map((one) => one.json as Saved),
    sends: () => requests('POST', '/send').map((one) => one.json),
    requests,
  };
}

async function compose(mail: ReturnType<typeof writing>['mail']) {
  const shown = open(mail);
  await shown.user.click(await screen.findByRole('button', { name: 'Write' }));
  const composer = await screen.findByRole('dialog', { name: 'New message' });
  return { ...shown, composer: within(composer), element: composer };
}

// The composer comes lazily. Loaded cold, on a busy machine, it took longer than a test waits for
// the dialog, so it is loaded once before the tests.
beforeAll(async () => {
  await import('./Composer');
});
beforeEach(() => localStorage.clear());

describe('writing a letter', () => {
  it('saves itself, goes out, and can be taken back', async () => {
    const { mail, saves, sends, requests } = writing();
    const { user, composer } = await compose(mail);
    await user.type(composer.getByLabelText('To'), 'kim@example.org,');
    await user.type(composer.getByLabelText('Subject'), 'Lunch');
    await user.type(composer.getByLabelText('Text'), 'Shall we?');
    expect(await composer.findByText('Saved', undefined, { timeout: 4_000 })).toBeVisible();
    expect(saves().at(-1)).toMatchObject({
      from: SAM.address,
      to: [{ name: null, address: 'kim@example.org' }],
      subject: 'Lunch',
      html: expect.stringContaining('Shall we?'),
    });

    await user.click(composer.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Sent.')).toBeVisible();
    expect(sends()).toEqual([{ version: saves().length, undoSeconds: 10 }]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    mail.answers['GET /mail/threads'] = { items: [], next: null };
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(requests('POST', '/cancel')).toHaveLength(1));
  });

  it('is not sent to nobody, to no address, or without a question where something is missing', async () => {
    const { mail, sends } = writing();
    const { user, composer } = await compose(mail);
    const send = composer.getByRole('button', { name: 'Send' });
    await user.click(send);
    expect(composer.getByRole('alert')).toHaveTextContent('Say who it is for.');
    await user.type(composer.getByLabelText('To'), 'kim{Enter}');
    await user.click(send);
    expect(composer.getByRole('alert')).toHaveTextContent('kim is not an address.');
    await user.type(composer.getByLabelText('To'), '{Backspace}kim@example.org{Enter}');
    await user.click(send);
    expect(await screen.findByText('Send it without a subject?')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.type(composer.getByLabelText('Text'), 'See the attached plan');
    await user.click(send);
    expect(await screen.findByText('Send it without a file?')).toBeVisible();
    expect(sends()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Send anyway' }));
    await waitFor(() => expect(sends()).toHaveLength(1));
  });

  it('stays open with the reason when the server does not send it', async () => {
    const { mail } = writing({ 'POST draft/send': new Refusal(409, 'conflict', 'No way out.') });
    const { user, composer } = await compose(mail);
    await user.type(composer.getByLabelText('To'), 'kim@example.org{Enter}');
    await user.type(composer.getByLabelText('Subject'), 'Lunch{Control>}{Enter}{/Control}');
    expect(await composer.findByText('No way out.')).toBeVisible();
    expect(composer.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('suggests people somebody wrote with', async () => {
    const { mail, saves } = writing();
    mail.answers['GET /mail/contacts'] = [KIM, { name: 'Kit', address: 'kit@example.org' }];
    const { user, composer } = await compose(mail);
    await user.type(composer.getByLabelText('To'), 'ki');
    expect(await composer.findAllByRole('option')).toHaveLength(2);
    await user.keyboard('{ArrowDown}{Enter}ki');
    // Nobody is there twice.
    expect(await composer.findAllByRole('option')).toHaveLength(1);
    await user.click(composer.getByRole('option'));
    await waitFor(
      () =>
        expect(
          saves()
            .at(-1)
            ?.to.map(({ address }) => address),
        ).toEqual(['kit@example.org', 'kim@example.org']),
      { timeout: 4_000 },
    );
    await user.click(composer.getByRole('button', { name: 'Remove Kit' }));
    expect(composer.queryByText('Kit')).not.toBeInTheDocument();
  });

  it('takes many people who were pasted, and copies for others', async () => {
    const { mail } = writing();
    const { user, composer } = await compose(mail);
    await user.click(composer.getByRole('button', { name: 'Cc, Bcc' }));
    await user.click(composer.getByLabelText('Bcc'));
    await user.paste('Kim Moss <kim@example.org>, lee@example.org');
    expect(composer.getByText('Kim Moss')).toBeVisible();
    expect(composer.getByText('lee@example.org')).toBeVisible();
  });

  it('adds files and pictures, and takes them away', async () => {
    const { mail, saves, requests } = writing();
    const { user, composer, element } = await compose(mail);
    await user.upload(
      element.querySelector('input[type=file]') as HTMLInputElement,
      new File(['x'], 'plan.pdf', { type: 'application/pdf' }),
    );
    const files = await composer.findByRole('list', { name: 'Files' });
    expect(await within(files).findByText('plan.pdf')).toBeVisible();
    fireEvent.paste(composer.getByLabelText('Text'));
    await waitFor(() => expect(saves().at(-1)?.html).toContain('"cid:p1"'), { timeout: 4_000 });
    await user.click(composer.getByRole('button', { name: 'Remove plan.pdf' }));
    await waitFor(() => expect(requests('DELETE', '/files/0')).toHaveLength(1));
    expect(composer.queryByText('cat.png')).not.toBeInTheDocument();
  });

  it('says when a file is refused', async () => {
    const { mail } = writing({
      'POST draft/files': new Refusal(413, 'payload-too-large', 'Too big.'),
    });
    const { composer, element } = await compose(mail);
    fireEvent.drop(element, { dataTransfer: { files: [new File(['x'], 'film.mov')] } });
    expect(await screen.findByText('film.mov: Too big.')).toBeVisible();
    expect(composer.queryByText('film.mov')).not.toBeInTheDocument();
  });

  it('brings the signature of the address it is from', async () => {
    const { mail } = writing();
    mail.answers['GET /mail/identities'] = [
      identity({ signature: '<p>Sam</p>' }),
      identity({
        addressId: 'a2',
        address: 'info@example.com',
        isDefault: false,
        signature: '<p>Info</p>',
      }),
    ];
    const { user, composer } = await compose(mail);
    expect(composer.getByLabelText<HTMLTextAreaElement>('Text').value).toContain('<p>Sam</p>');
    await user.selectOptions(composer.getByLabelText('From'), 'info@example.com');
    const text = composer.getByLabelText<HTMLTextAreaElement>('Text').value;
    expect(text).toContain('<p>Info</p>');
    expect(text).not.toContain('<p>Sam</p>');
  });

  it('goes out later', async () => {
    const { mail, sends } = writing();
    const { user, composer } = await compose(mail);
    await user.type(composer.getByLabelText('To'), 'kim@example.org{Enter}');
    await user.type(composer.getByLabelText('Subject'), 'Lunch');
    await user.click(composer.getByRole('button', { name: 'Send later' }));
    await user.click(await screen.findByRole('menuitem', { name: /Choose a time/ }));
    const time = await screen.findByLabelText('Day and time');
    fireEvent.change(time, { target: { value: '2020-01-01T08:00' } });
    expect(screen.getByRole('alert')).toHaveTextContent('still to come');
    const year = new Date().getFullYear() + 1;
    fireEvent.change(time, { target: { value: `${year}-01-01T08:00` } });
    await user.click(screen.getByRole('button', { name: 'Send then' }));
    expect(await screen.findByText(/It goes out Jan 1/)).toBeVisible();
    expect(sends()).toEqual([
      expect.objectContaining({ undoSeconds: 0, at: new Date(year, 0, 1, 8).getTime() }),
    ]);
  });

  it('is kept when it is closed, and gone when it is thrown away', async () => {
    const { mail, saves, requests } = writing();
    const { user, composer } = await compose(mail);
    await user.type(composer.getByLabelText('Text'), 'Words');
    await user.click(composer.getByRole('button', { name: 'Save and close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(saves()).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Write' }));
    const again = within(await screen.findByRole('dialog', { name: 'New message' }));
    await user.type(again.getByLabelText('Text'), 'Words');
    await user.click(again.getByRole('button', { name: 'Throw away' }));
    await user.click(
      within(await screen.findByRole('dialog', { name: /Throw this/ })).getByRole('button', {
        name: 'Throw away',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(requests('DELETE').length).toBeLessThanOrEqual(1);
  });

  it('says that another device was faster, and lets somebody choose', async () => {
    let isBehind = true;
    const theirs = {
      ...{ id: 'x', version: 7, threadId: 't', from: SAM, to: [], cc: [], bcc: [], files: [] },
      ...{ subject: 'Theirs', html: '<p>Theirs</p>', answersId: null, isForward: false },
    };
    const { mail } = writing({
      'PUT draft': () =>
        isBehind ? new Refusal(409, 'conflict', 'Changed elsewhere.') : { ...theirs, version: 8 },
      'GET draft': theirs,
    });
    const { user, composer } = await compose(mail);
    await user.type(composer.getByLabelText('Subject'), 'Mine');
    expect(
      await composer.findByText(/changed on another device/, undefined, { timeout: 4_000 }),
    ).toBeVisible();
    isBehind = false;
    await user.click(composer.getByRole('button', { name: 'Take the other one' }));
    await waitFor(() => expect(composer.getByLabelText('Subject')).toHaveValue('Theirs'));
    expect(composer.getByLabelText('Text')).toHaveValue('<p>Theirs</p>');
    expect(composer.queryByText(/changed on another device/)).not.toBeInTheDocument();
  });

  it('goes on as a new letter when the draft is gone', async () => {
    let isGone = true;
    const { mail, saves } = writing({
      'PUT draft': ({ json }: MailRequest) => {
        if (isGone) return new Refusal(404, 'not-found', 'Gone.');
        return { ...(json as object), version: 1 };
      },
    });
    const { user, composer } = await compose(mail);
    await user.type(composer.getByLabelText('Subject'), 'Mine');
    const again = await composer.findByRole(
      'button',
      { name: 'Go on as a new letter' },
      { timeout: 4_000 },
    );
    isGone = false;
    await user.click(again);
    const next = within(await screen.findByRole('dialog', { name: 'Mine' }));
    expect(await next.findByText('Saved', undefined, { timeout: 4_000 })).toBeVisible();
    expect(saves().at(-1)).toMatchObject({ version: 0, subject: 'Mine' });
  });

  it('comes back by itself when it was never saved', async () => {
    localStorage.setItem(
      'runova-mail-unsaved',
      JSON.stringify([
        {
          ...{ id: 'x', me: 'me', version: 2, files: [] },
          writing: {
            ...{
              from: SAM.address,
              to: [KIM],
              cc: [],
              bcc: [],
              subject: 'Lost',
              html: '<p>Hi</p>',
            },
            ...{ quote: null, answersId: null, isForward: false },
          },
        },
      ]),
    );
    const { mail, saves } = writing();
    open(mail);
    expect(await screen.findByRole('dialog', { name: 'Lost' })).toBeVisible();
    await waitFor(() => expect(saves()).toEqual([expect.objectContaining({ version: 2 })]));
  });

  it('stays in this browser while it can not be opened', async () => {
    const kept = [
      {
        ...{ id: 'x', me: 'me', version: 2, files: [] },
        writing: {
          ...{ from: SAM.address, to: [KIM], cc: [], bcc: [], subject: 'Lost', html: '<p>Hi</p>' },
          ...{ quote: null, answersId: null, isForward: false },
        },
      },
    ];
    localStorage.setItem('runova-mail-unsaved', JSON.stringify(kept));
    const { mail } = writing({
      'GET /mail/identities': () => new Refusal(503, 'unavailable', 'Not now.'),
    });
    open(mail);
    await waitFor(() => expect(mail.sent('GET /mail/identities')).not.toEqual([]));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(JSON.parse(localStorage.getItem('runova-mail-unsaved') ?? '')).toEqual(kept);
  });

  it('can be small and big', async () => {
    const { mail } = writing();
    const { user, composer } = await compose(mail);
    await user.type(composer.getByLabelText('Text'), 'Words');
    await user.click(composer.getByRole('button', { name: 'Make it small' }));
    expect(composer.getByLabelText('Text')).toHaveValue('<p></p>Words');
    await user.click(composer.getByRole('button', { name: 'Open it again' }));
    await user.click(composer.getByRole('button', { name: 'Make it big' }));
    expect(composer.getByRole('button', { name: 'Usual size' })).toBeVisible();
  });
});

describe('an answer', () => {
  const start = async (button: string, change = {}) => {
    const letter = message(summary('m3'), { html: '<p>Shall we?</p>', ...change });
    const state = writing();
    state.mail.answers['GET /mail/messages/m3'] = letter;
    const shown = open(state.mail, '/mail/inbox/two');
    await shown.user.click(await screen.findByRole('button', { name: button }));
    const composer = within(await screen.findByRole('dialog'));
    return { ...state, ...shown, composer };
  };

  it('carries the letter below it, which can be left out', async () => {
    const { user, composer, saves } = await start('Reply');
    expect(composer.getByText('Kim Moss')).toBeVisible();
    await user.type(composer.getByLabelText('Text'), 'Yes');
    await waitFor(() => expect(saves().at(-1)?.html).toContain('Shall we?'), { timeout: 4_000 });
    expect(saves().at(-1)).toMatchObject({ subject: 'Re: Lunch', answersId: 'm3' });

    await user.click(composer.getByRole('button', { name: 'Show the letter below' }));
    expect(composer.getByTitle('The letter below')).toHaveAttribute(
      'srcdoc',
      expect.stringContaining('Shall we?'),
    );
    await user.click(composer.getByRole('button', { name: 'Leave it out' }));
    await waitFor(() => expect(saves().at(-1)?.html).not.toContain('Shall we?'), {
      timeout: 4_000,
    });
  });

  it('that nobody began to write leaves no draft', async () => {
    const { user, composer, saves } = await start('Reply');
    await user.click(composer.getByRole('button', { name: 'Save and close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(saves()).toHaveLength(0);
  });

  it('takes the files along when it is a forward', async () => {
    const file = { index: 0, fileName: 'plan.pdf', contentType: 'application/pdf', size: 10 };
    const { composer, requests, user } = await start('Forward', {
      attachments: [{ ...file, contentId: null, inline: false }],
    });
    expect(await composer.findByText('plan.pdf')).toBeVisible();
    expect(requests('POST', '/files/copy').map((one) => one.json)).toEqual([
      { messageId: 'm3', picturesOnly: false },
    ]);
    await user.type(composer.getByLabelText('To'), 'lee@example.org{Enter}');
    setPreferences({ undoSeconds: 0 });
    await user.click(composer.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Sent.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });
});

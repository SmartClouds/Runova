import type { ActionRequest, ThreadDto } from '@runova/mail-ui';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FakeMail, Refusal, show } from '../../../../../packages/mail-ui/src/testing/mail';
import { type Act, useAct } from './act';
import { useMailbox, useThread, useThreads } from './data';
import { findPlace } from './places';
import { mailbox, summary, thread } from './testing/samples';

function List({ slug, act }: { slug: string; act: Act }) {
  const box = useMailbox().data;
  return box ? <Loaded slug={slug} act={act} /> : null;
}

function Loaded({ slug, act }: { slug: string; act: Act }) {
  const box = useMailbox().data ?? mailbox();
  const place = findPlace(slug, box);
  const list = useThreads(place?.query ?? {});
  const { run } = useAct();
  const messages = useThread('one').data;
  return (
    <>
      {list.data?.map((one) => (
        <p key={one.id}>
          {one.id} {one.unread ? 'new' : 'seen'} {one.isStarred ? 'starred' : ''}{' '}
          {one.labelIds.join()}
        </p>
      ))}
      <p>{messages?.every((one) => one.isRead) ? 'all read' : 'not all read'}</p>
      <button type="button" onClick={() => run(act)}>
        Go
      </button>
    </>
  );
}

/** Answers with `after` once something was done. */
function start(slug: string, act: Act, given: Record<string, unknown> = {}) {
  let isDone = false;
  let finish = () => undefined as void;
  const waits = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const before: ThreadDto[] = [thread('one', { unread: 1 }), thread('two')];
  const mail = new FakeMail({
    'GET /mail': mailbox(),
    'GET /mail/threads': () => ({ items: isDone ? [thread('two')] : before, next: null }),
    'GET /mail/threads/one': () => [summary('m1', { isRead: isDone })],
    'POST /mail/actions': async () => {
      await waits;
      isDone = true;
      return { changed: 1, messages: [{ id: 'm1', folderId: 'inbox' }] };
    },
    ...given,
  });
  return { mail, finish, ...show(<List slug={slug} act={act} />, mail, { at: '/mail' }) };
}

const go = async (user: { click: (element: Element) => Promise<void> }) => {
  await screen.findByText(/^one/);
  await user.click(screen.getByRole('button', { name: 'Go' }));
};

describe('doing something to mail', () => {
  it('shows at once, and undo puts back exactly what was moved', async () => {
    const act: Act = { action: 'archive', threadIds: ['one'], inFolderId: 'inbox' };
    const { mail, finish, user } = start('inbox', act);
    await go(user);

    // The server has not answered yet.
    await waitFor(() => expect(screen.queryByText(/^one/)).not.toBeInTheDocument());
    expect(screen.queryByText(/archived/i)).not.toBeInTheDocument();
    finish();
    await user.click(await screen.findByRole('button', { name: 'Undo' }));

    await waitFor(() =>
      expect(mail.sent('POST /mail/actions')).toEqual([
        act,
        { action: 'move', folderId: 'inbox', messageIds: ['m1'] },
      ]),
    );
  });

  it('comes back when the server refuses, with its reason', async () => {
    const { user } = start(
      'inbox',
      { action: 'trash', threadIds: ['one'] },
      { 'POST /mail/actions': new Refusal(409, 'conflict', 'Not now.') },
    );
    await go(user);

    expect(await screen.findByText('Not now.')).toBeVisible();
    expect(await screen.findByText(/^one/)).toBeVisible();
  });

  it.each([
    ['trash', 'restore'],
    ['spam', 'notSpam'],
  ] as const)('takes %s back with %s', async (action, back) => {
    const { mail, finish, user } = start('inbox', { action, threadIds: ['one'] });
    finish();
    await go(user);
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect((mail.sent('POST /mail/actions')[1] as ActionRequest).action).toBe(back),
    );
  });

  it('marks, stars and labels in the list and in the open conversation', async () => {
    const { user, finish } = start('inbox', { action: 'read', threadIds: ['one'] });
    expect(await screen.findByText('not all read')).toBeVisible();
    await go(user);
    expect(await screen.findByText(/^one seen/)).toBeVisible();
    expect(screen.getByText('all read')).toBeVisible();
    finish();
  });

  it('stars', async () => {
    const { user } = start('inbox', { action: 'star', threadIds: ['one'] });
    await go(user);
    expect(await screen.findByText(/^one new starred/)).toBeVisible();
  });

  it('labels', async () => {
    const act: Act = { action: 'label', threadIds: ['one'], labelId: 'later' };
    const { user } = start('inbox', act);
    await go(user);
    expect(await screen.findByText(/^one new\s+later/)).toBeVisible();
  });

  it.each([
    // Archived mail is still found by its label, and thrown away mail is not.
    ['l-later', 'archive', true],
    ['l-later', 'trash', false],
    ['all', 'archive', true],
    ['archive', 'archive', true],
    ['trash', 'restore', false],
    ['starred', 'unstar', false],
  ] as const)('in %s after %s a conversation stays: %s', async (slug, action, stays) => {
    const { user } = start(slug, { action, threadIds: ['one'] });
    await go(user);
    if (stays) expect(await screen.findByText(/^one/)).toBeVisible();
    else await waitFor(() => expect(screen.queryByText(/^one/)).not.toBeInTheDocument());
  });
});

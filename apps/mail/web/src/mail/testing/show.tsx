import type { MailRequest } from '@runova/mail-ui';
import { Route, Routes } from 'react-router-dom';
import { FakeMail, show } from '../../../../../../packages/mail-ui/src/testing/mail';
import { SearchBox } from '../SearchBox';
import { Webmail } from '../Webmail';
import { identity, mailbox, message, summary, thread } from './samples';

/** A mail server with two conversations, whose answers a test can change. */
export function server(given: Record<string, unknown> = {}): FakeMail {
  const letters = [
    summary('m1', { isRead: true }),
    summary('m2', { isRead: false, snippet: 'On Friday?' }),
  ];
  return new FakeMail({
    'GET /mail': mailbox(),
    'GET /mail/threads': {
      items: [thread('one', { subject: 'Lunch', unread: 1, count: 2 }), thread('two')],
      next: null,
    },
    'GET /mail/threads/one': letters,
    'GET /mail/threads/two': [summary('m3', { threadId: 'two', subject: 'About two' })],
    'GET /mail/messages/m1': message(letters[0] ?? summary('m1')),
    'GET /mail/messages/m2': message(letters[1] ?? summary('m2')),
    'GET /mail/messages/m3': message(summary('m3')),
    'GET /mail/identities': [identity()],
    'GET /mail/contacts': [],
    'POST /mail/actions': ({ json }: MailRequest) => ({
      changed: 1,
      messages: [{ id: 'm1', folderId: 'inbox', about: json }],
    }),
    ...given,
  });
}

/** The webmail on a fake server, at an address. */
export const open = (mail: FakeMail, at = '/mail/inbox') =>
  show(
    <>
      <SearchBox />
      <Routes>
        <Route path="/mail/:place?/:thread?" element={<Webmail />} />
      </Routes>
    </>,
    mail,
    { at },
  );

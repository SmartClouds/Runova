import type {
  FolderDto,
  IdentityDto,
  MailboxDto,
  MessageDto,
  MessageSummaryDto,
  ThreadDto,
} from '@runova/mail-ui';

/** A small mailbox for the tests, as the server words it. */
export const folder = (kind: string, change: Partial<FolderDto> = {}): FolderDto => ({
  id: kind,
  kind,
  name: kind,
  parentId: null,
  position: 0,
  total: 0,
  unread: 0,
  ...change,
});

export const mailbox = (change: Partial<MailboxDto> = {}): MailboxDto => ({
  revision: 1,
  usedBytes: 2_000_000,
  quotaBytes: 10_000_000,
  folders: [
    folder('inbox', { unread: 1, total: 2 }),
    folder('drafts'),
    folder('sent'),
    folder('archive'),
    folder('spam'),
    folder('trash'),
    folder('custom', { id: 'trips', name: 'Trips' }),
  ],
  labels: [{ id: 'later', name: 'Later', color: 'red' }],
  ...change,
});

export const KIM = { name: 'Kim Moss', address: 'kim@example.org' };
export const SAM = { name: 'Sam', address: 'sam@example.com' };

export const thread = (id: string, change: Partial<ThreadDto> = {}): ThreadDto => ({
  id,
  subject: `About ${id}`,
  snippet: `Words of ${id}`,
  people: [KIM],
  to: [SAM],
  count: 1,
  unread: 0,
  receivedAt: Date.UTC(2026, 11, 1),
  isStarred: false,
  hasAttachments: false,
  sendState: null,
  labelIds: [],
  ...change,
});

export const summary = (
  id: string,
  change: Partial<MessageSummaryDto> = {},
): MessageSummaryDto => ({
  id,
  threadId: 'one',
  folderId: 'inbox',
  from: KIM,
  to: [SAM],
  subject: 'Lunch',
  snippet: 'Shall we have lunch?',
  sentAt: null,
  receivedAt: Date.UTC(2026, 11, 1),
  size: 1_000,
  isRead: true,
  isStarred: false,
  hasAttachments: false,
  spamReasons: [],
  isAnswered: false,
  sendState: null,
  sendAt: null,
  sendProblem: null,
  labelIds: [],
  ...change,
});

export const message = (
  about: MessageSummaryDto,
  change: Partial<MessageDto> = {},
): MessageDto => ({
  summary: about,
  messageId: `${about.id}@example.org`,
  cc: [],
  bcc: [],
  replyTo: [],
  senderCheck: 'pass',
  text: 'Shall we have lunch?',
  html: '<p>Shall we have lunch?</p>',
  hasRemoteImages: false,
  attachments: [],
  deliveries: [],
  ...change,
});

export const identity = (change: Partial<IdentityDto> = {}): IdentityDto => ({
  addressId: 'a1',
  address: SAM.address,
  name: 'Sam',
  signature: '',
  isDefault: true,
  ...change,
});

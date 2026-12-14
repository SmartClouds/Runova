import type { MailRequest, RuleDto } from '@runova/mail-ui';
import { screen, waitFor, within } from '@testing-library/react';
import { Route, Routes, useParams } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Refusal, show } from '../../../../../../packages/mail-ui/src/testing/mail';
import { preferences, setPreferences } from '../preferences';
import { identity, mailbox } from '../testing/samples';
import { server } from '../testing/show';
import { Settings } from './Settings';

beforeAll(() => {
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  document.elementFromPoint = () => null;
});
beforeEach(() => localStorage.clear());

const At = ({ hasMailbox }: { hasMailbox: boolean }) => (
  <Settings tab={useParams().tab ?? ''} hasMailbox={hasMailbox} onChanged={() => undefined} />
);

const open = (tab: string, given: Record<string, unknown> = {}, hasMailbox = true) => {
  const mail = server({ 'GET /me/sessions': [], ...given });
  const shown = show(
    <Routes>
      <Route path="/settings/:tab" element={<At hasMailbox={hasMailbox} />} />
    </Routes>,
    mail,
    { at: `/settings/${tab}` },
  );
  const sent = (method: string, path: string) =>
    mail.requests
      .filter((one) => one.method === method && one.path.endsWith(path))
      .map((one) => one.json);
  return { mail, sent, ...shown };
};

const sure = async (user: ReturnType<typeof open>['user']) =>
  user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));

describe('settings', () => {
  it('go from one part to the next, and have only the account without a mailbox', async () => {
    const { user, unmount } = open('nothing');
    expect(await screen.findByRole('heading', { name: 'General' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Rules' }));
    expect(await screen.findByRole('heading', { name: 'Rules' })).toBeVisible();
    unmount();

    open('general', {}, false);
    expect(await screen.findByText('Where you are signed in')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Rules' })).not.toBeInTheDocument();
  });

  it('keep how the webmail behaves', async () => {
    setPreferences({ imagesFrom: ['kim@example.org'] });
    const { user } = open('general');
    await user.click(await screen.findByRole('button', { name: '30 seconds' }));
    await user.click(screen.getByRole('button', { name: 'Ask again for kim@example.org' }));
    expect(screen.queryByText('kim@example.org')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Always load' }));
    expect(preferences()).toMatchObject({ undoSeconds: 30, images: 'always', imagesFrom: [] });
  });

  it('only turn notifications on when the browser allows them', async () => {
    const requestPermission = vi.fn(async () => 'denied');
    vi.stubGlobal('Notification', { requestPermission });
    const { user } = open('general');
    const button = await screen.findByRole('switch', { name: 'Notifications' });
    await user.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('does not allow it');
    expect(button).not.toBeChecked();
    requestPermission.mockResolvedValue('granted');
    await user.click(button);
    await waitFor(() => expect(button).toBeChecked());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('keep a name and a signature for each address', async () => {
    const { user, sent, mail } = open('addresses', {
      'GET /mail/identities': [
        identity({ addressId: 'a1', name: 'Sam', signature: '<p>Sam</p>' }),
        identity({ addressId: 'a2', address: 'info@example.com', isDefault: false }),
      ],
      'PUT /mail/identities/a1': ({ json }: MailRequest) => json,
      'PUT /mail/identities/a2': ({ json }: MailRequest) => json,
    });
    const first = within(await screen.findByRole('form', { name: 'sam@example.com' }));
    const name = first.getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Sam Reed');
    await first.findByRole('textbox', { name: 'Signature of sam@example.com' });
    expect(first.queryByRole('button', { name: 'Picture' })).not.toBeInTheDocument();
    await user.click(first.getByRole('button', { name: 'Bold' }));
    await user.click(first.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(sent('PUT', '/a1')).toEqual([
        { name: 'Sam Reed', signature: '<p>Sam</p>', isDefault: true },
      ]),
    );
    await user.click(screen.getByRole('button', { name: 'Use for new letters' }));
    await waitFor(() =>
      expect(sent('PUT', '/a2')).toEqual([expect.objectContaining({ isDefault: true })]),
    );

    mail.answers['PUT /mail/identities/a1'] = new Refusal(400, 'validation-failed', 'No.', {
      errors: { name: ['Too long.'] },
    });
    await user.click(first.getByRole('button', { name: 'Save' }));
    expect(await first.findByText('Too long.')).toBeVisible();
  });

  it('say when somebody has no address', async () => {
    open('addresses', { 'GET /mail/identities': [] });
    expect(await screen.findByText('You have no address yet')).toBeVisible();
  });

  it('change and delete folders and labels', async () => {
    const { user, sent } = open('sorting', {
      'DELETE /mail/folders/trips': () => undefined,
      'DELETE /mail/labels/later': () => undefined,
    });
    const folders = within(await screen.findByRole('list', { name: 'Folders' }));
    const [own] = mailbox().folders.filter((one) => one.kind === 'custom');
    await user.click(folders.getByRole('button', { name: `Rename ${own?.name}` }));
    expect(await screen.findByRole('dialog')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(folders.getByRole('button', { name: `Delete ${own?.name}` }));
    expect(await screen.findByText(/goes to the trash/)).toBeVisible();
    await sure(user);
    await waitFor(() => expect(sent('DELETE', `/mail/folders/${own?.id}`)).toHaveLength(1));

    const [label] = mailbox().labels;
    const labels = within(screen.getByRole('list', { name: 'Labels' }));
    await user.click(labels.getByRole('button', { name: `Delete ${label?.name}` }));
    await sure(user);
    await waitFor(() => expect(sent('DELETE', `/mail/labels/${label?.id}`)).toHaveLength(1));
  });

  it('block and trust senders', async () => {
    const { user, sent, mail } = open('senders', {
      'GET /mail/senders': [{ id: 's1', sender: 'bad.example', allow: false }],
      'POST /mail/senders': ({ json }: MailRequest) => ({ id: 's2', ...(json as object) }),
      'DELETE /mail/senders/s1': () => undefined,
    });
    expect(await screen.findByText('Blocked')).toBeVisible();
    await user.type(screen.getByLabelText('Address or domain'), ' kim@example.org ');
    await user.click(screen.getByRole('button', { name: 'Trust' }));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(sent('POST', '/senders')).toEqual([{ sender: 'kim@example.org', allow: true }]),
    );
    await waitFor(() => expect(screen.getByLabelText('Address or domain')).toHaveValue(''));
    mail.answers['GET /mail/senders'] = [];
    await user.click(screen.getByRole('button', { name: 'Remove bad.example' }));
    expect(await screen.findByText('Nobody is on the list')).toBeVisible();

    mail.answers['POST /mail/senders'] = new Refusal(400, 'validation-failed', 'No.', {
      errors: { sender: ['That is no address.'] },
    });
    await user.type(screen.getByLabelText('Address or domain'), 'x{Enter}');
    expect(await screen.findByText('That is no address.')).toBeVisible();
  });

  it('make, change and delete rules', async () => {
    const folder = mailbox().folders.find((one) => one.kind === 'custom');
    const rule: RuleDto = {
      ...{ id: 'r1', name: 'Trips', fromContains: 'kim', toContains: null, subjectContains: null },
      ...{ hasAttachment: true, moveToFolderId: folder?.id ?? '', addLabelId: null },
      ...{ markRead: true, star: false },
    };
    const { user, sent, mail } = open('rules', {
      'GET /mail/rules': [],
      'POST /mail/rules': new Refusal(400, 'validation-failed', 'No.', {
        errors: { moveToFolderId: ['Say what.'] },
      }),
      'PUT /mail/rules/r1': rule,
      'DELETE /mail/rules/r1': () => undefined,
    });
    expect(await screen.findByText('No rules yet')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'New rule' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New rule' }));
    await user.type(dialog.getByLabelText('Name'), 'Trips');
    await user.type(dialog.getByLabelText('From has'), 'kim ');
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByText('Say what.')).toBeVisible();
    mail.answers['POST /mail/rules'] = rule;
    mail.answers['GET /mail/rules'] = [rule];
    await user.selectOptions(dialog.getByLabelText('Files'), 'Has files');
    expect(dialog.queryByRole('option', { name: 'Spam' })).not.toBeInTheDocument();
    await user.selectOptions(dialog.getByLabelText('Move it to'), folder?.name ?? '');
    await user.click(dialog.getByLabelText('Mark it as read'));
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText(
        `If from has "kim" and it has files: move to ${folder?.name}, mark as read.`,
      ),
    ).toBeVisible();
    const { id, ...request } = rule;
    expect(sent('POST', '/rules').at(-1)).toEqual(request);

    await user.click(screen.getByRole('button', { name: 'Change Trips' }));
    const again = within(await screen.findByRole('dialog', { name: 'Change the rule' }));
    await user.click(again.getByLabelText('Star it'));
    await user.click(again.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PUT', `/rules/${id}`)).toEqual([{ ...request, star: true }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Delete Trips' }));
    await sure(user);
    await waitFor(() => expect(sent('DELETE', '/rules/r1')).toHaveLength(1));
  });
});

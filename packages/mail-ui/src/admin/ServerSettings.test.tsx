import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PushStatusDto, UpdateDto } from '../api/types';
import { FakeMail, person, Refusal, show } from '../testing/mail';
import { ServerSettings } from './ServerSettings';

const push = (change: Partial<PushStatusDto> = {}): PushStatusDto => ({
  connected: false,
  serverId: null,
  connectedAt: null,
  sentAt: null,
  phones: 0,
  problem: null,
  keysPage: 'https://runovahq.com/account/mail',
  ...change,
});
const update = (change: Partial<UpdateDto> = {}): UpdateDto => ({
  current: '1.0.0',
  latest: '1.0.0',
  notes: null,
  isNewer: false,
  checkedAt: Date.now(),
  problem: null,
  installedBy: 'script',
  ...change,
});

describe('the server', () => {
  it('turns notifications on with a key, and off after a question', async () => {
    let now = push();
    let refuse = true;
    const mail = new FakeMail({
      'GET /admin/update': update(),
      'GET /admin/push': () => now,
      'PUT /admin/push': () => {
        if (refuse) {
          return new Refusal(400, 'validation-failed', 'No.', {
            errors: { key: ['This key was used already.'] },
          });
        }
        now = push({ connected: true, phones: 2 });
        return now;
      },
      'DELETE /admin/push': () => {
        now = push();
        return now;
      },
    });
    const { user, openExternal } = show(<ServerSettings />, mail);

    await user.click(await screen.findByRole('button', { name: /Open your account/ }));
    expect(openExternal).toHaveBeenCalledWith('https://runovahq.com/account/mail');
    await user.type(screen.getByLabelText('2. Paste it here'), 'rmk_1{Enter}');
    expect(await screen.findByText('This key was used already.')).toBeVisible();
    refuse = false;
    await user.click(screen.getByRole('button', { name: 'Connect' }));

    expect(await screen.findByText(/2 phones listen. No push went out yet/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Turn off' }));
    await user.click(await screen.findByRole('button', { name: 'Turn them off' }));
    expect(await screen.findByText('Notifications are off.')).toBeInTheDocument();
  });

  it.each([
    ['script', 'sudo runova-mail update'],
    ['runova', /Update it in the Runova app/],
  ])('says how to update a server that %s put there', async (installedBy, words) => {
    let now = update({ installedBy });
    const mail = new FakeMail({
      'GET /admin/push': push(),
      'GET /admin/update': () => now,
      'POST /admin/update/check': () => {
        now = update({ installedBy, latest: '1.1.0', isNewer: true, notes: 'Faster.\nSafer.' });
        return now;
      },
    });
    const { user } = show(<ServerSettings />, mail);

    expect(await screen.findByText('Newest')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Look now' }));

    expect(await screen.findByText(words)).toBeVisible();
    expect(screen.getByText('1.1.0 is there')).toBeVisible();
    expect(screen.getByText(/Faster/)).toBeInTheDocument();
  });

  it('updates by itself where the host can, and says what it is doing', async () => {
    const answers = {
      'GET /admin/push': push(),
      'GET /admin/update': update({ installedBy: 'runova', latest: '1.1.0', isNewer: true }),
    };
    const start = vi.fn();
    const first = show(<ServerSettings />, new FakeMail(answers), {
      update: { step: null, start },
    });
    await first.user.click(await screen.findByRole('button', { name: 'Update to 1.1.0' }));
    expect(start).toHaveBeenCalledOnce();
    first.unmount();

    show(<ServerSettings />, new FakeMail(answers), { update: { step: 'backup', start } });
    expect(await screen.findByText(/Making a backup/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Updating' })).toBeDisabled();
  });

  it('lets an admin only look', async () => {
    show(
      <ServerSettings />,
      new FakeMail({ 'GET /admin/push': push(), 'GET /admin/update': update() }),
      { me: person({ role: 'admin' }) },
    );
    expect(await screen.findByText('An owner can turn them on.')).toBeVisible();
    expect(screen.queryByLabelText('2. Paste it here')).not.toBeInTheDocument();
  });
});

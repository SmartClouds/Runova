import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { MailRequest } from '../api/client';
import type { BackupsDto } from '../api/types';
import { FakeMail, Refusal, show } from '../testing/mail';
import { Backups } from './Backups';

const PLACE = {
  endpoint: 'https://s3.example.net/',
  region: 'auto',
  bucket: 'mail',
  folder: '',
  accessKey: 'AK',
};
const backups = (change: Partial<BackupsDto> = {}): BackupsDto => ({
  place: null,
  placeProblem: null,
  running: null,
  keyShownAt: null,
  lastRunAt: null,
  lastCompleteAt: null,
  lastProblem: null,
  items: [],
  ...change,
});
const one = { name: 'mail-20261214.rmb', at: 0, size: 5000, here: true, there: false };

describe('the backups', () => {
  it('makes one, and shows how far it is until it is done', async () => {
    let now = backups();
    let looks = 0;
    const mail = new FakeMail({
      'GET /admin/backups': () => {
        if (now.running && ++looks > 1) now = backups({ items: [one] });
        return now;
      },
      'POST /admin/backups': () => {
        now = backups({ running: { step: 'files', done: 1, total: 4 } });
      },
    });
    const { user } = show(<Backups />, mail);

    expect(await screen.findByText('No backup yet')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Back up now' }));
    expect(await screen.findByText('Copying mail files: 1 of 4')).toBeVisible();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
    expect(screen.getByRole('button', { name: 'A backup is running' })).toBeDisabled();

    expect(await screen.findByText('On this server', {}, { timeout: 4000 })).toBeVisible();
  });

  it('shows the recovery key once', async () => {
    const mail = new FakeMail({
      'GET /admin/backups': backups(),
      'POST /admin/backups/key': { key: 'ABCD-EFGH' },
    });
    const { user } = show(<Backups />, mail);

    await user.click(await screen.findByRole('button', { name: 'Show the key' }));
    expect(await screen.findByText('ABCD-EFGH')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'I saved it' }));
    expect(screen.queryByText('ABCD-EFGH')).not.toBeInTheDocument();
  });

  it('tries a place before it is used, and forgets the typed key', async () => {
    let now = backups();
    const mail = new FakeMail({
      'GET /admin/backups': () => now,
      'PUT /admin/backups/place': ({ json }: MailRequest) => {
        if ((json as { secretKey: string }).secretKey === 'wrong') {
          return new Refusal(400, 'validation-failed', 'No.', {
            errors: { secretKey: ['The secret key does not belong to this access key.'] },
          });
        }
        now = backups({ place: PLACE });
        return PLACE;
      },
    });
    const { user } = show(<Backups />, mail);

    await user.click(await screen.findByRole('button', { name: 'Choose a place' }));
    await user.type(screen.getByLabelText('Address of the store'), 'https://s3.example.net');
    await user.type(screen.getByLabelText('Bucket'), 'mail');
    await user.type(screen.getByLabelText('Access key'), 'AK');
    await user.type(screen.getByLabelText('Secret key'), 'wrong{Enter}');
    expect(await screen.findByText(/does not belong to this access key/)).toBeVisible();
    await user.clear(screen.getByLabelText('Secret key'));
    await user.type(screen.getByLabelText('Secret key'), 'right{Enter}');

    expect(await screen.findByText(/Everything also goes to mail at s3.example.net/)).toBeVisible();
    expect(mail.sent('PUT /admin/backups/place').at(-1)).toEqual({
      endpoint: 'https://s3.example.net',
      region: '',
      bucket: 'mail',
      folder: '',
      accessKey: 'AK',
      secretKey: 'right',
    });
    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByLabelText('Secret key')).toHaveValue('');
    expect(screen.getByLabelText('Bucket')).toHaveValue('mail');
  });

  it('says what went wrong, and stops after a question', async () => {
    const mail = new FakeMail({
      'GET /admin/backups': backups({
        place: PLACE,
        placeProblem: 'The store does not answer.',
        lastProblem: 'The disk is full.',
        items: [one],
      }),
      'DELETE /admin/backups/place': undefined,
      [`GET /admin/backups/${one.name}`]: undefined,
    });
    const { user } = show(<Backups />, mail);

    expect(await screen.findByText('The store does not answer.')).toBeVisible();
    expect(screen.getByText(/The disk is full/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: /Download the backup/ }));
    await waitFor(() => expect(mail.requests.at(-1)).toMatchObject({ saveAs: one.name }));
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await user.click(await screen.findByRole('button', { name: 'Stop them' }));
    expect(await screen.findByText('Backups stay on this server now.')).toBeInTheDocument();
  });
});

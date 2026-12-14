import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AuditEventDto, MailLogDto } from '../api/types';
import { FakeMail, show } from '../testing/mail';
import { aDomain } from '../testing/samples';
import { Activity } from './Activity';
import { Log } from './Log';

const line = (change: Partial<MailLogDto> = {}): MailLogDto => ({
  id: 1,
  at: 0,
  direction: 'in',
  from: 'shop@store.example',
  to: 'kim@example.com',
  size: 2048,
  result: 'delivered',
  detail: null,
  ...change,
});

describe('the log', () => {
  it('says what became of a message, and why', async () => {
    show(
      <Log />,
      new FakeMail({
        'GET /admin/domains': { domains: [aDomain()], available: [], problem: null },
        'GET /admin/log': {
          items: [
            line(),
            line({ id: 2, from: '' }),
            line({
              id: 3,
              direction: 'out',
              from: 'kim@example.com',
              to: 'x@else.example',
              result: 'bounced',
              detail: '550 No such user',
            }),
          ],
          next: null,
        },
      }),
    );

    expect(await screen.findByText('From shop@store.example')).toBeVisible();
    expect(screen.getByText('From nobody, a notice')).toBeVisible();
    expect(screen.getByText('To x@else.example')).toBeVisible();
    expect(screen.getByText('Came back')).toBeVisible();
    expect(screen.getByText('550 No such user')).toBeVisible();
  });

  it('filters on the server and reads on where it stopped', async () => {
    const mail = new FakeMail({
      'GET /admin/domains': { domains: [], available: [], problem: null },
      'GET /admin/log': ({ path }: { path: string }) =>
        path.includes('before=7')
          ? { items: [line({ id: 6, to: 'old@example.com' })], next: null }
          : { items: [line({ id: 7 })], next: 7 },
    });
    const { user, place } = show(<Log />, mail, { at: '/admin/log' });

    await user.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('old@example.com')).toBeVisible();
    await user.click(screen.getByLabelText('Result'));
    await user.click(await screen.findByRole('option', { name: 'Spam' }));

    expect(place.current).toBe('/admin/log?result=spam');
    await waitFor(() =>
      expect(mail.requests.at(-1)?.path).toBe('/api/v1/admin/log?result=spam&limit=100'),
    );
  });
});

const event = (change: Partial<AuditEventDto> = {}): AuditEventDto => ({
  id: 1,
  at: 0,
  actor: 'sam@example.com',
  action: 'domain.add',
  target: 'new.org',
  parameters: null,
  result: 'success',
  ...change,
});

describe('the activity', () => {
  it('is told in words', async () => {
    show(
      <Activity />,
      new FakeMail({
        'GET /audit': {
          items: [
            event(),
            event({ id: 2, actor: null, action: 'auth.signIn', target: null, result: 'denied' }),
            event({
              id: 3,
              action: 'person.change',
              target: 'Kim',
              parameters: '{"role":"admin","old":null}',
            }),
          ],
          next: null,
        },
      }),
    );

    expect(await screen.findByText('sam@example.com added a domain')).toBeVisible();
    expect(screen.getByText('Somebody signed in')).toBeVisible();
    expect(screen.getByText('Refused')).toBeVisible();
    expect(screen.getByText('Kim, role: admin')).toBeVisible();
  });

  it('has words for everything the server writes down', () => {
    const server = join(import.meta.dirname, '../../../../apps/mail/server/src');
    const words = readFileSync(join(import.meta.dirname, 'Activity.tsx'), 'utf8');
    const actions = readdirSync(server, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.cs') && !/[\\/](obj|bin)[\\/]/.test(file))
      .flatMap((file) => [
        ...readFileSync(join(server, file), 'utf8').matchAll(/AuditEntry\(\s*"([a-zA-Z.]+)"/g),
      ])
      .map(([, action]) => action!);

    expect(actions.length).toBeGreaterThan(20);
    expect([...new Set(actions)].filter((action) => !words.includes(`'${action}'`))).toEqual([]);
  });
});

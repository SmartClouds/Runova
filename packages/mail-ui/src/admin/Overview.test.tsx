import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CheckDto, DayDto, StatusDto } from '../api/types';
import { FakeMail, person, show } from '../testing/mail';
import { aDomain, someProviders } from '../testing/samples';
import { Overview } from './Overview';

const days: DayDto[] = [
  { day: '2026-12-13', received: 4, spam: 1, refused: 0, sent: 2, bounced: 0 },
  { day: '2026-12-14', received: 8, spam: 0, refused: 2, sent: 0, bounced: 0 },
];
const status = (change: Partial<StatusDto> = {}): StatusDto => ({
  version: '1.0.0',
  startedAt: 0,
  people: 12,
  domains: 1,
  addresses: 30,
  databaseBytes: 1024 ** 2,
  mailBytes: 5 * 1024 ** 3,
  freeBytes: 40 * 1024 ** 3,
  waiting: 0,
  days,
  ...change,
});
const check = (change: Partial<CheckDto> = {}): CheckDto => ({
  id: 'files',
  domain: null,
  state: 'ok',
  detail: 'Mail files can be stored and read.',
  canRepair: false,
  ...change,
});

const ready = {
  'GET /admin/status': status(),
  'GET /admin/doctor': { checks: [check()] },
  'GET /admin/warnings': [],
  'GET /admin/cloudflare': {
    connected: true,
    tokenPage: '',
    rights: [],
    address: { hostname: 'm.example.com', url: '', state: 'connected', problem: null },
  },
  'GET /admin/domains': { domains: [aDomain()], available: [], problem: null },
  'GET /admin/providers': someProviders(),
  'GET /admin/push': { connected: true, phones: 0, keysPage: '' },
  'GET /admin/backups': { place: {}, keyShownAt: 1, items: [] },
};

describe('the overview', () => {
  it('is quiet when all is well', async () => {
    const mail = new FakeMail(ready);
    show(<Overview />, mail);

    expect(await screen.findByText('All good')).toBeVisible();
    expect(await screen.findByText('5.0 GB')).toBeVisible();
    await waitFor(() => expect(mail.requests.length).toBe(8));
    expect(screen.queryByText('What is left to set up')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Repair' })).not.toBeInTheDocument();
    expect(screen.queryByText("From the server's log")).not.toBeInTheDocument();
  });

  it('lists what a new server still needs', async () => {
    show(
      <Overview />,
      new FakeMail({
        ...ready,
        'GET /admin/providers': someProviders({ providers: [] }),
        'GET /admin/backups': { place: null, keyShownAt: null, items: [] },
      }),
    );

    expect(await screen.findByText('4 of 7 done')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Connect a sending service' })).toHaveAttribute(
      'href',
      '/admin/sending',
    );
    expect(screen.queryByText('Add a domain')).not.toBeInTheDocument();
  });

  it('reads the days out, with the mouse and with the keys', async () => {
    const { container } = show(<Overview />, new FakeMail(ready));

    expect(await screen.findByText('12 in 2 days, 1 spam, 2 refused')).toBeVisible();
    const bars = screen.getByRole('slider', { name: 'Mail that came, a day at a time' });
    fireEvent.mouseEnter(bars.children[0]!);
    expect(screen.getByText('Dec 13: 4 received, 1 spam')).toBeVisible();
    fireEvent.mouseLeave(bars);
    fireEvent.keyDown(bars, { key: 'ArrowLeft' });
    expect(bars).toHaveAttribute('aria-valuetext', 'Dec 14, 8 received');
    fireEvent.keyDown(bars, { key: 'ArrowLeft' });
    fireEvent.keyDown(bars, { key: 'ArrowLeft' });
    expect(bars).toHaveAttribute('aria-valuetext', 'Dec 13, 4 received');
    expect(container.querySelectorAll('table')).toHaveLength(2);
  });

  it('shows what is broken first, and repairs it', async () => {
    let checks = [
      check(),
      check({ id: 'sending', domain: 'a.com', state: 'warning', detail: 'It cannot send.' }),
      check({ id: 'record', state: 'failed', detail: 'There is no record.', canRepair: true }),
    ];
    const mail = new FakeMail({
      ...ready,
      'GET /admin/doctor': () => ({ checks }),
      'POST /admin/doctor/repair': () => {
        checks = [check()];
        return { checks };
      },
    });
    const { user } = show(<Overview />, mail);

    expect(await screen.findByText('1 broken')).toBeVisible();
    const lines = screen.getAllByText(/There is no record|It cannot send/);
    expect(lines.map((line) => line.textContent)).toEqual([
      'There is no record.',
      'a.com: It cannot send.',
    ]);
    await user.click(screen.getByRole('button', { name: 'Repair' }));

    expect(await screen.findByText('All good')).toBeVisible();
    expect(await screen.findByText('It is repaired.')).toBeInTheDocument();
  });

  it('warns about a disk that is nearly full, waiting mail, and faults', async () => {
    show(
      <Overview />,
      new FakeMail({
        ...ready,
        'GET /admin/status': status({ freeBytes: 1024 ** 3, waiting: 1 }),
        'GET /admin/warnings': [
          {
            at: 0,
            level: 'error',
            source: 'Runova.Mail.Push.PushRunner',
            message: 'Oh no.',
            error: 'Stack',
          },
        ],
      }),
    );

    expect(await screen.findByText(/Only 1.0 GB are free/)).toBeVisible();
    expect(screen.getByText(/1 message waits to go out/)).toBeVisible();
    expect(await screen.findByText('Oh no.')).toBeVisible();
    expect(screen.getByText(/in PushRunner/)).toBeVisible();
  });

  it('asks an admin nothing that only an owner reads', async () => {
    const { 'GET /admin/warnings': _, 'GET /admin/backups': __, ...open } = ready;
    const mail = new FakeMail({
      ...open,
      'GET /admin/doctor': { checks: [check({ state: 'failed', canRepair: true })] },
    });
    show(<Overview />, mail, { me: person({ role: 'admin' }) });

    expect(await screen.findByText('1 broken')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Repair' })).not.toBeInTheDocument();
    expect(mail.requests.map(({ path }) => path)).not.toContain('/api/v1/admin/backups');
  });
});

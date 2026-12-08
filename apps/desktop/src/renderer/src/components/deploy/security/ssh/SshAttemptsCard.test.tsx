import { encodeCoreError } from '@shared/coreErrors';
import { FakeSshGuard } from '@shared/deploy/testing/fakeSshGuard';
import type { DeploySshBlockInput, DeploySshUnblockInput } from '@shared/deploySshGuardTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { trafficFake } from '../../traffic/testing/fixtures';
import { SERVER, signedIn } from '../testing/fixtures';

/**
 * The SSH sign-ins card (T031): the counts, the addresses and user names behind the wrong
 * passwords, the blocked list, the password banner only while sshd accepts passwords, and Block
 * and Unblock for Admins, with loading, empty and error states.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const confirm = vi.hoisted(() => vi.fn(async (_options: Record<string, unknown>) => true));
vi.mock('@/stores/confirmStore', () => ({ confirmDialog: confirm }));

const { SshAttemptsCard } = await import('./SshAttemptsCard');

function Address(): React.JSX.Element {
  const location = useLocation();
  return <span data-testid="address">{location.search}</span>;
}

function guardFake(): FakeSshGuard {
  const fake = new FakeSshGuard({ now: () => Date.now(), userName: () => 'maria' });
  fake.guess('198.51.100.24', 'root', 12, 'NL');
  fake.guess('198.51.100.25', 'admin', 3);
  fake.guess('2001:db8:1:2::99', 'oracle', 2, 'DE');
  return fake;
}

function guardBridge(fake: FakeSshGuard, roles = ['owner']) {
  return {
    'deploy.access': async () => signedIn(roles),
    'deploySshGuard.attempts': vi.fn(async () => fake.attempts()),
    'deploySshGuard.blocks': vi.fn(async () => fake.blocks()),
    'deploySshGuard.block': vi.fn(async ({ serverId: _, ...request }: DeploySshBlockInput) =>
      fake.block(request),
    ),
    'deploySshGuard.unblock': vi.fn(async ({ blockId }: DeploySshUnblockInput) =>
      fake.unblock(blockId),
    ),
    'deploySshGuard.forgive': vi.fn(async ({ blockId }: DeploySshUnblockInput) =>
      fake.unblock(blockId, true),
    ),
  };
}

function renderCard(
  options: { admin?: boolean; fake?: FakeSshGuard; bridge?: Record<string, unknown> } = {},
) {
  const fake = options.fake ?? guardFake();
  const admin = options.admin ?? true;
  const view = renderWithProviders(
    <>
      <SshAttemptsCard server={SERVER} admin={admin} owner={admin} />
      <Address />
    </>,
    {
      route: '/deploy?server=srv-1&view=security&tab=ssh',
      bridge: { ...guardBridge(fake, admin ? ['owner'] : ['viewer']), ...options.bridge },
    },
  );
  return { ...view, fake };
}

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
  confirm.mockClear();
  confirm.mockImplementation(async () => true);
});

describe('SshAttemptsCard', () => {
  it('shows the counts, the addresses with their country, the user names and an empty blocked list', async () => {
    renderCard();

    const table = await screen.findByRole('table', { name: 'Addresses that guessed' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^198\.51\.100\.24Netherlands12/),
      expect.stringMatching(/^198\.51\.100\.253/),
      expect.stringMatching(/^2001:db8:1:2::99Germany2/),
    ]);
    expect(screen.getAllByText('17')).toHaveLength(2);
    expect(screen.getByText('10 in 10 minutes')).toBeInTheDocument();
    expect(screen.getByText('Auto-block is off')).toBeInTheDocument();
    const users = screen.getByRole('list', { name: 'User names tried' });
    expect(
      within(users)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['root12', 'admin3', 'oracle2']);
    expect(await screen.findByText('No address is blocked from SSH.')).toBeInTheDocument();
  });

  it('shows rows that shimmer while it loads', () => {
    renderCard({ bridge: { 'deploySshGuard.attempts': () => new Promise(() => undefined) } });

    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('says when nobody guessed', async () => {
    renderCard({ fake: new FakeSshGuard({ now: () => Date.now(), userName: () => 'maria' }) });

    expect(
      await screen.findByText('No wrong SSH passwords in the last 7 days.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'User names tried' })).toBeNull();
  });

  it('says what went wrong reading the attempts, and asks again', async () => {
    let calls = 0;
    const fake = guardFake();
    const { user } = renderCard({
      fake,
      bridge: {
        'deploySshGuard.attempts': vi.fn(async () => {
          calls += 1;
          if (calls === 1) throw new Error(encodeCoreError('forbidden', 'The core is busy.'));
          return fake.attempts();
        }),
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(
      await screen.findByRole('table', { name: 'Addresses that guessed' }),
    ).toBeInTheDocument();
  });

  it('shows the password banner while sshd accepts passwords, and sends an Admin to the checklist', async () => {
    const { user } = renderCard();

    await user.click(await screen.findByRole('button', { name: 'Turn off password sign-in' }));

    expect(screen.getByText(/still accepts passwords/)).toBeInTheDocument();
    expect(screen.getByTestId('address').textContent).toContain('tab=checklist');
  });

  it('shows no banner once passwords are off, and no button to someone who is not an Admin', async () => {
    const off = guardFake();
    off.passwordsAccepted = false;
    const { unmount } = renderCard({ fake: off });
    await screen.findByRole('table', { name: 'Addresses that guessed' });
    expect(screen.queryByText(/still accepts passwords/)).toBeNull();
    unmount();

    renderCard({ admin: false });
    expect(await screen.findByText(/An Admin can turn password sign-in off/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn off password sign-in' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Block / })).toBeNull();
  });

  it('blocks an address after saying what that does, then lets it back in', async () => {
    const { user, bridge, fake } = renderCard();

    await user.click(await screen.findByRole('button', { name: 'Block 198.51.100.24' }));
    expect(confirm.mock.calls[0]?.[0]).toMatchObject({
      title: 'Block 198.51.100.24 from SSH?',
      description: expect.stringContaining('for 1 hour'),
    });
    await waitFor(() =>
      expect(bridge.$fn('deploySshGuard.block')).toHaveBeenCalledWith({
        serverId: SERVER.id,
        address: '198.51.100.24',
        reason: 'Guessed 12 SSH passwords',
      }),
    );
    expect(toast.success).toHaveBeenCalledWith('198.51.100.24 is blocked from SSH.');
    const blocked = await screen.findByRole('table', { name: 'Blocked from SSH' });
    expect(within(blocked).getByText('Guessed 12 SSH passwords')).toBeInTheDocument();
    expect(within(blocked).getByText(/by maria, port 22/)).toBeInTheDocument();
    expect(await screen.findByText(/Blocked, ends in/)).toBeInTheDocument();

    await user.click(within(blocked).getByRole('button', { name: 'Unblock 198.51.100.24' }));

    await waitFor(() => expect(fake.blocked).toEqual([]));
    expect(toast.success).toHaveBeenLastCalledWith('198.51.100.24 can reach SSH again.');
    expect(await screen.findByText('No address is blocked from SSH.')).toBeInTheDocument();
  });

  it('marks a repeat guesser, and lets it in keeping or forgiving its count (T034)', async () => {
    const fake = guardFake();
    const now = Date.now();
    for (const [id, address] of [
      [41, '198.51.100.24'],
      [42, '198.51.100.25'],
    ] as const) {
      fake.blocked.push({
        id,
        address,
        ports: [22],
        reason: 'Guessed 12 SSH passwords',
        automatic: true,
        createdAtUnixMs: now - 60_000,
        expiresAtUnixMs: now + 1440 * 60_000,
        offence: 2,
        earlier: [
          {
            offence: 1,
            reason: 'Guessed 10 SSH passwords',
            startedAtUnixMs: now - 2 * 86_400_000,
            endedAtUnixMs: now - 2 * 86_400_000 + 3_600_000,
          },
        ],
      });
    }
    const traffic = trafficFake();
    traffic.autoBlock = { ...traffic.autoBlock, steps: [60, 1440, 0] };
    const { user, bridge } = renderCard({
      fake,
      bridge: { 'deployTraffic.status': async () => traffic.status() },
    });
    const list = await screen.findByRole('table', { name: 'Blocked from SSH' });

    const row = within(list).getByText('198.51.100.24').closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: '2nd time' }));
    expect(
      await screen.findByRole('dialog', { name: 'Earlier blocks that count' }),
    ).toHaveTextContent('Guessed 10 SSH passwords');
    await user.keyboard('{Escape}');

    await user.click(within(list).getByRole('button', { name: 'Unblock 198.51.100.24' }));
    const ask = await screen.findByRole('dialog', { name: 'Let 198.51.100.24 back in?' });
    // The ladder's for good step blocks SSH for 30 days.
    expect(ask).toHaveTextContent('that is its 3rd time and it is blocked for 30 days.');
    await user.click(within(ask).getByRole('button', { name: 'Unblock' }));
    await waitFor(() =>
      expect(bridge.$fn('deploySshGuard.unblock')).toHaveBeenCalledWith({
        serverId: SERVER.id,
        blockId: 41,
      }),
    );

    await user.click(within(list).getByRole('button', { name: 'Unblock 198.51.100.25' }));
    await user.click(await screen.findByRole('radio', { name: /Forgive/ }));
    await user.click(screen.getByRole('button', { name: 'Unblock' }));
    await waitFor(() => expect(fake.forgiven).toEqual(['198.51.100.25']));
    expect(toast.success).toHaveBeenCalledWith(
      '198.51.100.25 can reach SSH again, and its count starts over.',
    );
    expect(confirm).not.toHaveBeenCalled();
  });

  it('says why the core refused a block', async () => {
    const fake = guardFake();
    fake.appAddress = '198.51.100.24';
    const { user } = renderCard({ fake });

    await user.click(await screen.findByRole('button', { name: 'Block 198.51.100.24' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Runova is connected from that address right now, so it is never blocked.',
      ),
    );
  });

  it('offers no Block while the firewall is off, and says so', async () => {
    const fake = guardFake();
    fake.firewallActive = false;
    renderCard({ fake });

    expect(await screen.findByText(/The firewall is off/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Block / })).toBeNull();
  });

  it('shows why the core cannot read sshd’s log', async () => {
    const fake = guardFake();
    fake.readProblem = 'The core cannot read sshd’s log.';
    renderCard({ fake });

    expect(await screen.findByRole('alert')).toHaveTextContent('The core cannot read sshd’s log.');
  });
});

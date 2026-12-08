import { FakeSshGuard } from '@shared/deploy/testing/fakeSshGuard';
import type { DeploySshBlockInput, DeploySshSignInsInput } from '@shared/deploySshGuardTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { SERVER, signedIn } from '../testing/fixtures';

/**
 * The sign-ins card (T033): every sign-in sshd accepted with its user, method, address and
 * country, a New place mark, the app's own and trusted sign-ins marked as such, loading, empty and
 * error states; and the details of one address with its other sign-ins, the key, and T031's Block.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const confirm = vi.hoisted(() => vi.fn(async (_options: Record<string, unknown>) => true));
vi.mock('@/stores/confirmStore', () => ({ confirmDialog: confirm }));

const { SshSignInsCard } = await import('./SshSignInsCard');

const MINUTE = 60_000;
const KEY = 'ED25519 SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU';

function signInFake(): FakeSshGuard {
  const now = Date.now();
  const fake = new FakeSshGuard({ now: () => now, userName: () => 'maria' });
  fake.signIn('198.51.100.24', 'deploy', { country: 'NL', key: KEY, atUnixMs: now - 50 * MINUTE });
  fake.signIn('203.0.113.50', 'deploy', { fromApp: true, atUnixMs: now - 40 * MINUTE });
  fake.signIn('10.1.2.3', 'backup', {
    trusted: true,
    method: 'password',
    atUnixMs: now - 30 * MINUTE,
  });
  fake.signIn('192.0.2.77', 'deploy', {
    country: 'BR',
    place: 'newCountry',
    notified: true,
    atUnixMs: now - 20 * MINUTE,
  });
  fake.signIn('192.0.2.77', 'root', {
    country: 'BR',
    method: 'password',
    atUnixMs: now - 10 * MINUTE,
  });
  return fake;
}

function renderCard(
  options: { roles?: string[]; fake?: FakeSshGuard; bridge?: Record<string, unknown> } = {},
) {
  const fake = options.fake ?? signInFake();
  const roles = options.roles ?? ['owner'];
  const admin = roles.includes('owner') || roles.includes('admin');
  const view = renderWithProviders(
    <SshSignInsCard server={SERVER} admin={admin} owner={roles.includes('owner')} />,
    {
      route: '/deploy?server=srv-1&view=security&tab=ssh',
      bridge: {
        'deploy.access': async () => signedIn(roles),
        'deploySshGuard.signIns': vi.fn(async ({ serverId: _, ...query }: DeploySshSignInsInput) =>
          fake.listSignIns(query),
        ),
        'deploySshGuard.attempts': vi.fn(async () => fake.attempts()),
        'deploySshGuard.blocks': vi.fn(async () => fake.blocks()),
        'deploySshGuard.block': vi.fn(async ({ serverId: _, ...request }: DeploySshBlockInput) =>
          fake.block(request),
        ),
        ...options.bridge,
      },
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

describe('SshSignInsCard', () => {
  it('lists the sign-ins newest first with user, method, address, country and their marks', async () => {
    renderCard();

    const table = await screen.findByRole('table', { name: 'SSH sign-ins' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('cell')[0]?.textContent)).toEqual([
      'root',
      'deploy',
      'backup',
      'deploy',
      'deploy',
    ]);
    expect(within(rows[0]!).getByText('Password')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Brazil')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('New place')).toBeInTheDocument();
    expect(within(rows[0]!).queryByText('New place')).toBeNull();
    expect(within(rows[2]!).getByText('Trusted')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('This app')).toBeInTheDocument();
    expect(within(rows[4]!).getByText('Key')).toBeInTheDocument();
    expect(within(rows[4]!).getByText('Netherlands')).toBeInTheDocument();
    expect(screen.getByText('Tells you about sign-ins from new places.')).toBeInTheDocument();
  });

  it('says when there are no sign-ins yet', async () => {
    renderCard({ fake: new FakeSshGuard({ now: () => Date.now(), userName: () => 'maria' }) });

    expect(await screen.findByText(/No SSH sign-ins yet/)).toBeInTheDocument();
  });

  it('says what went wrong, and reads again on Try again', async () => {
    const signIns = vi.fn(async () => {
      throw new Error('This server runs an older core that does not record SSH sign-ins.');
    });
    const { user } = renderCard({ bridge: { 'deploySshGuard.signIns': signIns } });

    expect(await screen.findByText(/does not record SSH sign-ins/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(signIns).toHaveBeenCalledTimes(2));
  });

  it("opens an address with its other sign-ins and the key, and blocks it with T031's block", async () => {
    const { user, bridge, fake } = renderCard();
    await screen.findByRole('table', { name: 'SSH sign-ins' });

    await user.click(screen.getAllByRole('button', { name: 'Details for 192.0.2.77' })[1]!);

    const dialog = await screen.findByRole('dialog', { name: '192.0.2.77' });
    expect(
      within(dialog).getByText(/never signed in from this country before/),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Not you\?/)).toBeInTheDocument();
    expect(within(dialog).getByText('sshd did not log which key was used.')).toBeInTheDocument();
    const others = await within(dialog).findByRole('table', { name: 'Sign-ins from this address' });
    expect(within(others).getAllByRole('row')).toHaveLength(3);
    expect(bridge.$fn('deploySshGuard.signIns')).toHaveBeenCalledWith({
      serverId: SERVER.id,
      address: '192.0.2.77',
      limit: 50,
    });

    await user.click(within(dialog).getByRole('button', { name: 'Block 192.0.2.77' }));

    await waitFor(() =>
      expect(bridge.$fn('deploySshGuard.block')).toHaveBeenCalledWith({
        serverId: SERVER.id,
        address: '192.0.2.77',
        reason: 'Signed in over SSH as deploy',
      }),
    );
    expect(confirm.mock.calls[0]?.[0]).toMatchObject({ title: 'Block 192.0.2.77 from SSH?' });
    expect(fake.blocked.map((entry) => entry.address)).toEqual(['192.0.2.77']);
    expect(await within(dialog).findByText(/Blocked from SSH, ends/)).toBeInTheDocument();
  });

  it('shows the key a sign-in used', async () => {
    const { user } = renderCard();
    await screen.findByRole('table', { name: 'SSH sign-ins' });

    await user.click(screen.getByRole('button', { name: 'Details for 198.51.100.24' }));

    const dialog = await screen.findByRole('dialog', { name: '198.51.100.24' });
    expect(within(dialog).getByText(KEY)).toBeInTheDocument();
  });

  it('lets a Viewer read an address but not block it', async () => {
    const { user } = renderCard({ roles: ['viewer'] });
    await screen.findByRole('table', { name: 'SSH sign-ins' });

    await user.click(screen.getAllByRole('button', { name: 'Details for 192.0.2.77' })[0]!);

    const dialog = await screen.findByRole('dialog', { name: '192.0.2.77' });
    await within(dialog).findByRole('table', { name: 'Sign-ins from this address' });
    expect(within(dialog).queryByRole('button', { name: /^Block/ })).toBeNull();
  });
});

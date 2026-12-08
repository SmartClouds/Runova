import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../test/renderer/renderWithProviders';
import { SERVER, trafficBridge, trafficFake } from './testing/fixtures';

/**
 * The Security card (E110 T7): attacks over the week by kind, the addresses behind them with what
 * they tried, blocking one after reading what that does, the blocked list with Unblock, and what a
 * Viewer may not do.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const confirm = vi.hoisted(() => vi.fn(async (_options: Record<string, unknown>) => true));
vi.mock('@/stores/confirmStore', () => ({ confirmDialog: confirm }));

const { SecurityCard } = await import('./SecurityCard');

const SITES = new Map([
  ['blog', 'blog.example.com'],
  ['shop', 'shop.example.com'],
]);

function renderCard(
  options: {
    admin?: boolean;
    siteId?: string | null;
    detectionOn?: boolean;
    bridge?: Record<string, unknown>;
    onOpenSettings?: () => void;
    openKind?: 'shell' | 'trap';
    prepare?: (fake: ReturnType<typeof trafficFake>) => void;
  } = {},
) {
  const fake = trafficFake();
  options.prepare?.(fake);
  const view = renderWithProviders(
    <SecurityCard
      serverId={SERVER.id}
      siteId={options.siteId ?? null}
      admin={options.admin ?? true}
      detectionOn={options.detectionOn ?? true}
      timeZone="UTC"
      siteNames={SITES}
      {...(options.onOpenSettings ? { onOpenSettings: options.onOpenSettings } : {})}
      {...(options.openKind ? { openKind: options.openKind } : {})}
    />,
    { bridge: { ...trafficBridge(fake), ...options.bridge } },
  );
  return { ...view, fake };
}

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
  confirm.mockClear();
  confirm.mockImplementation(async () => true);
});

describe('SecurityCard', () => {
  it('charts the week by kind and lists who attacked, where and what they tried', async () => {
    renderCard();

    expect(
      await screen.findByRole('img', { name: /Attacks over the last 7 days/ }),
    ).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Recent attacks' });
    const scan = within(table).getByText('198.51.100.23').closest('tr') as HTMLElement;
    expect(within(scan).getByText('Scans')).toBeInTheDocument();
    expect(within(scan).getByText('on blog.example.com')).toBeInTheDocument();
    expect(within(scan).getByText('Netherlands')).toBeInTheDocument();
    expect(within(scan).getByText(/\/\.env/)).toBeInTheDocument();
    expect(screen.getByText('4 addresses')).toBeInTheDocument();
    expect(screen.getByText('No address is blocked.')).toBeInTheDocument();
  });

  it('lists a web shell hunt as shell upload attempts, in a colour of its own (T030)', async () => {
    renderCard({
      prepare: (fake) => {
        fake.shellAttack = true;
      },
    });

    const table = await screen.findByRole('table', { name: 'Recent attacks' });
    const swatch = (address: string) => {
      const row = within(table).getByText(address).closest('tr') as HTMLElement;
      const kind = within(row).getAllByRole('cell')[1].querySelector('span > span') as HTMLElement;
      return kind.style.backgroundColor;
    };
    const shell = within(table).getByText('203.0.113.99').closest('tr') as HTMLElement;
    expect(within(shell).getByText('Shell upload attempts')).toBeInTheDocument();
    const others = ['198.51.100.23', '203.0.113.45', '192.0.2.77'].map(swatch);
    expect(swatch('203.0.113.99')).not.toBe('');
    expect(others).not.toContain(swatch('203.0.113.99'));
  });

  it('lists a trap catch as trap paths, in a colour of its own, and opens it for the alert (T035)', async () => {
    renderCard({
      openKind: 'trap',
      prepare: (fake) => {
        fake.shellAttack = true;
        fake.addTrap({ siteId: 'blog', path: '/secret-admin', prefix: true });
        fake.catchTrap('blog', '198.51.100.7', '/secret-admin/login.php', 'DE');
      },
    });

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: '198.51.100.7' })).toBeInTheDocument();
    expect(within(dialog).getByText(/one of the trap paths set on this site/)).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    const table = await screen.findByRole('table', { name: 'Recent attacks' });
    const colour = (address: string) => {
      const row = within(table).getByText(address).closest('tr') as HTMLElement;
      return (within(row).getAllByRole('cell')[1].querySelector('span > span') as HTMLElement).style
        .backgroundColor;
    };
    const trap = within(table).getByText('198.51.100.7').closest('tr') as HTMLElement;
    expect(within(trap).getByText('Trap paths')).toBeInTheDocument();
    expect(colour('198.51.100.7')).not.toBe('');
    expect(
      ['198.51.100.23', '203.0.113.45', '192.0.2.77', '203.0.113.99'].map(colour),
    ).not.toContain(colour('198.51.100.7'));
  });

  it('opens the newest web shell attack at once when the alert asks for it (T030)', async () => {
    renderCard({
      openKind: 'shell',
      prepare: (fake) => {
        fake.shellAttack = true;
      },
    });

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: '203.0.113.99' })).toBeInTheDocument();
  });

  it('waits for the web shell attack when the list on screen is from before it', async () => {
    const { fake, queryClient } = renderCard({ openKind: 'shell' });
    await screen.findByRole('table', { name: 'Recent attacks' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fake.shellAttack = true;
    await queryClient.invalidateQueries();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: '203.0.113.99' })).toBeInTheDocument();
  });

  it('blocks an address after showing what that does, then lists it', async () => {
    const { user, bridge } = renderCard();
    await user.click(await screen.findByRole('button', { name: 'Block 198.51.100.23' }));

    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Block 198.51.100.23?',
        description: expect.stringMatching(
          /nginx will refuse 198\.51\.100\.23 on every site on this server/,
        ),
      }),
    );
    await waitFor(() =>
      expect(bridge.$fn('deployTraffic.block')).toHaveBeenCalledWith({
        serverId: SERVER.id,
        network: '198.51.100.23',
        reason: 'Scans on blog.example.com',
        siteId: 'blog',
      }),
    );
    expect(toast.success).toHaveBeenCalledWith('198.51.100.23 is blocked on every site.');
    const blocked = await screen.findByRole('table', { name: 'Blocked addresses' });
    const entry = within(blocked).getByText('198.51.100.23').closest('tr') as HTMLElement;
    expect(within(entry).getByText('Netherlands')).toBeInTheDocument();
    expect(within(entry).getByText('by maria')).toBeInTheDocument();
    expect(within(entry).getByText('For good')).toBeInTheDocument();
    const row = within(screen.getByRole('table', { name: 'Recent attacks' }))
      .getByText('198.51.100.23')
      .closest('tr') as HTMLElement;
    expect(within(row).getByText('Blocked')).toBeInTheDocument();
  });

  it('opens a blocked address as the newest attack from it, saying how it was blocked', async () => {
    const { user } = renderCard({ prepare: (fake) => fake.block({ network: '198.51.100.23' }) });

    const blocked = await screen.findByRole('table', { name: 'Blocked addresses' });
    await user.click(
      await within(blocked).findByRole('button', { name: 'Show details for 198.51.100.23' }),
    );

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: '198.51.100.23' })).toBeInTheDocument();
    expect(within(dialog).getByText('Scans on blog.example.com')).toBeInTheDocument();
    expect(within(dialog).getByText(/Blocked by maria just now, for good\./)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Unblock 198.51.100.23' })).toBeEnabled();
  });

  it('opens a block with no attack kept on its own, and closes it once let back in', async () => {
    const { user, bridge } = renderCard({
      prepare: (fake) =>
        fake.blocks.push({
          id: 7,
          network: '192.0.2.0/24',
          reason: 'Blocked by hand',
          automatic: false,
          createdBy: 'maria',
          createdAtUnixMs: Date.now() - 2 * 3_600_000,
          country: 'DE',
        }),
    });

    const blocked = await screen.findByRole('table', { name: 'Blocked addresses' });
    const entry = within(blocked).getByText('192.0.2.0/24').closest('tr') as HTMLElement;
    expect(within(entry).getByText('Germany')).toBeInTheDocument();
    await user.click(within(entry).getByText('Blocked by hand'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: '192.0.2.0/24' })).toBeInTheDocument();
    expect(within(dialog).getByText('Germany')).toBeInTheDocument();
    const glance = within(dialog).getByRole('list', { name: 'The block at a glance' });
    expect(within(glance).getByText('2h ago')).toBeInTheDocument();
    expect(within(glance).getByText('maria')).toBeInTheDocument();
    expect(within(glance).getByText('For good')).toBeInTheDocument();
    expect(within(dialog).getByText(/No attack from this address is kept/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Unblock 192.0.2.0/24' }));
    await waitFor(() =>
      expect(bridge.$fn('deployTraffic.unblock')).toHaveBeenCalledWith({
        serverId: SERVER.id,
        blockId: 7,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps the address when the block is cancelled, and says why one failed', async () => {
    const block = vi.fn(async () => ({ problems: ['That address is this app’s own.'] }));
    const { user } = renderCard({ bridge: { 'deployTraffic.block': block } });
    confirm.mockImplementationOnce(async () => false);
    await user.click(await screen.findByRole('button', { name: 'Block 203.0.113.45' }));
    expect(block).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Block 203.0.113.45' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('That address is this app’s own.'),
    );
  });

  it('says when blocking failed outright', async () => {
    const { user } = renderCard({
      bridge: {
        'deployTraffic.block': async () => {
          throw new Error('nginx -t failed.');
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Block 192.0.2.77' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('nginx -t failed.'));
  });

  it('lets an address back in after asking', async () => {
    const { user, bridge } = renderCard({
      prepare: (fake) => {
        fake.block({ network: '10.9.9.9', minutes: 60, reason: 'Floods on shop' });
        fake.blocks.push({
          id: 9,
          network: '10.8.8.8',
          reason: 'Scans on blog',
          automatic: true,
          createdAtUnixMs: Date.now(),
        });
      },
    });

    const list = await screen.findByRole('table', { name: 'Blocked addresses' });
    const automatic = within(list).getByText('10.8.8.8').closest('tr') as HTMLElement;
    expect(within(automatic).getByText('Automatic')).toBeInTheDocument();
    expect(within(automatic).getByText('For good')).toBeInTheDocument();
    const timed = within(list).getByText('10.9.9.9').closest('tr') as HTMLElement;
    expect(within(timed).getByText(/^in \d+(m|h)$/)).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Unblock 10.9.9.9' }));
    await waitFor(() =>
      expect(bridge.$fn('deployTraffic.unblock')).toHaveBeenCalledWith({
        serverId: SERVER.id,
        blockId: 1,
      }),
    );
    expect(toast.success).toHaveBeenCalledWith('10.9.9.9 can reach the sites again.');
    await waitFor(() => expect(within(list).queryByText('10.9.9.9')).toBeNull());

    confirm.mockImplementationOnce(async () => false);
    await user.click(within(list).getByRole('button', { name: 'Unblock 10.8.8.8' }));
    expect(bridge.$fn('deployTraffic.unblock')).toHaveBeenCalledTimes(1);
  });

  it('marks a repeat offender and lists its earlier blocks without opening the block (T034)', async () => {
    const { user } = renderCard({
      prepare: (fake) => {
        const first = fake.autoBlockAddress('203.0.113.77', 'scan', 'blog.example.com');
        fake.unblock(first.id);
        fake.autoBlockAddress('203.0.113.77', 'injection', 'blog.example.com');
      },
    });

    const list = await screen.findByRole('table', { name: 'Blocked addresses' });
    const row = within(list).getByText('203.0.113.77').closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: '2nd time' }));

    const panel = await screen.findByRole('dialog', { name: 'Earlier blocks that count' });
    expect(panel).toHaveTextContent('Scan on blog.example.com');
    expect(screen.queryByRole('dialog', { name: /203\.0\.113\.77/ })).toBeNull();
  });

  it('marks a repeat offender in the block details (T034)', async () => {
    const { user } = renderCard({
      prepare: (fake) => {
        fake.unblock(fake.autoBlockAddress('203.0.113.77', 'scan', 'blog.example.com').id);
        fake.autoBlockAddress('203.0.113.77', 'scan', 'blog.example.com');
      },
    });
    const list = await screen.findByRole('table', { name: 'Blocked addresses' });

    await user.click(within(list).getByRole('button', { name: 'Show details for 203.0.113.77' }));
    const block = await screen.findByRole('dialog', { name: /203\.0\.113\.77/ });
    expect(within(block).getByRole('button', { name: '2nd time' })).toBeInTheDocument();
  });

  it('marks a repeat offender in the attack details (T034)', async () => {
    const { user } = renderCard({
      prepare: (fake) => {
        fake.unblock(fake.autoBlockAddress('198.51.100.23', 'scan', 'blog.example.com').id);
        fake.autoBlockAddress('198.51.100.23', 'scan', 'blog.example.com');
      },
    });
    const list = await screen.findByRole('table', { name: 'Blocked addresses' });

    await user.click(within(list).getByRole('button', { name: 'Show details for 198.51.100.23' }));
    const attack = await screen.findByRole('dialog', { name: /198\.51\.100\.23/ });
    expect(within(attack).getByRole('button', { name: '2nd time' })).toBeInTheDocument();
  });

  it('lets an automatic block in, keeping or forgiving its count (T034)', async () => {
    const { user, bridge } = renderCard({
      prepare: (fake) => {
        fake.autoBlockAddress('203.0.113.77', 'scan', 'blog.example.com');
        fake.autoBlockAddress('203.0.113.78', 'scan', 'blog.example.com');
      },
    });
    const list = await screen.findByRole('table', { name: 'Blocked addresses' });

    await user.click(within(list).getByRole('button', { name: 'Unblock 203.0.113.77' }));
    const ask = await screen.findByRole('dialog', { name: 'Let 203.0.113.77 back in?' });
    expect(ask).toHaveTextContent('that is its 2nd time and it is blocked for 1 day.');
    await user.click(within(ask).getByRole('button', { name: 'Unblock' }));
    await waitFor(() =>
      expect(bridge.$fn('deployTraffic.unblock')).toHaveBeenCalledWith({
        serverId: SERVER.id,
        blockId: 1,
      }),
    );

    await user.click(within(list).getByRole('button', { name: 'Unblock 203.0.113.78' }));
    await user.click(await screen.findByRole('radio', { name: /Forgive/ }));
    await user.click(screen.getByRole('button', { name: 'Unblock' }));
    await waitFor(() =>
      expect(bridge.$fn('deployTraffic.forgive')).toHaveBeenCalledWith({
        serverId: SERVER.id,
        blockId: 2,
      }),
    );
    expect(toast.success).toHaveBeenCalledWith(
      '203.0.113.78 can reach the sites again, and its count starts over.',
    );
    expect(confirm).not.toHaveBeenCalled();
  });

  it('says why an unblock failed', async () => {
    const { user } = renderCard({
      prepare: (fake) => fake.block({ network: '10.9.9.9' }),
      bridge: {
        'deployTraffic.unblock': async () => {
          throw new Error('That address is not blocked any more.');
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Unblock 10.9.9.9' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('That address is not blocked any more.'),
    );
  });

  it('shows a Viewer the attacks without Block, Unblock or the settings', async () => {
    renderCard({
      admin: false,
      siteId: 'blog',
      onOpenSettings: vi.fn(),
      prepare: (fake) => fake.block({ network: '10.9.9.9' }),
    });

    const table = await screen.findByRole('table', { name: 'Recent attacks' });
    expect(within(table).queryByRole('button', { name: /^(Block|Unblock) / })).toBeNull();
    expect(within(table).queryByText(/on blog/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Detection settings/ })).toBeNull();
  });

  it('opens the detection settings for an Admin, and says when detection is off', async () => {
    const onOpenSettings = vi.fn();
    const { user } = renderCard({ detectionOn: false, onOpenSettings });
    expect(screen.getByText(/Attack detection is off/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Detection settings/ }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it('says when there were no attacks, and when they did not load', async () => {
    renderCard({
      bridge: {
        'deployTraffic.attacks': async () => ({ events: [], series: [], addresses: 0, blocked: 0 }),
      },
    });
    expect(await screen.findByText('No attacks in the last 7 days.')).toBeInTheDocument();
  });

  it('says what failed when the attacks did not load', async () => {
    renderCard({
      bridge: {
        'deployTraffic.attacks': async () => {
          throw new Error('The attack log is busy.');
        },
      },
    });
    expect(await screen.findByText('The attack log is busy.')).toBeInTheDocument();
  });
});

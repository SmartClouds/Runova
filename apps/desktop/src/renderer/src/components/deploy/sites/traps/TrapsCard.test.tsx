import type { FakeTrafficSite } from '@shared/deploy/testing/fakeTraffic';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { SERVER, trafficBridge, trafficFake } from '../../traffic/testing/fixtures';

/**
 * A site's trap paths (T035) in its Security tab: the traps with what each caught, the addresses
 * caught lately, adding one through a dialog that checks the path as it is typed and shows the
 * real visitors it had last week, the suggested ones for the site's kind, removing one, and what a
 * Viewer may not do.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { TrapsCard } = await import('./TrapsCard');

function renderCard(
  options: {
    roles?: string[];
    siteId?: string;
    sites?: readonly FakeTrafficSite[];
    prepare?: (fake: ReturnType<typeof trafficFake>) => void;
  } = {},
) {
  const fake = trafficFake(options.sites ? { sites: options.sites } : {});
  options.prepare?.(fake);
  const roles = options.roles ?? ['admin'];
  const bridge = trafficBridge(fake, roles);
  const view = renderWithProviders(
    <TrapsCard serverId={SERVER.id} siteId={options.siteId ?? 'blog'} />,
    { bridge },
  );
  return { ...view, fake, bridge };
}

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
  toast.warning.mockClear();
});

describe('TrapsCard', () => {
  it('says there are no traps yet and offers the suggested ones for the site', async () => {
    renderCard();

    expect(await screen.findByText('No traps on this site yet.')).toBeInTheDocument();
    const suggested = screen.getByRole('list', { name: 'Suggested traps' });
    expect(within(suggested).getByText('/wp-login.php')).toBeInTheDocument();
    expect(within(suggested).getByText('/phpmyadmin')).toBeInTheDocument();
    expect(screen.getByText('Nothing caught yet')).toBeInTheDocument();
  });

  it('lists each trap with what it caught and the addresses caught lately', async () => {
    renderCard({
      prepare: (fake) => {
        fake.addTrap({ siteId: 'blog', path: '/secret-admin', prefix: true });
        fake.addTrap({ siteId: 'blog', path: '/old-backup.zip', prefix: false });
        fake.catchTrap('blog', '198.51.100.7', '/secret-admin/login.php', 'DE');
      },
    });

    const traps = await screen.findByRole('list', { name: 'Traps' });
    const admin = within(traps).getByText('/secret-admin').closest('li') as HTMLElement;
    expect(within(admin).getByText('and below')).toBeInTheDocument();
    expect(within(admin).getByText('Caught 1')).toBeInTheDocument();
    const backup = within(traps).getByText('/old-backup.zip').closest('li') as HTMLElement;
    expect(within(backup).getByText('Exact')).toBeInTheDocument();
    expect(within(backup).getByText('Nothing yet')).toBeInTheDocument();
    expect(screen.getByText('1 address caught')).toBeInTheDocument();
    const recent = screen.getByRole('list', { name: 'Caught lately' });
    expect(within(recent).getByText('198.51.100.7')).toBeInTheDocument();
    expect(within(recent).getByText('/secret-admin/login.php')).toBeInTheDocument();
    expect(within(recent).getByText('Germany')).toBeInTheDocument();
  });

  it('marks an address a trap caught and auto-block blocked', async () => {
    renderCard({
      prepare: (fake) => {
        fake.autoBlock = { ...fake.autoBlock, enabled: true, kinds: ['trap'] };
        fake.addTrap({ siteId: 'blog', path: '/secret-admin', prefix: true });
        fake.catchTrap('blog', '198.51.100.7', '/secret-admin/x');
      },
    });

    const recent = await screen.findByRole('list', { name: 'Caught lately' });
    expect(within(recent).getByText('Blocked')).toBeInTheDocument();
  });

  it('adds a trap after checking the path as it is typed', async () => {
    const user = userEvent.setup();
    const { bridge } = renderCard();
    await screen.findByText('No traps on this site yet.');

    await user.click(screen.getByRole('button', { name: 'Add trap' }));
    const dialog = await screen.findByRole('dialog');
    const path = within(dialog).getByLabelText('Path');
    await user.type(path, 'secret');
    expect(within(dialog).getByText('Write a path that starts with /.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Add trap' })).toBeDisabled();

    await user.clear(path);
    await user.type(path, '/Secret-Admin/');
    await user.click(within(dialog).getByLabelText('This path and everything under it'));
    expect(
      await within(dialog).findByText('No real visitor got an answer here in the last 7 days.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('/secret-admin')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Add trap' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const traps = await screen.findByRole('list', { name: 'Traps' });
    expect(within(traps).getByText('/secret-admin')).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('Trap set on /secret-admin.');
    expect(bridge['deployTraffic.addTrap']).toHaveBeenCalledWith({
      serverId: SERVER.id,
      siteId: 'blog',
      path: '/Secret-Admin/',
      prefix: true,
    });
  });

  it('refuses a path real visitors used last week and shows how many', async () => {
    const user = userEvent.setup();
    renderCard();
    await screen.findByText('No traps on this site yet.');

    await user.click(screen.getByRole('button', { name: 'Add trap' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Path'), '/members/login');

    expect(
      await within(dialog).findByText(
        '42 visitors got an answer from this path in the last 7 days (310 requests), so a trap here would catch real visitors.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Add trap' })).toBeDisabled();
  });

  it('adds the suggested traps and says which it skipped and why', async () => {
    const user = userEvent.setup();
    renderCard({
      prepare: (fake) => {
        fake.realVisits.push({ siteId: 'blog', path: '/.git/config', requests: 3, visitors: 1 });
      },
    });
    await screen.findByText('No traps on this site yet.');

    await user.click(screen.getByRole('button', { name: 'Add suggested traps' }));

    const traps = await screen.findByRole('list', { name: 'Traps' });
    expect(within(traps).getAllByRole('listitem')).toHaveLength(3);
    expect(toast.success).toHaveBeenCalledWith('Added 3 traps.');
    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringMatching(/^Skipped \/\.git\/config: 1 visitor got an answer/),
    );
  });

  it('never offers a WordPress site its own sign-in page', async () => {
    renderCard({
      siteId: 'press',
      sites: [{ siteId: 'press', domains: ['press.example.com'], wordPress: true }],
    });

    const suggested = await screen.findByRole('list', { name: 'Suggested traps' });
    expect(within(suggested).queryByText('/wp-login.php')).not.toBeInTheDocument();
    expect(within(suggested).getByText('/phpmyadmin')).toBeInTheDocument();
  });

  it('removes a trap', async () => {
    const user = userEvent.setup();
    renderCard({
      prepare: (fake) => {
        fake.addTrap({ siteId: 'blog', path: '/secret-admin', prefix: true });
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Remove trap /secret-admin' }));

    expect(await screen.findByText('No traps on this site yet.')).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('Trap on /secret-admin removed.');
  });

  it('says traps catch nobody while detection is off', async () => {
    renderCard({
      prepare: (fake) => {
        fake.attackSettings = { ...fake.attackSettings, enabled: false };
      },
    });

    expect(await screen.findByText(/Attack detection is off/)).toBeInTheDocument();
  });

  it('lets a Viewer read the traps but not change them', async () => {
    renderCard({
      roles: ['viewer'],
      prepare: (fake) => {
        fake.addTrap({ siteId: 'blog', path: '/secret-admin', prefix: true });
      },
    });

    await screen.findByRole('list', { name: 'Traps' });
    expect(screen.queryByRole('button', { name: 'Add trap' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add suggested traps' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove trap/ })).not.toBeInTheDocument();
  });

  it('says to update a core from before trap paths', async () => {
    const fake = trafficFake();
    renderWithProviders(<TrapsCard serverId={SERVER.id} siteId="blog" />, {
      bridge: {
        ...trafficBridge(fake, ['admin']),
        'deployTraffic.traps': vi.fn(async () => {
          throw new Error(
            'This server runs an older core without trap paths. Update the core from the Overview, then try again.',
          );
        }),
      },
    });

    expect(await screen.findByText(/older core without trap paths/)).toBeInTheDocument();
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../test/renderer/renderWithProviders';
import { SERVER, trafficBridge, trafficFake } from './testing/fixtures';

/**
 * An attack's details (E126), opened from a row of the Security card: who it was and where, the
 * requests it sent and how the server answered them, its user agents, the other attacks from the
 * same address, stepping through the table, and Block or Unblock in place. A core too old to keep
 * requests still opens what the row knows.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const confirm = vi.hoisted(() => vi.fn(async (_options: Record<string, unknown>) => true));
vi.mock('@/stores/confirmStore', () => ({ confirmDialog: confirm }));
const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', async (original) => ({
  ...(await original<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

const { SecurityCard } = await import('./SecurityCard');

const SITES = new Map([
  ['blog', 'blog.example.com'],
  ['shop', 'shop.example.com'],
]);

function renderCard(
  options: {
    admin?: boolean;
    bridge?: Record<string, unknown>;
    prepare?: (fake: ReturnType<typeof trafficFake>) => void;
  } = {},
) {
  const fake = trafficFake();
  options.prepare?.(fake);
  const view = renderWithProviders(
    <SecurityCard
      serverId={SERVER.id}
      siteId={null}
      admin={options.admin ?? true}
      detectionOn
      timeZone="UTC"
      siteNames={SITES}
    />,
    { bridge: { ...trafficBridge(fake), ...options.bridge } },
  );
  return { ...view, fake };
}

async function open(user: ReturnType<typeof renderCard>['user'], address = '198.51.100.23') {
  const table = await screen.findByRole('table', { name: 'Recent attacks' });
  await user.click(within(table).getByText(address));
  return screen.findByRole('dialog');
}

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
  confirm.mockClear();
  confirm.mockImplementation(async () => true);
});

describe('AttackDetailsDialog', () => {
  it('opens from a row with who attacked, where, and what that kind of attack is', async () => {
    const { user, bridge } = renderCard();

    const dialog = await open(user);

    expect(within(dialog).getByRole('heading', { name: '198.51.100.23' })).toBeInTheDocument();
    expect(within(dialog).getByText('Scans on blog.example.com')).toBeInTheDocument();
    expect(within(dialog).getByText('Netherlands')).toBeInTheDocument();
    expect(within(dialog).getByText(/files and admin pages/)).toBeInTheDocument();
    expect(within(dialog).getByText('Active now')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Copy 198.51.100.23' })).toBeInTheDocument();
    expect(bridge.$fn('deployTraffic.attack')).toHaveBeenCalledWith({
      serverId: SERVER.id,
      id: 41,
    });

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('opens from the keyboard, and the row’s Block button does not open it', async () => {
    const { user } = renderCard();
    const show = await screen.findByRole('button', { name: 'Show details for 203.0.113.45' });

    show.focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: '203.0.113.45' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    confirm.mockImplementation(async () => false);
    await user.click(screen.getByRole('button', { name: 'Block 192.0.2.77' }));
    expect(confirm).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows the numbers, how the server answered, each request and the tools behind them', async () => {
    const { user } = renderCard();
    const dialog = await open(user);

    const stats = within(dialog).getByRole('list', { name: 'At a glance' });
    expect(within(stats).getByText('412')).toBeInTheDocument();
    expect(within(stats).getByText('2h 58m')).toBeInTheDocument();
    expect(within(stats).getByText('blog.example.com')).toBeInTheDocument();

    const answers = await within(dialog).findByRole('list', { name: 'How the server answered' });
    expect(within(answers).getByText('Answered')).toBeInTheDocument();
    expect(within(answers).getByText('6')).toBeInTheDocument();
    expect(within(answers).getByText('Refused or not found')).toBeInTheDocument();
    expect(within(answers).getByText('19')).toBeInTheDocument();

    const log = within(dialog).getByRole('table', { name: 'Newest requests' });
    const rows = within(log).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(25);
    expect(within(rows[0]).getByText('GET')).toBeInTheDocument();
    expect(within(rows[0]).getByText('404')).toBeInTheDocument();
    expect(within(rows[0]).getByText('/.env')).toBeInTheDocument();
    expect(within(rows[0]).getByText('blog.example.com')).toBeInTheDocument();
    expect(within(rows[2]).getByText('HEAD')).toBeInTheDocument();

    const agents = within(dialog).getByRole('list', { name: 'User agents' });
    expect(within(agents).getByText('Mozilla/5.0 zgrab/0.x')).toBeInTheDocument();
    expect(within(agents).getByText('curl/8.5.0')).toBeInTheDocument();

    expect(
      within(dialog).getByRole('img', {
        name: /25 requests from \d\d:\d\d:\d\d to \d\d:\d\d:\d\d/,
      }),
    ).toBeInTheDocument();
  });

  it('calls out probes the server answered, with their paths', async () => {
    const { user } = renderCard();
    const dialog = await open(user);

    const warning = await within(dialog).findByRole('note', { name: 'Answered probes' });
    expect(warning).toHaveTextContent('6 of these requests got an answer');
    expect(within(warning).getByText('/wp-config.php.bak')).toBeInTheDocument();
  });

  it('calls out a web shell that answered in red, with its path and what to do now (T030)', async () => {
    const { user } = renderCard({
      prepare: (fake) => {
        fake.shellAttack = true;
      },
    });
    const dialog = await open(user, '203.0.113.99');

    expect(
      within(dialog).getByText('Shell upload attempts on blog.example.com'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Looked for a web shell/)).toBeInTheDocument();
    const banner = await within(dialog).findByRole('alert', { name: 'A web shell answered' });
    expect(banner).toHaveTextContent('blog.example.com may be compromised');
    expect(
      within(banner).getByText('/wp-content/uploads/2026/12/wp-update.php'),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('note', { name: 'Answered probes' })).not.toBeInTheDocument();

    const steps = within(banner).getByRole('list', { name: 'What to do now' });
    expect(
      within(steps)
        .getAllByRole('listitem')
        .map((step) => step.textContent),
    ).toEqual([
      expect.stringMatching(/^Block 203\.0\.113\.99/),
      expect.stringMatching(/^Open the file in Files/),
      expect.stringMatching(/^Turn on Block scripts in upload folders/),
      expect.stringMatching(/^Check the site's files/),
    ]);

    await user.click(within(steps).getByRole('button', { name: 'Block this address' }));
    await waitFor(() =>
      expect(confirm).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Block 203.0.113.99?' }),
      ),
    );
    await user.click(within(steps).getByRole('button', { name: 'Open Files' }));
    expect(navigate).toHaveBeenLastCalledWith(`/deploy?server=${SERVER.id}&view=files`);
    await user.click(within(steps).getByRole('button', { name: 'Open Websites' }));
    expect(navigate).toHaveBeenLastCalledWith(`/deploy?server=${SERVER.id}&view=websites`);
    // The site's Files tab lists what changed since its release (T032).
    await user.click(within(steps).getByRole('button', { name: "Check the site's files" }));
    expect(navigate).toHaveBeenLastCalledWith(
      `/deploy?server=${SERVER.id}&view=websites&site=blog&tab=files`,
    );
  });

  it('gives a Viewer the steps without the Block button', async () => {
    const { user } = renderCard({
      admin: false,
      prepare: (fake) => {
        fake.shellAttack = true;
      },
    });
    const dialog = await open(user, '203.0.113.99');

    const banner = await within(dialog).findByRole('alert', { name: 'A web shell answered' });
    expect(within(banner).getByRole('list', { name: 'What to do now' })).toBeInTheDocument();
    expect(
      within(banner).queryByRole('button', { name: 'Block this address' }),
    ).not.toBeInTheDocument();
  });

  it('says nothing about answers for password guessing, where the login page always answers', async () => {
    const { user } = renderCard();
    const dialog = await open(user, '203.0.113.45');

    await within(dialog).findByRole('table', { name: 'Newest requests' });
    expect(within(dialog).queryByRole('note', { name: 'Answered probes' })).not.toBeInTheDocument();
  });

  it('lists the other attacks from the address and opens one', async () => {
    const { user } = renderCard();
    const dialog = await open(user);

    const others = await within(dialog).findByRole('list', {
      name: 'Other attacks from this address',
    });
    await user.click(within(others).getByRole('button', { name: /Injection probes/ }));

    expect(
      await within(dialog).findByText('Injection probes on shop.example.com'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Quiet for 2d/)).toBeInTheDocument();
  });

  it('steps through the table with the buttons and the arrow keys', async () => {
    const { user } = renderCard();
    const dialog = await open(user);

    expect(within(dialog).getByText('1 of 4')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Previous attack' })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Next attack' }));
    expect(within(dialog).getByRole('heading', { name: '203.0.113.45' })).toBeInTheDocument();
    expect(within(dialog).getByText('2 of 4')).toBeInTheDocument();

    await user.keyboard('{ArrowRight}');
    expect(within(dialog).getByRole('heading', { name: '192.0.2.77' })).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(within(dialog).getByRole('heading', { name: '198.51.100.23' })).toBeInTheDocument();
  });

  it('blocks from the details after the same question, then offers Unblock', async () => {
    const { user, bridge } = renderCard();
    const dialog = await open(user);

    await user.click(within(dialog).getByRole('button', { name: 'Block 198.51.100.23' }));

    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Block 198.51.100.23?' }),
    );
    await waitFor(() =>
      expect(bridge.$fn('deployTraffic.block')).toHaveBeenCalledWith(
        expect.objectContaining({ network: '198.51.100.23', siteId: 'blog' }),
      ),
    );
    expect(
      await within(dialog).findByRole('button', { name: 'Unblock 198.51.100.23' }),
    ).toBeInTheDocument();
    expect(within(dialog).getAllByText('Blocked').length).toBeGreaterThan(0);

    await user.click(within(dialog).getByRole('button', { name: 'Unblock 198.51.100.23' }));
    await waitFor(() => expect(bridge.$fn('deployTraffic.unblock')).toHaveBeenCalled());
    expect(
      await within(dialog).findByRole('button', { name: 'Block 198.51.100.23' }),
    ).toBeInTheDocument();
  });

  it('offers a Viewer no Block', async () => {
    const { user } = renderCard({ admin: false });
    const dialog = await open(user);

    await within(dialog).findByRole('table', { name: 'Newest requests' });
    expect(within(dialog).queryByRole('button', { name: /^Block / })).not.toBeInTheDocument();
  });

  it('opens what the row knows on a core too old to keep requests', async () => {
    const { user } = renderCard({
      prepare: (fake) => {
        fake.detailsMissing = true;
      },
    });
    const dialog = await open(user);

    expect(
      await within(dialog).findByText(/Update the core from the Overview/),
    ).toBeInTheDocument();
    const tried = within(dialog).getByRole('list', { name: 'Paths it tried' });
    expect(within(tried).getByText('/phpmyadmin/')).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: '198.51.100.23' })).toBeInTheDocument();
  });

  it('says when an attack was recorded before requests were kept', async () => {
    const { user } = renderCard({
      bridge: {
        'deployTraffic.attack': vi.fn(async () => {
          const fake = trafficFake();
          const details = fake.attack(41);
          return { details: { ...details, requests: [], statuses: [], agents: [] } };
        }),
      },
    });
    const dialog = await open(user);

    expect(await within(dialog).findByText(/recorded before the core kept/)).toBeInTheDocument();
    expect(within(dialog).getByRole('list', { name: 'Paths it tried' })).toBeInTheDocument();
  });

  it('says why the details did not load', async () => {
    const { user } = renderCard({
      bridge: {
        'deployTraffic.attack': vi.fn(async () => {
          throw new Error('There is no such attack. It may have been pruned.');
        }),
      },
    });
    const dialog = await open(user);

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/no such attack/);
  });
});

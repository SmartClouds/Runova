import type { ShareableGroup } from '@shared/syncTypes';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRunovaBridge } from '../../../../test/renderer/runovaBridge';
import { SharedItems } from './SharedItems';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/** What a team shares, grouped by kind, and how a long list stays easy to find things in. */

const servers = ['176.9.22.102', '176.9.22.83', '176.9.22.71'];
const monitors = ['cura724-site', 'cura724-portal', 'curalink-demo', 'runova-website', 'mehrcare'];

const many: ShareableGroup[] = [
  {
    collection: 'ssh-servers',
    label: 'SSH servers',
    items: [
      ...servers.map((title, n) => ({ id: `s${n}`, title, teamId: 7 })),
      { id: 'mine', title: 'my laptop', teamId: null },
      { id: 'other', title: 'other team box', teamId: 9 },
    ],
  },
  {
    collection: 'health-targets',
    label: 'Monitors',
    items: monitors.map((title, n) => ({ id: `m${n}`, title, teamId: 7 })),
  },
  {
    collection: 'vault-entries',
    label: 'Vault',
    items: [{ id: 'v1', title: 'AAPanel', teamId: 7 }],
  },
];

const few: ShareableGroup[] = [
  {
    collection: 'ssh-servers',
    label: 'SSH servers',
    items: [{ id: 's1', title: 'build box', teamId: 7 }],
  },
];

function show(shareable: ShareableGroup[], props: { canShare?: boolean } = {}) {
  const bridge = createRunovaBridge({ 'sync.shareable': shareable });
  Object.assign(window, { runova: bridge });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onShare = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <SharedItems teamId={7} canShare={props.canShare ?? true} onShare={onShare} />
    </QueryClientProvider>,
  );
  return { bridge, onShare, user: userEvent.setup() };
}

const titles = () =>
  screen.queryAllByTestId('shared-item').map((row) => row.getAttribute('data-title'));

beforeEach(() => vi.clearAllMocks());

describe('SharedItems', () => {
  it('groups what this team shares by kind, with a count on each group and in the header', async () => {
    show(many);

    const ssh = await screen.findByRole('region', { name: 'SSH servers' });
    expect(within(ssh).getByText('3')).toBeInTheDocument();
    expect(within(ssh).getAllByTestId('shared-item')).toHaveLength(3);
    const watched = screen.getByRole('region', { name: 'Monitors' });
    expect(within(watched).getAllByTestId('shared-item')).toHaveLength(5);
    expect(screen.getByRole('region', { name: 'Vault' })).toBeInTheDocument();
    // Items of the person's own and of other teams stay out.
    expect(screen.queryByText('my laptop')).not.toBeInTheDocument();
    expect(screen.queryByText('other team box')).not.toBeInTheDocument();
    expect(screen.getByLabelText('9 shared items')).toBeInTheDocument();
  });

  it('narrows a long list by name and by kind', async () => {
    const { user } = show(many);

    const find = await screen.findByRole('textbox', { name: 'Find a shared item' });
    await user.type(find, 'cura');
    expect(titles()).toEqual(['cura724-site', 'cura724-portal', 'curalink-demo']);

    await user.clear(find);
    await user.click(screen.getByRole('button', { name: /SSH servers/ }));
    expect(titles()).toEqual(servers);
    expect(screen.queryByRole('region', { name: 'Monitors' })).not.toBeInTheDocument();

    await user.type(find, 'nothing like this');
    expect(screen.getByText('Nothing matches “nothing like this”')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^All/ }));
    await user.clear(find);
    expect(titles()).toHaveLength(9);
  });

  it('keeps a short list plain, without the search and the kind filters', async () => {
    show(few);

    await screen.findByText('build box');
    expect(screen.queryByRole('textbox', { name: 'Find a shared item' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^All/ })).not.toBeInTheDocument();
  });

  it('stops sharing one item and offers to undo it', async () => {
    const { bridge, user } = show(many);

    await user.click(await screen.findByRole('button', { name: 'Stop sharing AAPanel' }));
    await waitFor(() =>
      expect(bridge.$fn('sync.share')).toHaveBeenCalledWith({
        collection: 'vault-entries',
        itemId: 'v1',
        teamId: null,
      }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [message, options] = vi.mocked(toast.success).mock.calls[0]!;
    expect(message).toBe('Stopped sharing AAPanel.');
    const action = (options as { action: { label: string; onClick: () => void } }).action;
    expect(action.label).toBe('Undo');
    action.onClick();
    await waitFor(() =>
      expect(bridge.$fn('sync.share')).toHaveBeenLastCalledWith({
        collection: 'vault-entries',
        itemId: 'v1',
        teamId: 7,
      }),
    );
  });

  it('shows the share button only to someone who can share, and says what to do when empty', async () => {
    const { onShare, user } = show([]);

    expect(await screen.findByText('Nothing shared yet')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Share something' })[0]!);
    expect(onShare).toHaveBeenCalled();
  });

  it('hides sharing from someone who can only read', async () => {
    show(few, { canShare: false });

    await screen.findByText('build box');
    expect(screen.queryByRole('button', { name: 'Share something' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Stop sharing/ })).not.toBeInTheDocument();
  });
});

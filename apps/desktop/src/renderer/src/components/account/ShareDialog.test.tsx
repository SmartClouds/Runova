import type { ShareableGroup, TeamView } from '@shared/syncTypes';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { describe, expect, it, vi } from 'vitest';
import { createRunovaBridge } from '../../../../test/renderer/runovaBridge';
import { ShareDialog } from './ShareDialog';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/** Picking items from every shareable collection and moving them into a team. */

const team: TeamView = {
  id: 7,
  name: 'SmartClouds',
  role: 'owner',
  memberCount: 3,
  scopeId: 7,
  createdAt: '2026-12-01T00:00:00Z',
};

const groups: ShareableGroup[] = [
  {
    collection: 'projects',
    label: 'Projects',
    items: [
      { id: 'p1', title: 'AcademyCore', teamId: null },
      { id: 'p2', title: 'Gearion', teamId: null },
      { id: 'p3', title: 'FishFeed', teamId: 7 },
    ],
  },
  {
    collection: 'ssh-servers',
    label: 'SSH servers',
    items: [
      { id: 's1', title: 'build box', teamId: null },
      { id: 's2', title: 'gear proxy', teamId: null },
    ],
  },
];

function show(shareable: ShareableGroup[] = groups) {
  const bridge = createRunovaBridge({ 'sync.shareable': shareable });
  Object.assign(window, { runova: bridge });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <ShareDialog team={team} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { bridge, onClose, user: userEvent.setup() };
}

const shareButton = () => screen.getByRole('button', { name: /^Share/ });

describe('ShareDialog', () => {
  it('lists what is not in a team yet and shares the picked items with this team', async () => {
    const { bridge, onClose, user } = show();

    await user.click(await screen.findByRole('checkbox', { name: 'Gearion' }));
    await user.click(screen.getByRole('checkbox', { name: 'build box' }));
    expect(screen.queryByRole('checkbox', { name: 'FishFeed' })).toBeNull();
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    expect(shareButton()).toHaveTextContent('Share 2');

    await user.click(shareButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(bridge.$fn('sync.share')).toHaveBeenCalledWith({
      collection: 'projects',
      itemId: 'p2',
      teamId: 7,
    });
    expect(bridge.$fn('sync.share')).toHaveBeenCalledWith({
      collection: 'ssh-servers',
      itemId: 's1',
      teamId: 7,
    });
    expect(toast.success).toHaveBeenCalledWith('Shared 2 items with SmartClouds.');
  });

  it('keeps Share off until something is picked', async () => {
    show();
    await screen.findByRole('checkbox', { name: 'Gearion' });
    expect(shareButton()).toBeDisabled();
    expect(screen.getByText('Pick what to share')).toBeInTheDocument();
  });

  it('picks a whole group at once and clears it again', async () => {
    const { user } = show();

    await user.click(await screen.findByRole('button', { name: 'Select all SSH servers' }));
    expect(screen.getByRole('checkbox', { name: 'build box' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'gear proxy' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Gearion' })).not.toBeChecked();
    expect(shareButton()).toHaveTextContent('Share 2');

    await user.click(screen.getByRole('button', { name: 'Clear SSH servers' }));
    expect(screen.getByRole('checkbox', { name: 'build box' })).not.toBeChecked();
    expect(shareButton()).toBeDisabled();
  });

  it('clears every pick from the footer', async () => {
    const { user } = show();
    await user.click(await screen.findByRole('checkbox', { name: 'Gearion' }));
    await user.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(screen.getByRole('checkbox', { name: 'Gearion' })).not.toBeChecked();
  });

  it('narrows the list by name and says when nothing matches', async () => {
    const { user } = show();
    const find = await screen.findByRole('textbox', { name: 'Find' });

    await user.type(find, 'gear');
    expect(screen.getByRole('checkbox', { name: 'Gearion' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'gear proxy' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'AcademyCore' })).toBeNull();

    await user.type(find, 'zzz');
    expect(screen.getByText(/Nothing matches/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(find).toHaveValue('');
    expect(screen.getByRole('checkbox', { name: 'AcademyCore' })).toBeInTheDocument();
  });

  it('keeps picks made before the search narrowed them out of view', async () => {
    const { user } = show();
    await user.click(await screen.findByRole('checkbox', { name: 'AcademyCore' }));
    await user.type(screen.getByRole('textbox', { name: 'Find' }), 'build');
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('shows one kind at a time from the kind tabs', async () => {
    const { user } = show();
    const kinds = await screen.findByRole('tablist', { name: 'Kinds' });
    expect(within(kinds).getByRole('tab', { name: /All/ })).toHaveTextContent('4');

    await user.click(within(kinds).getByRole('tab', { name: /SSH servers/ }));
    expect(screen.getByRole('checkbox', { name: 'build box' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Gearion' })).toBeNull();
  });

  it('says so when everything is in a team already', async () => {
    show([
      { collection: 'projects', label: 'Projects', items: [{ id: 'p', title: 'X', teamId: 2 }] },
    ]);
    expect(await screen.findByText('Everything is shared already')).toBeInTheDocument();
  });
});

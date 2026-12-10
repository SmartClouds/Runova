import type { TeamRole, TeamView } from '@shared/syncTypes';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createRunovaBridge } from '../../../../test/renderer/runovaBridge';
import { TeamsPanel } from './TeamsPanel';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/** Inviting someone to a team, and the roles each kind of manager can hand out. */

function team(id: number, name: string, role: TeamRole): TeamView {
  return { id, name, role, memberCount: 1, scopeId: id, createdAt: '2026-12-01T00:00:00Z' };
}

function show(...teams: TeamView[]) {
  const bridge = createRunovaBridge({
    'teams.list': teams,
    'teams.myInvitations': [],
    'teams.members': [],
    'sync.overview': { scopes: [] },
    'sync.shareable': [],
  });
  Object.assign(window, { runova: bridge });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TeamsPanel />
    </QueryClientProvider>,
  );
  return { bridge, user: userEvent.setup() };
}

const roleField = () => screen.findByRole('combobox', { name: 'Role' });
const optionNames = async () =>
  (await screen.findAllByRole('option')).map((option) => option.textContent);

describe('TeamsPanel invite form', () => {
  it('picks the role from the app dropdown and sends it with the invitation', async () => {
    const { bridge, user } = show(team(1, 'Acme', 'owner'));

    const role = await roleField();
    expect(role.tagName).toBe('BUTTON');
    expect(role).toHaveTextContent('Member');
    await user.click(role);
    expect(await optionNames()).toEqual(['Admin', 'Member', 'Viewer']);
    await user.click(screen.getByRole('option', { name: 'Viewer' }));
    expect(role).toHaveTextContent('Viewer');

    await user.type(screen.getByLabelText('Invite by email'), 'sam@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    await waitFor(() =>
      expect(bridge.$fn('teams.invite')).toHaveBeenCalledWith(1, 'sam@example.com', 'viewer'),
    );
  });

  it('drops back to Member when the next team does not let you invite an Admin', async () => {
    const { bridge, user } = show(team(1, 'Acme', 'owner'), team(2, 'Beta', 'admin'));

    await user.click(await roleField());
    await user.click(await screen.findByRole('option', { name: 'Admin' }));
    await user.click(screen.getByRole('button', { name: /Beta/ }));

    const role = await roleField();
    expect(role).toHaveTextContent('Member');
    await user.click(role);
    expect(await optionNames()).toEqual(['Member', 'Viewer']);
    await user.keyboard('{Escape}');

    await user.type(screen.getByLabelText('Invite by email'), 'sam@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    await waitFor(() =>
      expect(bridge.$fn('teams.invite')).toHaveBeenCalledWith(2, 'sam@example.com', 'member'),
    );
  });
});

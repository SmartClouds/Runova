import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';

/**
 * The dialog body scrolls (`overflow-y-auto`), and a scroller clips on the x axis too. A field's
 * focus ring is a 3px box-shadow outside its edge, so a field flush with the scroller had its
 * left and right edge cut off the moment it was focused.
 */

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const { GitSetupWizard } = await import('./GitSetupWizard');

/** The closest ancestor that clips its children by scrolling. */
function scrollerAround(element: HTMLElement): HTMLElement {
  let node: HTMLElement | null = element.parentElement;
  while (node && !node.className.split(/\s+/).includes('overflow-y-auto')) {
    node = node.parentElement;
  }
  if (!node) throw new Error('No scroller around the field');
  return node;
}

describe('GitSetupWizard', () => {
  it('leaves room around the fields for their focus ring', () => {
    renderWithProviders(
      <GitSetupWizard
        projectId="proj-1"
        folderPath="E:\\sites\\demo"
        isRepo={false}
        currentBranch={null}
        open
        onOpenChange={() => undefined}
      />,
    );

    const classes = scrollerAround(screen.getByDisplayValue('master')).className.split(/\s+/);
    // px-1 and py-1 give the ring 4px inside the scroller, -mx-1 cancels the sideways part so the
    // fields keep their width.
    expect(classes).toEqual(expect.arrayContaining(['px-1', 'py-1', '-mx-1']));
  });
});

/** Publishing: the person picks where the project lives, then everything follows that choice. */
describe('where a project is published', () => {
  const GITLAB = {
    id: 'g1',
    baseUrl: 'https://git.corp.example',
    sshHost: null,
    username: 'lin',
    name: 'Lin Chen',
    version: '18.6.0',
    scopes: ['api'],
    expiresAt: null,
    createdAt: 1,
    checkedAt: 1,
    problem: null,
    locked: false,
  };
  const GH = {
    cliAvailable: true,
    authenticated: true,
    login: 'octo',
    owners: [{ login: 'octo', type: 'user' }],
  };

  function renderWizard(bridge: Record<string, unknown> = {}) {
    return renderWithProviders(
      <GitSetupWizard
        projectId="proj-1"
        folderPath="E:\\sites\\demo"
        isRepo
        currentBranch="main"
        open
        onOpenChange={() => undefined}
      />,
      {
        bridge: {
          'git.githubAccount': GH,
          'gitlab.list': [GITLAB],
          'gitlab.namespaces': [
            { path: 'lin', name: 'Lin Chen', kind: 'user', visibility: 'public' },
            { path: 'team/sub', name: 'Team / Sub', kind: 'group', visibility: 'internal' },
          ],
          ...bridge,
        },
      },
    );
  }

  it('shows GitHub and every connected server with who is signed in', async () => {
    renderWizard();
    const hosts = await screen.findByRole('radiogroup', { name: 'Where this project lives' });
    await within(hosts).findByRole('radio', { name: /git\.corp\.example.*@lin/ });
    expect(within(hosts).getByRole('radio', { name: /GitHub.*@octo/ })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Add a GitLab server' })).toBeInTheDocument();
  });

  it('shows each organization with its picture, or an icon when it has none', async () => {
    const picture = 'data:image/png;base64,AAAA';
    const lookup = vi.fn(async () => ({ ok: true, exists: false }));
    const { user } = renderWizard({
      'git.githubAccount': {
        ...GH,
        owners: [
          { login: 'octo', type: 'user' },
          { login: 'acme', type: 'organization' },
          { login: 'plain', type: 'organization' },
        ],
      },
      'git.githubAvatar': async (login: string) => (login === 'acme' ? picture : null),
      'git.lookupGithubRepo': lookup,
    });
    const owner = await screen.findByRole('combobox', { name: 'Owner' });
    expect(owner).toHaveTextContent(/^octo$/);
    await user.click(owner);

    const acme = await screen.findByRole('option', { name: 'acme' });
    await waitFor(() => expect(acme.querySelector('img')).toHaveAttribute('src', picture));
    const plain = screen.getByRole('option', { name: 'plain' });
    expect(plain.querySelector('img')).toBeNull();
    expect(plain.querySelector('[data-default-avatar="organization"]')).toBeInTheDocument();
    const own = screen.getByRole('option', { name: /octo.*Your account/ });
    expect(own.querySelector('[data-default-avatar="user"]')).toBeInTheDocument();

    await user.click(acme);
    expect(owner).toHaveTextContent(/^acme$/);
    expect(owner.querySelector('img')).toHaveAttribute('src', picture);
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(lookup).toHaveBeenCalledWith('acme', 'demo');
  });

  it('creates a GitLab project in a group and pushes to it', async () => {
    const lookup = vi.fn(async () => ({ ok: true, exists: false }));
    const create = vi.fn(async () => ({
      ok: true,
      repo: {
        fullName: 'team/sub/demo',
        htmlUrl: 'https://git.corp.example/team/sub/demo',
        cloneUrl: 'https://git.corp.example/team/sub/demo.git',
        sshUrl: 'git@git.corp.example:team/sub/demo.git',
        defaultBranch: '',
        isPrivate: true,
      },
    }));
    const connectRemote = vi.fn(async () => ({ ok: true, message: 'Connected.' }));
    const { user } = renderWizard({
      'gitlab.lookupProject': lookup,
      'gitlab.createProject': create,
      'git.connectRemote': connectRemote,
    });
    await user.click(await screen.findByRole('radio', { name: /git\.corp\.example/ }));
    await user.click(await screen.findByRole('combobox', { name: 'Group' }));
    await user.click(await screen.findByRole('option', { name: /Team \/ Sub/ }));
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(lookup).toHaveBeenCalledWith({
      connectionId: 'g1',
      namespace: 'team/sub',
      name: 'demo',
    });
    const visibility = await screen.findByRole('radiogroup', { name: 'Who can see it' });
    // A project can not be more open than the group it is in.
    expect(within(visibility).queryByRole('radio', { name: /Public/ })).not.toBeInTheDocument();
    await user.click(within(visibility).getByRole('radio', { name: /Internal/ }));
    await user.click(screen.getByRole('button', { name: 'Create project and push' }));
    expect(create).toHaveBeenCalledWith({
      connectionId: 'g1',
      namespace: 'team/sub',
      name: 'demo',
      visibility: 'internal',
      description: '',
    });
    expect(connectRemote).toHaveBeenCalledWith({
      projectId: 'proj-1',
      url: 'https://git.corp.example/team/sub/demo.git',
      push: true,
    });
    expect(
      await screen.findByRole('button', { name: 'Open the project on GitLab' }),
    ).toBeInTheDocument();
  });

  it('starts on GitLab when gh is not there but a server is', async () => {
    renderWizard({
      'git.githubAccount': { cliAvailable: false, authenticated: false, login: null, owners: [] },
    });
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: /git\.corp\.example/ })).toBeChecked(),
    );
  });

  it('asks to unlock a locked server instead of failing on it', async () => {
    const { user } = renderWizard({ 'gitlab.list': [{ ...GITLAB, locked: true }] });
    await user.click(await screen.findByRole('radio', { name: /git\.corp\.example/ }));
    expect(await screen.findByRole('button', { name: 'Unlock' })).toBeInTheDocument();
  });
});

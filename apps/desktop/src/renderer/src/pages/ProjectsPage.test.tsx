import type { Project } from '@runova/core';
import { AGENT_TYPE_LABELS } from '@runova/core';
import type { CloneJob } from '@shared/apiTypes';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCloneJobsStore } from '@/stores/cloneJobsStore';
import { useProjectCleanupStore } from '@/stores/projectCleanupStore';
import { renderWithProviders } from '../../../test/renderer/renderWithProviders';

/**
 * The Projects page from the outside: what the list shows, the create dialog and the folder
 * picker behind it, and the pin/archive controls on a card. Nothing here reaches into the
 * component, it all goes through the same bridge the real preload script provides.
 */

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    message: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
    custom: vi.fn(),
  }),
);
vi.mock('sonner', () => ({ toast, Toaster: () => null }));

const { default: ProjectsPage } = await import('./ProjectsPage');

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    name: 'Apollo',
    folderPath: 'C:\\code\\apollo',
    description: 'The control room.',
    tags: ['web'],
    agentType: 'claude-code',
    notes: '',
    runCommands: [{ id: 'r1', label: 'dev', command: 'npm run dev' }],
    prompt: '',
    notifications: {
      completion: { enabled: false, cliId: null, message: '' },
      confirmation: { enabled: false, cliId: null, message: '' },
      pet: { enabled: false, cliId: null, message: '' },
    },
    cliId: null,
    iconDataUrl: null,
    iconFile: null,
    iconBgColor: null,
    iconColor: null,
    websiteUrl: '',
    repoUrl: '',
    githubActionsMuted: [],
    worktreeSetup: { command: '', copyGlobs: null },
    pinned: false,
    archived: false,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-02T00:00:00.000Z',
    ...overrides,
  };
}

function cloneJob(overrides: Partial<CloneJob> = {}): CloneJob {
  return {
    id: 'j1',
    projectId: 'p9',
    projectName: 'Apollo',
    repoUrl: 'https://github.com/me/my-app',
    repoLabel: 'me/my-app',
    host: 'github',
    folderPath: 'C:\\code\\apollo',
    attach: false,
    status: 'running',
    phase: 'receiving',
    percent: 40,
    startedAt: Date.now(),
    ...overrides,
  };
}

/** The dialog's Create button, which doubles as the form's validity readout. */
function createButton(dialog: HTMLElement): HTMLButtonElement {
  return within(dialog).getByRole('button', { name: 'Create project' }) as HTMLButtonElement;
}

describe('ProjectsPage list', () => {
  it('shows the empty state when there are no projects at all', async () => {
    renderWithProviders(<ProjectsPage />);

    expect(await screen.findByText('No projects yet')).toBeTruthy();
    // Both the header and the empty state offer the same way forward.
    expect(screen.getAllByRole('button', { name: /New Project/ }).length).toBeGreaterThan(0);
  });

  it('lists what the bridge returns, with the folder, the agent and the tags', async () => {
    renderWithProviders(<ProjectsPage />, {
      bridge: {
        'projects.list': [
          project(),
          project({ id: 'p2', name: 'Hermes', folderPath: '/srv/hermes', tags: ['api'] }),
        ],
      },
    });

    expect(await screen.findByRole('button', { name: 'Apollo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hermes' })).toBeTruthy();
    expect(screen.getByText('2 projects')).toBeTruthy();
    // Only the last path segment is shown, the full path lives in the tooltip.
    expect(screen.getByText('apollo')).toBeTruthy();
    expect(screen.getByText('hermes')).toBeTruthy();
    expect(screen.getAllByText(AGENT_TYPE_LABELS['claude-code']).length).toBe(2);
    expect(screen.getByText('web')).toBeTruthy();
  });

  it('filters as you search and offers a way back out of an empty result', async () => {
    const { user } = renderWithProviders(<ProjectsPage />, {
      bridge: {
        'projects.list': [project(), project({ id: 'p2', name: 'Hermes' })],
      },
    });
    await screen.findByRole('button', { name: 'Apollo' });

    await user.type(screen.getByRole('textbox', { name: 'Search projects' }), 'herm');
    expect(screen.queryByRole('button', { name: 'Apollo' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Hermes' })).toBeTruthy();
    expect(screen.getByText('1 of 2')).toBeTruthy();

    await user.clear(screen.getByRole('textbox', { name: 'Search projects' }));
    await user.type(screen.getByRole('textbox', { name: 'Search projects' }), 'zeus');
    expect(screen.getByText('No matching projects')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByRole('button', { name: 'Apollo' })).toBeTruthy();
  });

  it('opens a project when its name is clicked', async () => {
    // Only `/projects` is routed here, so navigating to the detail route shows up as this page
    // leaving the screen, which is the observable half of the navigation.
    const { user } = renderWithProviders(<ProjectsPage />, {
      route: '/projects',
      path: 'projects',
      bridge: { 'projects.list': [project()] },
    });

    await user.click(await screen.findByRole('button', { name: 'Apollo' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Apollo' })).toBeNull());
  });
});

describe('ProjectsPage pinning and archiving', () => {
  it('pins a project and moves it under the Pinned heading', async () => {
    const pinned = project({ pinned: true });
    const { user, bridge } = renderWithProviders(<ProjectsPage />, {
      bridge: {
        'projects.list': [project(), project({ id: 'p2', name: 'Hermes' })],
        'projects.setPinned': async () => pinned,
      },
    });
    await screen.findByRole('button', { name: 'Apollo' });
    expect(screen.queryByText('Pinned')).toBeNull();

    await user.click(screen.getAllByRole('button', { name: 'Pin to top' })[0]);

    expect(bridge.$fn('projects.setPinned')).toHaveBeenCalledWith('p1', true);
    expect(await screen.findByText('Pinned')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unpin project' })).toBeTruthy();
  });

  it('archives a project, says so, and hides it behind the Archived toggle', async () => {
    const archived = project({ archived: true });
    const { user, bridge } = renderWithProviders(<ProjectsPage />, {
      bridge: {
        'projects.list': [project(), project({ id: 'p2', name: 'Hermes' })],
        'projects.setArchived': async () => archived,
      },
    });
    await screen.findByRole('button', { name: 'Apollo' });

    await user.click(screen.getAllByRole('button', { name: 'Archive project' })[0]);

    expect(bridge.$fn('projects.setArchived')).toHaveBeenCalledWith('p1', true);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Archived “Apollo”.'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Apollo' })).toBeNull());

    // The toggle is the only way back to it, and shows how many are hiding there.
    const toggle = screen.getByRole('button', { name: /Archived/ });
    await user.click(toggle);
    expect(await screen.findByRole('button', { name: 'Apollo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Restore project' })).toBeTruthy();
  });
});

describe('ProjectsPage create dialog', () => {
  it('refuses to submit until both the name and the folder are filled in', async () => {
    const { user } = renderWithProviders(<ProjectsPage />);
    await screen.findByText('No projects yet');

    await user.click(screen.getAllByRole('button', { name: /New Project/ })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('New project')).toBeTruthy();
    expect(createButton(dialog).disabled).toBe(true);
    expect(within(dialog).getByText('Name and folder are required')).toBeTruthy();

    // A name on its own is not enough: without a folder there is nothing to work in.
    await user.type(within(dialog).getByLabelText(/^Name/), 'Apollo');
    expect(createButton(dialog).disabled).toBe(true);

    await user.type(within(dialog).getByLabelText(/^Folder/), 'C:\\code\\apollo');
    expect(createButton(dialog).disabled).toBe(false);
    expect(within(dialog).getByText('Ctrl+Enter to save')).toBeTruthy();
  });

  it('opens itself when the page is reached with ?new=1', async () => {
    renderWithProviders(<ProjectsPage />, { route: '/projects?new=1', path: '*' });

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('New project')).toBeTruthy();
  });

  it('fills the folder and the name from the folder picker, then creates the project', async () => {
    const { user, bridge } = renderWithProviders(<ProjectsPage />, {
      bridge: { 'projects.pickFolder': async () => 'C:\\code\\apollo' },
    });
    await screen.findByText('No projects yet');
    await user.click(screen.getAllByRole('button', { name: /New Project/ })[0]);
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: /Browse/ }));

    expect(bridge.$fn('projects.pickFolder')).toHaveBeenCalled();
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/^Folder/) as HTMLInputElement).value).toBe(
        'C:\\code\\apollo',
      ),
    );
    // An empty name is worth guessing at; the folder's own name is the usual answer.
    expect((within(dialog).getByLabelText(/^Name/) as HTMLInputElement).value).toBe('apollo');

    await user.click(createButton(dialog));

    expect(bridge.$fn('projects.create')).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'apollo',
        folderPath: 'C:\\code\\apollo',
        agentType: 'claude-code',
      }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Project created.'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('never overwrites a name that was already typed, and does nothing when the picker is cancelled', async () => {
    const { user } = renderWithProviders(<ProjectsPage />, {
      // An undefined answer is what the bridge gives back when the native dialog is dismissed.
      bridge: { 'projects.pickFolder': async () => undefined },
    });
    await screen.findByText('No projects yet');
    await user.click(screen.getAllByRole('button', { name: /New Project/ })[0]);
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText(/^Name/), 'Mission Control');
    await user.click(within(dialog).getByRole('button', { name: /Browse/ }));

    expect((within(dialog).getByLabelText(/^Name/) as HTMLInputElement).value).toBe(
      'Mission Control',
    );
    expect((within(dialog).getByLabelText(/^Folder/) as HTMLInputElement).value).toBe('');
    expect(createButton(dialog).disabled).toBe(true);
  });

  it('carries the tags typed in the chip field through to the created project', async () => {
    const { user, bridge } = renderWithProviders(<ProjectsPage />, {
      bridge: { 'projects.pickFolder': async () => '/srv/hermes' },
    });
    await screen.findByText('No projects yet');
    await user.click(screen.getAllByRole('button', { name: /New Project/ })[0]);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Browse/ }));
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/^Name/) as HTMLInputElement).value).toBe('hermes'),
    );

    const tags = within(dialog).getByLabelText(/^Tags/);
    await user.type(tags, 'api{Enter}');
    expect(within(dialog).getByRole('button', { name: 'Remove api' })).toBeTruthy();
    // A tag still sitting in the box when Create is pressed counts too.
    await user.type(tags, 'infra');
    await user.click(createButton(dialog));

    expect(bridge.$fn('projects.create')).toHaveBeenCalledWith(
      expect.objectContaining({ tags: ['api', 'infra'] }),
    );
  });
});

describe('ProjectsPage when the bridge refuses', () => {
  it('says why an icon could not be read instead of failing silently', async () => {
    const { user } = renderWithProviders(<ProjectsPage />, {
      bridge: {
        'projects.pickIcon': async () => {
          // Electron wraps anything thrown in main; the toast should carry only the message.
          throw new Error(
            "Error invoking remote method 'projects:pickIcon': Error: That file is not an image.",
          );
        },
      },
    });
    await screen.findByText('No projects yet');
    await user.click(screen.getAllByRole('button', { name: /New Project/ })[0]);
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('tab', { name: /Appearance/ }));
    await user.click(within(dialog).getByRole('button', { name: /Choose image/ }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('That file is not an image.'));
    // The dialog stays put so the work in it is not lost.
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('keeps the dialog open and usable when creating the project fails', async () => {
    const { user } = renderWithProviders(<ProjectsPage />, {
      bridge: {
        'projects.pickFolder': async () => '/srv/hermes',
        'projects.create': async () => {
          throw new Error('disk is read only');
        },
      },
    });
    await screen.findByText('No projects yet');
    await user.click(screen.getAllByRole('button', { name: /New Project/ })[0]);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Browse/ }));
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/^Name/) as HTMLInputElement).value).toBe('hermes'),
    );

    await user.click(createButton(dialog));

    // No success toast, the dialog is still there, and the button is pressable again.
    await waitFor(() => expect(createButton(dialog).disabled).toBe(false));
    expect(toast.success).not.toHaveBeenCalledWith('Project created.');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('falls back to the empty state when the project list cannot be read', async () => {
    renderWithProviders(<ProjectsPage />, {
      bridge: {
        'projects.list': async () => {
          throw new Error('database locked');
        },
      },
    });

    expect(await screen.findByText('No projects yet')).toBeTruthy();
  });
});

describe('ProjectsPage WordPress projects', () => {
  it('opens the WordPress flow when the page is reached with ?new=wordpress', async () => {
    renderWithProviders(<ProjectsPage />, {
      route: '/projects?new=wordpress',
      path: '*',
      bridge: { 'deployWordPress.listSites': [] },
    });

    expect(
      await screen.findByRole('dialog', { name: 'New project from a WordPress site' }),
    ).toBeTruthy();
    expect(await screen.findByText(/No WordPress sites are connected yet/)).toBeTruthy();
  });

  it('offers an empty project or a WordPress site next to New Project', async () => {
    const { user } = renderWithProviders(<ProjectsPage />, {
      bridge: { 'deployWordPress.listSites': [] },
    });
    await screen.findByText('No projects yet');

    await user.click(screen.getByRole('button', { name: 'More kinds of project' }));
    await user.click(await screen.findByRole('menuitem', { name: /WordPress site/ }));
    expect(
      await screen.findByRole('dialog', { name: 'New project from a WordPress site' }),
    ).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'More kinds of project' }));
    await user.click(await screen.findByRole('menuitem', { name: /Empty project/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('New project')).toBeTruthy();
  });
});

describe('ProjectsPage GitHub auto-clone', () => {
  it('shows the clone preview when a GitHub link is typed in a new project', async () => {
    const { user } = renderWithProviders(<ProjectsPage />);
    await screen.findByText('No projects yet');
    await user.click(screen.getAllByRole('button', { name: /New Project/ })[0]);
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText(/^Folder/), 'C:\\code\\apollo');
    await user.type(within(dialog).getByLabelText(/Git repository/), 'github.com/me/my-app');

    expect(await within(dialog).findByText(/Will clone into/)).toBeTruthy();
  });

  it('creates the project at once and clones in the background, with progress on its card', async () => {
    const created = project({ id: 'p9', name: 'apollo', repoUrl: 'https://github.com/me/my-app' });
    let listed: Project[] = [];
    const { user, bridge } = renderWithProviders(
      <>
        <ProjectsPage />
        <LocationProbe />
      </>,
      {
        route: '/projects',
        path: 'projects',
        bridge: {
          'projects.list': async () => listed,
          'projects.pickFolder': async () => 'C:\\code\\apollo',
          'projects.create': async () => {
            listed = [created];
            return created;
          },
          'git.startClone': async () => ({
            ok: true,
            message: 'Cloning.',
            job: cloneJob({ projectId: 'p9', projectName: 'apollo' }),
          }),
        },
      },
    );
    await screen.findByText('No projects yet');
    await user.click(screen.getAllByRole('button', { name: /New Project/ })[0]);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Browse/ }));
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/^Name/) as HTMLInputElement).value).toBe('apollo'),
    );
    await user.type(within(dialog).getByLabelText(/Git repository/), 'github.com/me/my-app');
    await user.click(createButton(dialog));

    await waitFor(() =>
      expect(bridge.$fn('git.startClone')).toHaveBeenCalledWith({
        projectId: 'p9',
        repoUrl: 'https://github.com/me/my-app',
      }),
    );
    expect(bridge.$fn('projects.create')).toHaveBeenCalledWith(
      expect.objectContaining({ repoUrl: 'https://github.com/me/my-app' }),
    );
    // The dialog is gone and the user stays on Projects, where the new card shows the clone.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByRole('progressbar', { name: 'Cloning me/my-app' })).toHaveAttribute(
      'aria-valuenow',
      '40',
    );
    expect(screen.getByLabelText('Location')).toHaveTextContent(/^\/projects$/);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('holds Run back on a card until its clone is done, and follows the clone as it moves', async () => {
    useCloneJobsStore.getState().setJobs([cloneJob({ projectId: 'p1', percent: 64 })]);
    renderWithProviders(<ProjectsPage />, {
      bridge: { 'projects.list': [project({ id: 'p1' })] },
    });

    const bar = await screen.findByRole('progressbar', { name: 'Cloning me/my-app' });
    expect(bar).toHaveAttribute('aria-valuenow', '64');
    expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled();

    act(() =>
      useCloneJobsStore
        .getState()
        .setJobs([cloneJob({ projectId: 'p1', status: 'succeeded', percent: 100 })]),
    );
    expect(screen.getByRole('button', { name: 'Run' })).toBeEnabled();
  });

  it('keeps the project when the clone cannot start, and says why', async () => {
    const created = project({ id: 'p10', name: 'apollo' });
    const { user, bridge } = renderWithProviders(<ProjectsPage />, {
      route: '/projects',
      path: 'projects',
      bridge: {
        'projects.pickFolder': async () => 'C:\\code\\apollo',
        'git.startClone': async () => ({
          ok: false,
          message: 'That address cannot be cloned. Use a github.com/owner/repo link.',
        }),
        'projects.create': async () => created,
      },
    });
    await screen.findByText('No projects yet');
    await user.click(screen.getAllByRole('button', { name: /New Project/ })[0]);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Browse/ }));
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/^Folder/) as HTMLInputElement).value).toBe(
        'C:\\code\\apollo',
      ),
    );
    await user.type(within(dialog).getByLabelText(/Git repository/), 'github.com/me/my-app');
    await user.click(createButton(dialog));

    await waitFor(() => expect(bridge.$fn('git.startClone')).toHaveBeenCalled());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'That address cannot be cloned. Use a github.com/owner/repo link.',
      ),
    );
    expect(bridge.$fn('projects.create')).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('clones from a self-hosted GitLab under a plain name, once the server says it is one', async () => {
    const created = project({ id: 'p12', name: 'apollo' });
    const address = 'https://git.acme.dev/team/app';
    const { user, bridge } = renderWithProviders(<ProjectsPage />, {
      bridge: {
        'projects.pickFolder': async () => 'C:\\code\\apollo',
        'projects.create': async () => created,
        'gitlab.whereIs': async () => ({
          kind: 'gitlab',
          connected: false,
          repo: { kind: 'gitlab', baseUrl: 'https://git.acme.dev', path: 'team/app' },
        }),
        'git.startClone': async () => ({
          ok: true,
          message: 'Cloning.',
          job: cloneJob({ projectId: 'p12', host: 'gitlab', repoLabel: 'team/app' }),
        }),
      },
    });
    await screen.findByText('No projects yet');
    await user.click(screen.getAllByRole('button', { name: /New Project/ })[0]);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Browse/ }));
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/^Name/) as HTMLInputElement).value).toBe('apollo'),
    );
    await user.type(within(dialog).getByLabelText(/Git repository/), address);
    expect(await within(dialog).findByText(/Will clone into/)).toBeTruthy();
    await user.click(createButton(dialog));

    await waitFor(() =>
      expect(bridge.$fn('git.startClone')).toHaveBeenCalledWith({
        projectId: 'p12',
        repoUrl: address,
      }),
    );
  });

  it('just creates a project that has no GitHub address', async () => {
    const created = project({ id: 'p11', name: 'apollo' });
    const { user, bridge } = renderWithProviders(<ProjectsPage />, {
      bridge: {
        'projects.pickFolder': async () => 'C:\\code\\apollo',
        'projects.create': async () => created,
      },
    });
    await screen.findByText('No projects yet');
    await user.click(screen.getAllByRole('button', { name: /New Project/ })[0]);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Browse/ }));
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/^Name/) as HTMLInputElement).value).toBe('apollo'),
    );
    await user.click(createButton(dialog));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Project created.'));
    expect(() => bridge.$fn('git.startClone')).toThrow();
  });
});

/** A box on screen: where an item's top-left corner sits, and how big it is. */
interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

describe('ProjectsPage drag to reorder', () => {
  afterEach(() => {
    // A finished drag swallows the next click for 300 ms. Use that up here, so it cannot eat the
    // first click of whichever test runs after this one.
    window.dispatchEvent(new MouseEvent('click'));
    localStorage.removeItem('runova.projects.view');
    vi.restoreAllMocks();
  });

  /**
   * Jsdom has no layout, so each card or row reads its box from `boxAt`, by the place it sits in
   * the page. The drag works out where everything is from those boxes.
   */
  function mockLayout(boxAt: (index: number) => Box): void {
    const boxOf = (element: HTMLElement): Box => {
      const index = Array.from(element.parentElement?.children ?? []).indexOf(element);
      return index < 0 ? { left: 0, top: 0, width: 0, height: 0 } : boxAt(index);
    };
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return boxOf(this).left;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return boxOf(this).top;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return boxOf(this).width;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return boxOf(this).height;
    });
  }

  function itemOf(container: HTMLElement, id: string): HTMLElement {
    const item = container.querySelector<HTMLElement>(`[data-reorder-id="${id}"]`);
    if (!item) throw new Error(`No item for ${id}`);
    return item;
  }

  function gripOf(container: HTMLElement, id: string): HTMLElement {
    const grip = itemOf(container, id).querySelector<HTMLElement>('[data-drag-grip]');
    if (!grip) throw new Error(`${id} has no drag grip`);
    return grip;
  }

  function orderOf(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll<HTMLElement>('[data-reorder-id]'), (item) =>
      String(item.dataset.reorderId),
    );
  }

  it('moves a row when its grip is dragged, and saves the order it lands in', async () => {
    const projects = [
      project(),
      project({ id: 'p2', name: 'Hermes' }),
      project({ id: 'p3', name: 'Zeus' }),
    ];
    // Rows stack 60px tall, all with the same left edge and width.
    mockLayout((index) => ({ left: 0, top: index * 60, width: 300, height: 60 }));
    const { container, user, bridge } = renderWithProviders(<ProjectsPage />, {
      bridge: {
        'projects.list': projects,
        'projects.reorder': (ids: string[]) => ids.map((id) => projects.find((p) => p.id === id)),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'List view' }));

    const grip = gripOf(container, 'p1');
    fireEvent.pointerDown(grip, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(grip, { clientX: 0, clientY: 130, pointerId: 1 });
    fireEvent.pointerUp(grip, { pointerId: 1 });

    await waitFor(() =>
      expect(bridge.$fn('projects.reorder')).toHaveBeenCalledWith(['p2', 'p3', 'p1']),
    );
    expect(orderOf(container)).toEqual(['p2', 'p3', 'p1']);
  });

  it('moves a card across the grid and saves the order it lands in', async () => {
    const projects = [
      project(),
      project({ id: 'p2', name: 'Hermes' }),
      project({ id: 'p3', name: 'Zeus' }),
    ];
    // Two columns of cards, 300px apart across and 200px down. The grid is the default view.
    mockLayout((index) => ({
      left: (index % 2) * 300,
      top: Math.floor(index / 2) * 200,
      width: 280,
      height: 180,
    }));
    const { container, bridge } = renderWithProviders(<ProjectsPage />, {
      bridge: {
        'projects.list': projects,
        'projects.reorder': (ids: string[]) => ids.map((id) => projects.find((p) => p.id === id)),
      },
    });
    await screen.findByRole('button', { name: 'Apollo' });

    const grip = gripOf(container, 'p1');
    fireEvent.pointerDown(grip, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(grip, { clientX: 300, clientY: 0, pointerId: 1 });
    // Hermes steps back into the cell Apollo is being held over.
    expect(itemOf(container, 'p2').style.transform).toBe('translate(-300px)');
    fireEvent.pointerUp(grip, { pointerId: 1 });

    await waitFor(() =>
      expect(bridge.$fn('projects.reorder')).toHaveBeenCalledWith(['p2', 'p1', 'p3']),
    );
    expect(orderOf(container)).toEqual(['p2', 'p1', 'p3']);
  });

  it('keeps a drag inside its pin group, with the pinned projects still saved first', async () => {
    const projects = [
      project({ pinned: true }),
      project({ id: 'p2', name: 'Hermes', pinned: true }),
      project({ id: 'p3', name: 'Zeus' }),
      project({ id: 'p4', name: 'Athena' }),
    ];
    mockLayout((index) => ({
      left: (index % 2) * 300,
      top: Math.floor(index / 2) * 200,
      width: 280,
      height: 180,
    }));
    const { container, bridge } = renderWithProviders(<ProjectsPage />, {
      bridge: {
        'projects.list': projects,
        'projects.reorder': (ids: string[]) => ids.map((id) => projects.find((p) => p.id === id)),
      },
    });
    await screen.findByRole('button', { name: 'Apollo' });

    // Hermes is the second pinned card, so one cell left puts it first in the pinned group.
    const grip = gripOf(container, 'p2');
    fireEvent.pointerDown(grip, { button: 0, clientX: 300, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(grip, { clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerUp(grip, { pointerId: 1 });

    await waitFor(() =>
      expect(bridge.$fn('projects.reorder')).toHaveBeenCalledWith(['p2', 'p1', 'p3', 'p4']),
    );
    expect(orderOf(container)).toEqual(['p2', 'p1', 'p3', 'p4']);
  });
});

/** Shows where the page navigated to, since the test router has no other pages. */
function LocationProbe(): React.JSX.Element {
  const location = useLocation();
  return <output aria-label="Location">{location.pathname + location.search}</output>;
}

describe('ProjectsPage Run on a project with no run command', () => {
  function renderEmpty() {
    return renderWithProviders(
      <>
        <ProjectsPage />
        <LocationProbe />
      </>,
      { bridge: { 'projects.list': [project({ runCommands: [] })] } },
    );
  }

  it('opens the project on the AI helper, so Run leads to a run command', async () => {
    const { user } = renderEmpty();
    await screen.findByRole('button', { name: 'Apollo' });

    await user.click(screen.getByRole('button', { name: 'Run' }));

    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Location' })).toHaveTextContent(
        '/projects/p1?createRun=ai',
      ),
    );
  });

  it('says in the Run tooltip that an AI agent can create one', async () => {
    const { user } = renderEmpty();
    await screen.findByRole('button', { name: 'Apollo' });

    await user.hover(screen.getByRole('button', { name: 'Run' }));

    expect((await screen.findAllByText(/create one with AI/))[0]).toBeTruthy();
  });
});

describe('ProjectsPage disk use', () => {
  const GB = 1024 ** 3;

  function renderList(projects: Project[], bridge: Record<string, unknown> = {}) {
    return renderWithProviders(
      <>
        <ProjectsPage />
        <LocationProbe />
      </>,
      { bridge: { 'projects.list': projects, ...bridge } },
    );
  }

  function know(projectId: string, totalBytes: number, reclaimableBytes: number) {
    useProjectCleanupStore.setState({
      summaries: { [projectId]: { scannedAt: Date.now(), totalBytes, reclaimableBytes } },
    });
  }

  it('offers to check the size of a project nobody has measured yet', async () => {
    renderList([project()]);
    expect(
      await screen.findByRole('button', { name: /check how much space this project uses/i }),
    ).toBeInTheDocument();
  });

  it('shows what a measured project uses and how much of it could be freed', async () => {
    know('p1', 3.1 * GB, 1.2 * GB);
    renderList([project()]);
    expect(await screen.findByText('3.10 GB')).toBeInTheDocument();
    expect(screen.getByText('1.20 GB to free')).toBeInTheDocument();
  });

  it('opens the project on its Cleanup tab from the chip, not on its overview', async () => {
    know('p1', 3.1 * GB, 1.2 * GB);
    const { user } = renderList([project()]);
    await user.click(await screen.findByRole('button', { name: /this project uses 3\.10 GB/i }));
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Location' })).toHaveTextContent(
        '/projects/p1?tab=cleanup',
      ),
    );
  });

  it('shows the same chip on a row in the list view', async () => {
    know('p1', 3.1 * GB, 1.2 * GB);
    const { user } = renderList([project()]);
    await screen.findByText('3.10 GB');
    await user.click(screen.getByRole('button', { name: 'List view' }));
    expect(await screen.findByText('3.10 GB')).toBeInTheDocument();
    expect(screen.getByText('1.20 GB to free')).toBeInTheDocument();
  });

  it('checks the sizes of the projects on screen together, and leaves archived ones out', async () => {
    const scan = vi.fn(async (projectId: string) => ({
      projectId,
      scannedAt: Date.now(),
      studio: [],
      locations: [],
    }));
    const { user } = renderList(
      [
        project({ id: 'p1', name: 'Apollo' }),
        project({ id: 'p2', name: 'Borealis' }),
        project({ id: 'p3', name: 'Cassini', archived: true }),
      ],
      { 'projectCleanup.scan': scan },
    );
    await user.click(await screen.findByRole('button', { name: /check sizes/i }));
    await waitFor(() => expect(scan).toHaveBeenCalledTimes(2));
    expect(scan.mock.calls.map((call) => call[0])).toEqual(['p1', 'p2']);
  });

  it('forgets the sizes of projects that are no longer in the list', async () => {
    useProjectCleanupStore.setState({
      summaries: {
        p1: { scannedAt: Date.now(), totalBytes: GB, reclaimableBytes: 0 },
        gone: { scannedAt: Date.now(), totalBytes: 9 * GB, reclaimableBytes: GB },
      },
    });
    renderList([project()]);
    await screen.findByRole('button', { name: 'Apollo' });
    await waitFor(() =>
      expect(Object.keys(useProjectCleanupStore.getState().summaries)).toEqual(['p1']),
    );
  });

  it('keeps every size while the list is still loading', async () => {
    know('p1', 3.1 * GB, 1.2 * GB);
    renderWithProviders(<ProjectsPage />, {
      bridge: { 'projects.list': () => new Promise(() => undefined) },
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(Object.keys(useProjectCleanupStore.getState().summaries)).toEqual(['p1']);
  });
});

describe('ProjectsPage section jumps', () => {
  function renderWithProbe() {
    return renderWithProviders(
      <>
        <ProjectsPage />
        <LocationProbe />
      </>,
      { bridge: { 'projects.list': [project()] } },
    );
  }

  function location(): HTMLElement {
    return screen.getByRole('status', { name: 'Location' });
  }

  it('opens the project right on its Terminal section', async () => {
    const { user } = renderWithProbe();
    await screen.findByRole('button', { name: 'Apollo' });

    await user.click(screen.getByRole('button', { name: 'Open the Terminal section' }));

    await waitFor(() => expect(location()).toHaveTextContent('/projects/p1?tab=terminal'));
  });

  it('opens any section from the jump menu', async () => {
    const { user } = renderWithProbe();
    await screen.findByRole('button', { name: 'Apollo' });

    await user.click(screen.getByRole('button', { name: 'Jump to a section' }));
    const menu = await screen.findByRole('menu');
    await user.click(within(menu).getByRole('menuitem', { name: 'Docker' }));

    await waitFor(() => expect(location()).toHaveTextContent('/projects/p1?tab=docker'));
  });

  it('leaves out the sections this project does not have', async () => {
    const { user } = renderWithProbe();
    await screen.findByRole('button', { name: 'Apollo' });

    await user.click(screen.getByRole('button', { name: 'Jump to a section' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Overview' })).toBeTruthy();
    expect(within(menu).queryByRole('menuitem', { name: 'WordPress' })).toBeNull();
    // diffray is not installed behind this bridge.
    expect(within(menu).queryByRole('menuitem', { name: 'Review' })).toBeNull();
  });
});

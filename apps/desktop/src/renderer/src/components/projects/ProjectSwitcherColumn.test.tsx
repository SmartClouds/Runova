import type { Project } from '@runova/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { useProjectColumnStore } from '@/stores/projectColumnStore';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { ProjectSwitcherColumn } from './ProjectSwitcherColumn';

function project(id: string, name: string, overrides: Partial<Project> = {}): Project {
  return {
    id,
    name,
    folderPath: `C:\\code\\${id}`,
    description: '',
    tags: [],
    agentType: 'claude-code',
    notes: '',
    runCommands: [],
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

const PROJECTS = [
  project('a', 'Apollo'),
  project('b', 'Borealis', { pinned: true }),
  project('c', 'Cosmos'),
  project('d', 'Dusty', { archived: true }),
  project('w', 'Wordy', { wordpress: { siteId: 's1' } as never }),
];

function Where(): React.JSX.Element {
  const location = useLocation();
  return <output aria-label="Address">{`${location.pathname}${location.search}`}</output>;
}

function renderColumn(route: string, projects: Project[] = PROJECTS) {
  // The probe sits outside the project route, so it still reports an address the column leaves.
  return renderWithProviders(
    <>
      <Routes>
        <Route path="projects/:projectId" element={<ProjectSwitcherColumn />} />
        <Route path="*" element={null} />
      </Routes>
      <Where />
    </>,
    { route, bridge: { 'projects.list': projects, 'tools.detectAll': [] } },
  );
}

function column(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Switch project' });
}

function address(): string {
  return screen.getByRole('status', { name: 'Address' }).textContent ?? '';
}

async function rowNames(): Promise<string[]> {
  await within(column()).findByRole('button', { name: /Apollo/ });
  return within(column())
    .getAllByRole('button')
    .map((button) => button.getAttribute('data-project-name'))
    .filter((name): name is string => name !== null);
}

describe('ProjectSwitcherColumn', () => {
  beforeEach(() => {
    localStorage.clear();
    useProjectColumnStore.setState({ folded: false });
  });

  it('lists pinned projects first and leaves archived ones out', async () => {
    renderColumn('/projects/a');
    expect(await rowNames()).toEqual(['Borealis', 'Apollo', 'Cosmos', 'Wordy']);
  });

  it('still lists the archived project that is open', async () => {
    renderColumn('/projects/d');
    expect(await rowNames()).toContain('Dusty');
  });

  it('marks the open project', async () => {
    renderColumn('/projects/c?tab=git');
    const current = await within(column()).findByRole('button', { name: /Cosmos/ });
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(within(column()).getByRole('button', { name: /Apollo/ })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('opens another project on the same section', async () => {
    const { user } = renderColumn('/projects/a?tab=git');
    await user.click(await within(column()).findByRole('button', { name: /Cosmos/ }));
    expect(address()).toBe('/projects/c?tab=git');
  });

  it('opens Overview when the other project has no such section', async () => {
    const { user } = renderColumn('/projects/w?tab=wordpress');
    await user.click(await within(column()).findByRole('button', { name: /Apollo/ }));
    expect(address()).toBe('/projects/a');
  });

  it('filters the list as you type', async () => {
    const { user } = renderColumn('/projects/a');
    await rowNames();
    await user.type(within(column()).getByRole('searchbox', { name: 'Find a project' }), 'cos');
    await waitFor(() =>
      expect(within(column()).queryByRole('button', { name: /Apollo/ })).toBeNull(),
    );
    expect(within(column()).getByRole('button', { name: /Cosmos/ })).toBeTruthy();
  });

  it('says so when nothing matches', async () => {
    const { user } = renderColumn('/projects/a');
    await rowNames();
    await user.type(within(column()).getByRole('searchbox', { name: 'Find a project' }), 'zzz');
    expect(await within(column()).findByText('No matching project')).toBeTruthy();
  });

  it('folds down to icons and remembers it', async () => {
    const { user } = renderColumn('/projects/a');
    await rowNames();
    await user.click(within(column()).getByRole('button', { name: 'Fold the project list' }));
    expect(useProjectColumnStore.getState().folded).toBe(true);
    expect(within(column()).queryByRole('searchbox')).toBeNull();
    // The rows stay, named for screen readers, so a folded column still switches projects.
    await user.click(within(column()).getByRole('button', { name: /Cosmos/ }));
    expect(address()).toBe('/projects/c');
    await user.click(within(column()).getByRole('button', { name: 'Open the project list' }));
    expect(useProjectColumnStore.getState().folded).toBe(false);
  });

  it('opens the list and its search from the folded search button', async () => {
    useProjectColumnStore.setState({ folded: true });
    const { user } = renderColumn('/projects/a');
    await rowNames();
    await user.click(within(column()).getByRole('button', { name: 'Find a project' }));
    expect(useProjectColumnStore.getState().folded).toBe(false);
    expect(within(column()).getByRole('searchbox', { name: 'Find a project' })).toHaveFocus();
  });

  it('goes back to every project', async () => {
    const { user } = renderColumn('/projects/a?tab=git');
    await rowNames();
    await user.click(within(column()).getByRole('button', { name: 'All projects' }));
    expect(address()).toBe('/projects');
  });

  it('steps to the next and previous project with Ctrl+Alt and the arrows', async () => {
    renderColumn('/projects/a?tab=git');
    await rowNames();
    // The order is Borealis, Apollo, Cosmos, Wordy.
    fireEvent.keyDown(window, { code: 'ArrowDown', key: 'ArrowDown', ctrlKey: true, altKey: true });
    expect(address()).toBe('/projects/c?tab=git');
    fireEvent.keyDown(window, { code: 'ArrowUp', key: 'ArrowUp', ctrlKey: true, altKey: true });
    fireEvent.keyDown(window, { code: 'ArrowUp', key: 'ArrowUp', ctrlKey: true, altKey: true });
    expect(address()).toBe('/projects/b?tab=git');
    // The ends do not wrap round.
    fireEvent.keyDown(window, { code: 'ArrowUp', key: 'ArrowUp', ctrlKey: true, altKey: true });
    expect(address()).toBe('/projects/b?tab=git');
  });
});

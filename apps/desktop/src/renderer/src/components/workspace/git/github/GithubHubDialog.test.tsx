import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { GithubHubDialog, type GithubHubTab } from './GithubHubDialog';
import { notification, ok, overview, pipelines, project, prStatus } from './testing/fixtures';

/**
 * The GitHub view as a whole: the header, the rail of sections with their counts, moving between
 * sections, and what it says when there is nothing it can read. Each section's own content is
 * covered by its own test.
 */

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}));

const openExternal = vi.fn();
const onOpenChange = vi.fn();
const onRetry = vi.fn();
const overviewRead = vi.fn();

function renderDialog(
  options: { initialTab?: GithubHubTab; pipelineState?: ReturnType<typeof pipelines> } = {},
) {
  const pipelineState = options.pipelineState ?? pipelines();
  const result = renderWithProviders(
    <GithubHubDialog
      project={project}
      open
      onOpenChange={onOpenChange}
      initialTab={options.initialTab ?? 'overview'}
      status={prStatus()}
      loading={false}
      fetching={false}
      onRetry={onRetry}
      pipelines={pipelineState}
      onNewBranch={vi.fn()}
    />,
    {
      bridge: {
        'github.overview': overviewRead,
        'github.pullRequests': ok([]),
        'github.issues': ok([]),
        'github.releases': ok([]),
        'git.githubNotifications': {
          ok: true,
          cliAvailable: true,
          authenticated: true,
          notifications: [
            notification({ id: '1' }),
            notification({ id: '2', repo: 'acme/app' }),
            notification({ id: '3', repo: 'other/repo' }),
          ],
        },
        'shell.openExternal': openExternal,
        'settings.get': { reviewCommands: [] },
      },
    },
  );
  return { ...result, pipelineState };
}

beforeEach(() => {
  vi.clearAllMocks();
  overviewRead.mockResolvedValue(ok(overview));
});

describe('GithubHubDialog', () => {
  it('is a dialog named GitHub that shows the repository it is about', async () => {
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'GitHub' });
    expect(within(dialog).getByText('acme/app', { selector: 'header *' })).toBeInTheDocument();
    expect(await within(dialog).findByText('Public')).toBeInTheDocument();
  });

  it('lists every section in a rail, with the counts that need a look', async () => {
    renderDialog();
    const rail = await screen.findByRole('tablist', { name: 'GitHub sections' });
    const tabs = within(rail).getAllByRole('tab');
    expect(tabs.map((tab) => tab.getAttribute('data-value'))).toEqual([
      'overview',
      'pullRequests',
      'issues',
      'actions',
      'releases',
      'notifications',
    ]);
    expect(rail).toHaveAttribute('aria-orientation', 'vertical');
    await waitFor(() =>
      expect(within(rail).getByRole('tab', { name: /Pull requests/ })).toHaveTextContent('3'),
    );
    expect(within(rail).getByRole('tab', { name: /Issues/ })).toHaveTextContent('12');
    // Only this repository's unread notifications count.
    await waitFor(() =>
      expect(within(rail).getByRole('tab', { name: /Notifications/ })).toHaveTextContent('2'),
    );
    expect(within(rail).getByRole('tab', { name: /Actions/ })).toHaveAccessibleName(/failing/i);
  });

  it('opens on the section it was asked for', async () => {
    renderDialog({ initialTab: 'releases' });
    expect(await screen.findByRole('tab', { name: /Releases/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it("shows the panel's pipelines under Actions, failures first", async () => {
    renderDialog({ initialTab: 'actions' });
    const nav = await screen.findByRole('navigation', { name: 'Pipelines' });
    const names = within(nav)
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(names[0]).toContain('CD');
    expect(names[1]).toContain('Nightly');
  });

  it('moves between sections with the arrow keys', async () => {
    const { user } = renderDialog();
    const overviewTab = await screen.findByRole('tab', { name: /Overview/ });
    overviewTab.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('tab', { name: /Pull requests/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('opens the repository on GitHub from the header', async () => {
    const { user } = renderDialog();
    await user.click(await screen.findByRole('button', { name: 'Open acme/app on GitHub' }));
    expect(openExternal).toHaveBeenCalledWith('https://github.com/acme/app');
  });

  it('refreshes everything it shows from the header', async () => {
    const { user, pipelineState } = renderDialog();
    await screen.findByText('Agents that ship');
    await user.click(screen.getByRole('button', { name: 'Refresh from GitHub' }));
    expect(onRetry).toHaveBeenCalled();
    expect(pipelineState.refresh).toHaveBeenCalled();
    await waitFor(() => expect(overviewRead).toHaveBeenCalledTimes(2));
  });

  it('asks for the GitHub CLI when it is not installed', async () => {
    overviewRead.mockResolvedValue({
      ok: false,
      cliAvailable: false,
      authenticated: false,
      onGithub: true,
      error: 'GitHub CLI (gh) is not installed.',
    });
    renderDialog();
    expect(await screen.findByRole('button', { name: 'GitHub CLI' })).toBeInTheDocument();
  });

  it('asks to sign in when gh is signed out', async () => {
    overviewRead.mockResolvedValue({
      ok: false,
      cliAvailable: true,
      authenticated: false,
      onGithub: true,
      error: 'Not signed in',
    });
    renderDialog();
    expect(await screen.findByRole('button', { name: 'gh auth login' })).toBeInTheDocument();
  });

  it('says so when the project is not on GitHub', async () => {
    overviewRead.mockResolvedValue({
      ok: false,
      cliAvailable: true,
      authenticated: true,
      onGithub: false,
      error: 'not on GitHub',
    });
    renderDialog();
    expect(await screen.findByText('Not on GitHub')).toBeInTheDocument();
  });

  it('offers a retry when GitHub fails', async () => {
    overviewRead.mockResolvedValueOnce({
      ok: false,
      cliAvailable: true,
      authenticated: true,
      onGithub: true,
      error: 'HTTP 502: Bad Gateway',
    });
    const { user } = renderDialog();
    expect(await screen.findByText('HTTP 502: Bad Gateway')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Try again/ }));
    expect(await screen.findByText('Agents that ship')).toBeInTheDocument();
  });
});

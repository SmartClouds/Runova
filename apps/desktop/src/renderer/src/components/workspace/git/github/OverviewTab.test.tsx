import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { OverviewTab } from './OverviewTab';
import { ok, openPr, overview, pipelines, project, prStatus, reviewItem } from './testing/fixtures';

/**
 * The first thing the GitHub view shows: the repository at a glance, and a door into each of the
 * other sections from the part of it that matters.
 */

const onNavigate = vi.fn();
const openExternal = vi.fn();

function renderOverview(
  options: {
    data?: typeof overview;
    status?: ReturnType<typeof prStatus>;
    reviews?: ReturnType<typeof reviewItem>[];
  } = {},
) {
  return renderWithProviders(
    <OverviewTab
      project={project}
      status={options.status ?? prStatus()}
      pipelines={pipelines()}
      onNavigate={onNavigate}
    />,
    {
      bridge: {
        'github.overview': ok(options.data ?? overview),
        'github.reviewRequests': ok(options.reviews ?? []),
        'shell.openExternal': openExternal,
      },
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('OverviewTab', () => {
  it('describes the repository: name, description, topics, licence and homepage', async () => {
    const { user } = renderOverview();
    expect(await screen.findByRole('heading', { name: 'acme/app' })).toBeInTheDocument();
    expect(screen.getByText('Agents that ship')).toBeInTheDocument();
    expect(screen.getByText('electron')).toBeInTheDocument();
    expect(screen.getByText('agents')).toBeInTheDocument();
    expect(screen.getByText('MIT')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'acme.dev' }));
    expect(openExternal).toHaveBeenCalledWith('https://acme.dev');
  });

  it('shows the counts, shortened, and the open ones lead to their section', async () => {
    const { user } = renderOverview();
    const stats = await screen.findByRole('list', { name: 'Repository stats' });
    expect(within(stats).getByText('1.2k')).toBeInTheDocument();
    expect(within(stats).getByText('Stars')).toBeInTheDocument();
    expect(within(stats).getByText('56')).toBeInTheDocument();
    await user.click(within(stats).getByRole('button', { name: /12 open issues/ }));
    expect(onNavigate).toHaveBeenCalledWith('issues');
    await user.click(within(stats).getByRole('button', { name: /3 open pull requests/ }));
    expect(onNavigate).toHaveBeenCalledWith('pullRequests');
  });

  it('draws the languages as one bar, with what is left over as Other', async () => {
    renderOverview();
    const languages = await screen.findByRole('list', { name: 'Languages' });
    expect(within(languages).getByText('TypeScript')).toBeInTheDocument();
    expect(within(languages).getByText('70%')).toBeInTheDocument();
    expect(within(languages).getByText('Other')).toBeInTheDocument();
    expect(within(languages).getByText('5%')).toBeInTheDocument();
  });

  it('leads to the review requests waiting on the user', async () => {
    const { user } = renderOverview({
      reviews: [
        reviewItem(),
        reviewItem({ number: 22, title: 'Speed up the search', author: 'omar' }),
      ],
    });
    const card = await screen.findByRole('region', { name: 'Waiting for your review' });
    expect(within(card).getByText('Add the login page')).toBeInTheDocument();
    expect(within(card).getByText('Speed up the search')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: /Review them/ }));
    expect(onNavigate).toHaveBeenCalledWith('reviews');
  });

  it('says nothing about reviews when none are waiting', async () => {
    renderOverview();
    await screen.findByRole('heading', { name: 'acme/app' });
    expect(
      screen.queryByRole('region', { name: 'Waiting for your review' }),
    ).not.toBeInTheDocument();
  });

  it("leads from the branch's pull request to the Pull requests section", async () => {
    const { user } = renderOverview();
    const card = await screen.findByRole('region', { name: 'This branch' });
    expect(within(card).getByText(openPr.title)).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: /Open the pull request/ }));
    expect(onNavigate).toHaveBeenCalledWith('pullRequests');
  });

  it('offers to open a pull request when the branch has none', async () => {
    const { user } = renderOverview({ status: prStatus(null) });
    const card = await screen.findByRole('region', { name: 'This branch' });
    expect(within(card).getByText(/No pull request yet/)).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: /Create a pull request/ }));
    expect(onNavigate).toHaveBeenCalledWith('pullRequests');
  });

  it('waits for the branch status rather than saying there is no pull request', async () => {
    renderWithProviders(
      <OverviewTab
        project={project}
        status={undefined}
        pipelines={pipelines()}
        onNavigate={onNavigate}
      />,
      { bridge: { 'github.overview': ok(overview) } },
    );
    const card = await screen.findByRole('region', { name: 'This branch' });
    expect(within(card).queryByText(/No pull request yet/)).toBeNull();
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('sums up the pipelines, failures first, and leads to Actions', async () => {
    const { user } = renderOverview();
    const card = await screen.findByRole('region', { name: 'Pipelines' });
    const names = within(card)
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(names[0]).toContain('CD');
    expect(within(card).getByText('1 failing')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: /See all pipelines/ }));
    expect(onNavigate).toHaveBeenCalledWith('actions');
  });

  it('shows the latest release and the top contributors', async () => {
    const { user } = renderOverview();
    const release = await screen.findByRole('region', { name: 'Latest release' });
    expect(within(release).getByText('v4.6.0')).toBeInTheDocument();
    await user.click(within(release).getByRole('button', { name: /See all releases/ }));
    expect(onNavigate).toHaveBeenCalledWith('releases');

    const people = screen.getByRole('list', { name: 'Top contributors' });
    expect(within(people).getByLabelText('ada, 120 commits')).toHaveTextContent('AD');
  });

  it('keeps quiet about what an empty repository does not have', async () => {
    renderOverview({
      data: {
        ...overview,
        description: null,
        homepageUrl: null,
        license: null,
        topics: [],
        languages: [],
        latestRelease: null,
        contributors: [],
      },
    });
    await screen.findByRole('heading', { name: 'acme/app' });
    expect(screen.queryByRole('list', { name: 'Languages' })).not.toBeInTheDocument();
    expect(screen.getByText('No releases yet')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Top contributors' })).not.toBeInTheDocument();
  });

  it('marks a private, archived fork as such', async () => {
    renderOverview({ data: { ...overview, isPrivate: true, isArchived: true, isFork: true } });
    await screen.findByRole('heading', { name: 'acme/app' });
    expect(screen.getByText('Private')).toBeInTheDocument();
    expect(screen.getByText('Archived')).toBeInTheDocument();
    expect(screen.getByText('Fork')).toBeInTheDocument();
  });

  it('ignores a language colour that is not a colour', async () => {
    renderOverview({
      data: {
        ...overview,
        languages: [{ name: 'Weird', color: 'red;background:url(x)', percent: 100 }],
      },
    });
    const languages = await screen.findByRole('list', { name: 'Languages' });
    const swatch = within(languages).getByTestId('language-swatch-Weird');
    expect(swatch.getAttribute('style') ?? '').not.toContain('url');
  });
});

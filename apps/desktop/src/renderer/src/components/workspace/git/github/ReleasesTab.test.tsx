import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { ReleasesTab } from './ReleasesTab';
import { ok, project, releaseDetails, releaseItem } from './testing/fixtures';

/** Releases in the GitHub view: every release on the left, the picked one's notes and assets. */

const list = vi.fn();
const read = vi.fn();
const openExternal = vi.fn();

function renderTab() {
  return renderWithProviders(<ReleasesTab project={project} />, {
    bridge: {
      'github.releases': list,
      'github.release': read,
      'shell.openExternal': openExternal,
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  list.mockResolvedValue(
    ok([
      releaseItem(),
      releaseItem({
        name: 'v4.7.0-beta.1',
        tagName: 'v4.7.0-beta.1',
        isLatest: false,
        isPrerelease: true,
      }),
      releaseItem({ name: 'Next', tagName: 'v5.0.0', isLatest: false, isDraft: true }),
    ]),
  );
  read.mockImplementation(async ({ tagName }: { tagName: string }) =>
    ok(
      tagName === 'v4.6.0'
        ? releaseDetails()
        : releaseDetails({ name: tagName, tagName, body: '', assets: [] }),
    ),
  );
});

describe('ReleasesTab', () => {
  it('lists releases with what kind each one is', async () => {
    renderTab();
    const nav = await screen.findByRole('navigation', { name: 'Releases' });
    const items = within(nav).getAllByRole('button');
    expect(items).toHaveLength(3);
    expect(within(items[0]).getByText('Latest')).toBeInTheDocument();
    expect(within(items[1]).getByText('Pre-release')).toBeInTheDocument();
    expect(within(items[2]).getByText('Draft')).toBeInTheDocument();
  });

  it('opens on the first release, with its notes and assets', async () => {
    const { user } = renderTab();
    expect(await screen.findByRole('heading', { name: 'Changes' })).toBeInTheDocument();
    expect(screen.getByText('Faster start')).toBeInTheDocument();
    const assets = screen.getByRole('list', { name: 'Assets' });
    expect(within(assets).getByText('Runova-Setup.exe')).toBeInTheDocument();
    expect(within(assets).getByText('5.0 MB')).toBeInTheDocument();
    expect(within(assets).getByText(/321 downloads/)).toBeInTheDocument();
    await user.click(within(assets).getByRole('button', { name: /Download Runova-Setup.exe/ }));
    expect(openExternal).toHaveBeenCalledWith(
      'https://github.com/acme/app/releases/download/v4.6.0/Runova-Setup.exe',
    );
    expect(read).toHaveBeenCalledWith({ projectId: 'p1', tagName: 'v4.6.0' });
  });

  it('switches to another release and says when it has no notes', async () => {
    const { user } = renderTab();
    const nav = await screen.findByRole('navigation', { name: 'Releases' });
    await user.click(within(nav).getByRole('button', { name: /v4.7.0-beta.1/ }));
    await waitFor(() =>
      expect(read).toHaveBeenCalledWith({ projectId: 'p1', tagName: 'v4.7.0-beta.1' }),
    );
    expect(await screen.findByText('No release notes')).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: /v4.7.0-beta.1/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('opens a release on GitHub', async () => {
    const { user } = renderTab();
    await screen.findByRole('heading', { name: 'Changes' });
    await user.click(screen.getByRole('button', { name: 'Open Winter on GitHub' }));
    expect(openExternal).toHaveBeenCalledWith('https://github.com/acme/app/releases/tag/v4.6.0');
  });

  it('says when there are no releases', async () => {
    list.mockResolvedValue(ok([]));
    renderTab();
    expect(await screen.findByText('No releases yet')).toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
  });
});

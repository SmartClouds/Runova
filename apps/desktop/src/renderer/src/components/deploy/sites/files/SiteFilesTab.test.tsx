import { FakeSiteFiles } from '@shared/deploy/testing/fakeSiteFiles';
import type {
  DeploySiteFilePreviewInput,
  DeploySiteFilesExpectInput,
  DeploySiteFileUnexpectInput,
  JobInfo,
  SiteFileChangeInfo,
} from '@shared/deploySiteFilesTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { SERVER, signedIn } from '../../security/testing/fixtures';

/**
 * A website's Files tab (T032): the status against the release, Check now with its progress, the
 * changes in their lists with new scripts in red, a file's preview with its diff, Open in Files,
 * and marking files as expected with a reason, for Admins only, with loading, empty and error states.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { SiteFilesTab } = await import('./SiteFilesTab');

function Address(): React.JSX.Element {
  const location = useLocation();
  return <span data-testid="address">{`${location.pathname}${location.search}`}</span>;
}

const change = (patch: Partial<SiteFileChangeInfo> & { path: string }): SiteFileChangeInfo => ({
  source: 'disk',
  kind: 'added',
  script: false,
  linkOutside: false,
  ...patch,
});

const SHELL = change({ path: 'files/wp-content/uploads/x.php', script: true, size: 31 });
const PHOTO = change({ path: 'files/wp-content/uploads/cat.jpg', size: 2048 });
const INDEX = change({ path: 'files/index.php', kind: 'changed', script: true, size: 40 });
const ROBOTS = change({ path: 'files/robots.txt', kind: 'deleted' });
const IN_CONTAINER = change({
  source: 'container',
  path: '/usr/share/nginx/html/up.sh',
  container: 'shop-web-1',
  script: true,
});

let jobs = 0;
function fake(changes: SiteFileChangeInfo[] = [SHELL, PHOTO, INDEX, ROBOTS]): FakeSiteFiles {
  const files = new FakeSiteFiles({
    now: () => Date.now(),
    userName: () => 'maria',
    startJob: (kind, title, options) => {
      jobs += 1;
      return {
        id: `job-${jobs}`,
        kind,
        title,
        state: 'running',
        resource: options.resource,
      } as JobInfo;
    },
  });
  files.report('shop', changes);
  return files;
}

function bridge(files: FakeSiteFiles, roles: string[]) {
  return {
    'deploy.access': async () => signedIn(roles),
    'deploySiteFiles.status': vi.fn(async ({ siteId }: { siteId: string }) =>
      structuredClone(files.status(siteId)),
    ),
    'deploySiteFiles.check': vi.fn(async ({ siteId }: { siteId: string }) => files.check(siteId)),
    'deploySiteFiles.preview': vi.fn(
      async ({ serverId: _, ...request }: DeploySiteFilePreviewInput) => files.preview(request),
    ),
    'deploySiteFiles.expect': vi.fn(
      async ({ serverId: _, ...request }: DeploySiteFilesExpectInput) =>
        structuredClone(files.expect(request)),
    ),
    'deploySiteFiles.unexpect': vi.fn(
      async ({ siteId, expectationId }: DeploySiteFileUnexpectInput) =>
        structuredClone(files.removeExpectation(siteId, expectationId)),
    ),
  };
}

function renderTab(
  options: { roles?: string[]; files?: FakeSiteFiles; bridge?: Record<string, unknown> } = {},
) {
  const files = options.files ?? fake();
  const view = renderWithProviders(
    <>
      <SiteFilesTab server={SERVER} siteId="shop" />
      <Address />
    </>,
    {
      route: '/deploy?server=srv-1&view=websites',
      bridge: { ...bridge(files, options.roles ?? ['owner']), ...options.bridge },
    },
  );
  return { ...view, files };
}

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
});

describe('SiteFilesTab', () => {
  it('says the site matches its release when nothing changed', async () => {
    renderTab({ files: fake([]) });

    expect(await screen.findByText(/Matches release 3/)).toBeVisible();
    expect(screen.getByText('No file changed since the release.')).toBeVisible();
  });

  it('lists the changes in their groups with new scripts first and in red', async () => {
    renderTab();

    expect(await screen.findByText('4 files changed since release 3')).toBeVisible();
    const added = screen.getByRole('list', { name: 'Added' });
    const rows = within(added).getAllByRole('listitem');
    expect(rows.map((row) => row.getAttribute('data-path'))).toEqual([SHELL.path, PHOTO.path]);
    expect(rows[0]).toHaveAttribute('data-script', 'true');
    expect(within(rows[0]).getByText('New script')).toBeVisible();
    expect(
      within(screen.getByRole('list', { name: 'Changed' })).getByText(INDEX.path),
    ).toBeVisible();
    expect(
      within(screen.getByRole('list', { name: 'Deleted' })).getByText(ROBOTS.path),
    ).toBeVisible();
  });

  it('names the container a change was found in', async () => {
    renderTab({ files: fake([IN_CONTAINER]) });

    const row = await screen.findByText(IN_CONTAINER.path);
    expect(row.closest('li')).toHaveTextContent('In container shop-web-1');
  });

  it('says when the release has no manifest and when no app serves the site', async () => {
    const files = fake([]);
    files.report('shop', [], { hasManifest: false, coverage: 'containersOnly' });
    const { unmount } = renderTab({ files });

    expect(await screen.findByText(/No manifest for this release/)).toBeVisible();
    unmount();

    files.report('shop', [], { coverage: 'none', release: undefined, app: undefined });
    renderTab({ files });
    expect(await screen.findByText(/not served by an app Runova deployed/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Check now/ })).toBeNull();
  });

  it('starts a check and shows its progress until it is done', async () => {
    const files = fake([]);
    const { user, bridge: calls } = renderTab({ files });

    await user.click(await screen.findByRole('button', { name: /Check now/ }));
    files.report('shop', [], { running: { phase: 'Disk', done: 3, total: 10 } });

    expect(calls.$fn('deploySiteFiles.check')).toHaveBeenCalledWith({
      serverId: 'srv-1',
      siteId: 'shop',
    });
    expect(
      await screen.findByRole('progressbar', { name: 'Checking the files' }, { timeout: 5000 }),
    ).toBeVisible();

    files.report('shop', [SHELL], { checkedAtUnixMs: Date.now() });
    expect(
      await screen.findByText('1 file changed since release 3', {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(screen.queryByRole('progressbar', { name: 'Checking the files' })).toBeNull();
  });

  it('lets a Viewer read but not check, preview or mark', async () => {
    renderTab({ roles: ['viewer'] });

    expect(await screen.findByText(SHELL.path)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Check now/ })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Show/ })).toBeNull();
  });

  it('lets an Operator check but not preview or mark', async () => {
    renderTab({ roles: ['operator'] });

    expect(await screen.findByRole('button', { name: /Check now/ })).toBeEnabled();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Show/ })).toBeNull();
  });

  it('marks the picked files as expected only with a reason, then lists the reason', async () => {
    const { user, bridge: calls } = renderTab();

    await user.click(await screen.findByRole('checkbox', { name: `Pick ${PHOTO.path}` }));
    await user.click(screen.getByRole('checkbox', { name: `Pick ${ROBOTS.path}` }));
    await user.click(screen.getByRole('button', { name: 'This is expected (2)' }));
    const dialog = screen.getByRole('dialog', { name: 'Mark 2 files as expected' });
    await user.click(within(dialog).getByRole('button', { name: 'Mark as expected' }));

    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Say why these files are expected.',
    );

    await user.type(
      within(dialog).getByRole('textbox', { name: 'Why are they expected?' }),
      'Customer photos.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Mark as expected' }));

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(calls.$fn('deploySiteFiles.expect')).toHaveBeenCalledWith({
      serverId: 'srv-1',
      siteId: 'shop',
      items: [
        { source: 'disk', path: PHOTO.path, folder: false },
        { source: 'disk', path: ROBOTS.path, folder: false },
      ],
      reason: 'Customer photos.',
    });
    // Once: the first press, without a reason, never reached the server.
    expect(calls.$fn('deploySiteFiles.expect')).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(PHOTO.path, { selector: '[data-path] *' })).toBeNull();
    const expected = screen.getByRole('list', { name: 'Expected' });
    expect(within(expected).getAllByText('Customer photos.')).toHaveLength(2);
    expect(toast.success).toHaveBeenCalledWith('Marked 2 paths as expected.');
  });

  it('marks the folders when asked, and a new script in them still shows', async () => {
    const { user, bridge: calls } = renderTab();

    await user.click(await screen.findByRole('checkbox', { name: `Pick ${PHOTO.path}` }));
    await user.click(screen.getByRole('button', { name: 'This is expected (1)' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: /anything new in its folder/ }));
    await user.type(within(dialog).getByRole('textbox'), 'Uploads');
    await user.click(within(dialog).getByRole('button', { name: 'Mark as expected' }));

    await waitFor(() => expect(calls.$fn('deploySiteFiles.expect')).toHaveBeenCalled());
    expect(calls.$fn('deploySiteFiles.expect')).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [{ source: 'disk', path: 'files/wp-content/uploads', folder: true }],
      }),
    );
    expect(await screen.findByText(SHELL.path)).toBeVisible();
  });

  it('lets an expected path show again', async () => {
    const files = fake();
    files.expect({
      siteId: 'shop',
      items: [{ source: 'disk', path: PHOTO.path, folder: false }],
      reason: 'Photo',
    });
    const { user, bridge: calls } = renderTab({ files });

    const expected = await screen.findByRole('list', { name: 'Expected' });
    await user.click(
      within(expected).getByRole('button', { name: `Stop expecting ${PHOTO.path}` }),
    );

    await waitFor(() => expect(calls.$fn('deploySiteFiles.unexpect')).toHaveBeenCalled());
    expect(screen.queryByRole('list', { name: 'Expected' })).toBeNull();
  });

  it('shows a changed file as a diff against the release, as text', async () => {
    const files = fake();
    files.previews.set(`shop:${INDEX.path}`, {
      path: INDEX.path,
      size: 60,
      binary: false,
      truncated: false,
      text: "<?php echo 'shop';\n<script>alert(1)</script>\n",
      original: "<?php echo 'shop';\n",
      originalKept: true,
    });
    const { user } = renderTab({ files });

    await user.click(await screen.findByRole('button', { name: `Show ${INDEX.path}` }));
    const dialog = await screen.findByRole('dialog', { name: INDEX.path });

    expect(await within(dialog).findByText('<script>alert(1)</script>')).toBeVisible();
    expect(dialog.querySelector('script')).toBeNull();
    expect(
      within(dialog).getByText('<script>alert(1)</script>').closest('[data-kind]'),
    ).toHaveAttribute('data-kind', 'added');
  });

  it('says a file is binary or cut, and shows a problem', async () => {
    const files = fake();
    files.previews.set(`shop:${SHELL.path}`, {
      path: SHELL.path,
      size: 200_000,
      binary: false,
      truncated: true,
      text: 'a'.repeat(10),
      originalKept: false,
    });
    files.previews.set(`shop:${PHOTO.path}`, {
      path: PHOTO.path,
      size: 2048,
      binary: true,
      truncated: false,
      originalKept: false,
    });
    const { user } = renderTab({ files });

    await user.click(await screen.findByRole('button', { name: `Show ${SHELL.path}` }));
    expect(await screen.findByText(/Only the first 64 KB/)).toBeVisible();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: `Show ${PHOTO.path}` }));
    expect(await screen.findByText(/binary/)).toBeVisible();
  });

  it('opens a container file in Files', async () => {
    const { user } = renderTab({ files: fake([IN_CONTAINER]) });

    await user.click(
      await screen.findByRole('button', { name: `Open ${IN_CONTAINER.path} in Files` }),
    );

    expect(screen.getByTestId('address')).toHaveTextContent(
      '/deploy?server=srv-1&view=files&source=container&target=shop-web-1&path=%2Fusr%2Fshare%2Fnginx%2Fhtml',
    );
  });

  it('opens a disk file in Files on its release folder', async () => {
    const { user } = renderTab();

    await user.click(await screen.findByRole('button', { name: `Open ${SHELL.path} in Files` }));

    expect(screen.getByTestId('address')).toHaveTextContent(
      `path=${encodeURIComponent('/var/lib/runova/stacks/0a1b/revisions/3/files/wp-content/uploads')}`,
    );
  });

  it('says what went wrong reading the check', async () => {
    renderTab({
      bridge: {
        'deploySiteFiles.status': vi.fn(async () => {
          throw new Error('There is no such website.');
        }),
      },
    });

    expect(await screen.findByText(/There is no such website/)).toBeVisible();
    expect(screen.getByRole('button', { name: /Try again/ })).toBeVisible();
  });
});

import type { EnvFileSummary, ProjectEnvironment } from '@shared/apiTypes';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../test/renderer/renderWithProviders';
import { project } from '../../health/testing/fixtures';

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));
vi.mock('@/components/editor/MonacoEditor', () => ({
  MonacoEditor: ({ value }: { value: string }) => <pre>{value}</pre>,
}));
vi.mock('@/components/editor/MonacoDiffEditor', () => ({
  MonacoDiffEditor: () => <div />,
}));

const { toast } = await import('sonner');
const { EnvironmentsTab } = await import('./EnvironmentsTab');
const { useConfirmStore } = await import('@/stores/confirmStore');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

/** The Environments tab's file rows: how much history each file has, and the way into it. */

function envFile(overrides: Partial<EnvFileSummary>): EnvFileSummary {
  return {
    id: 'f1',
    fileName: '.env.production',
    keyCount: 3,
    origin: 'edited',
    updatedAt: Date.now(),
    versionCount: 0,
    ...overrides,
  };
}

const environment: ProjectEnvironment = {
  id: 'e1',
  projectId: 'p1',
  name: 'Production',
  kind: 'production',
  order: 0,
  files: [
    envFile({ id: 'f1', fileName: '.env.production', versionCount: 3 }),
    envFile({ id: 'f2', fileName: '.env', versionCount: 1 }),
    envFile({ id: 'f3', fileName: '.env.local', versionCount: 0 }),
  ],
  otherFiles: [],
  credentials: [],
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

function row(fileName: string): HTMLElement {
  const name = screen.getByText(fileName, { selector: 'p' });
  const item = name.closest('li');
  if (!item) throw new Error(`No row for ${fileName}`);
  return item;
}

function renderTab(bridge: Record<string, unknown> = {}) {
  return renderWithProviders(<EnvironmentsTab project={project({ id: 'p1' })} />, {
    bridge: {
      'environments.list': [environment],
      'environments.fileHistory': [],
      'environments.readFile': () => Promise.resolve('A=1\n'),
      ...bridge,
    },
  });
}

describe('EnvironmentsTab file history', () => {
  it('says how many earlier versions each file keeps', async () => {
    renderTab();

    await screen.findByText('.env.production', { selector: 'p' });
    expect(row('.env.production')).toHaveTextContent('3 earlier versions');
    expect(row('.env')).toHaveTextContent('1 earlier version');
    expect(row('.env')).not.toHaveTextContent('versions');
    expect(row('.env.local')).not.toHaveTextContent('earlier');
  });

  it("opens a file's history from its row", async () => {
    const { user, bridge } = renderTab();
    await screen.findByText('.env.production', { selector: 'p' });

    await user.click(within(row('.env')).getByRole('button', { name: 'History' }));

    expect(await screen.findByRole('dialog', { name: 'History of .env' })).toBeInTheDocument();
    await waitFor(() =>
      expect(bridge.$fn('environments.fileHistory')).toHaveBeenCalledWith('e1', 'f2'),
    );
  });

  it('asks to unlock the vault first when it is locked', async () => {
    const { user } = renderTab({ 'ssh.vaultStatus': { hasPasskey: true, unlocked: false } });
    await screen.findByText('.env.production', { selector: 'p' });

    await user.click(within(row('.env.production')).getByRole('button', { name: 'History' }));

    expect(await screen.findByRole('dialog')).not.toHaveAccessibleName(/^History of/);
  });
});

describe('EnvironmentsTab linked files', () => {
  const linkedEnvironment: ProjectEnvironment = {
    ...environment,
    files: [
      envFile({
        id: 'f1',
        fileName: '.env.production',
        origin: 'fileChanged',
        link: { path: 'apps/api/.env.prod', state: 'watching' },
      }),
      envFile({ id: 'f2', fileName: '.env', link: { path: '.env', state: 'missing' } }),
      envFile({
        id: 'f3',
        fileName: '.env.local',
        link: { path: '.env.local', state: 'waitingForUnlock' },
      }),
      envFile({ id: 'f4', fileName: '.env.test' }),
    ],
  };

  function renderLinked(bridge: Record<string, unknown> = {}) {
    return renderTab({ 'environments.list': [linkedEnvironment], ...bridge });
  }

  it('shows which project file each linked copy follows, and how that is going', async () => {
    renderLinked();
    await screen.findByText('.env.production', { selector: 'p' });

    expect(row('.env.production')).toHaveTextContent('apps/api/.env.prod');
    expect(row('.env.production')).toHaveTextContent('Watching for changes');
    expect(row('.env.production')).toHaveTextContent('updated from the file');
    expect(row('.env')).toHaveTextContent('File not found, showing the last saved copy');
    expect(row('.env.local')).toHaveTextContent('Locked, unlock to pick up changes');
    expect(within(row('.env.local')).getByRole('button', { name: 'Unlock' })).toBeInTheDocument();
    expect(row('.env.test')).not.toHaveTextContent('Watching');
  });

  it('offers a link on unlinked rows, and drops the folder write on linked ones', async () => {
    renderLinked();
    await screen.findByText('.env.production', { selector: 'p' });

    expect(
      within(row('.env.test')).getByRole('button', { name: 'Link to a project file' }),
    ).toBeInTheDocument();
    expect(
      within(row('.env.test')).getByRole('button', { name: /to the project folder/ }),
    ).toBeInTheDocument();
    // A linked copy already writes its file on every save.
    expect(
      within(row('.env.production')).queryByRole('button', { name: /to the project folder/ }),
    ).toBeNull();
    expect(
      within(row('.env.production')).queryByRole('button', { name: 'Link to a project file' }),
    ).toBeNull();
  });

  it('opens the link dialog from an unlinked row', async () => {
    const { user } = renderLinked({ 'environments.scanFolder': [] });
    await screen.findByText('.env.test', { selector: 'p' });

    await user.click(
      within(row('.env.test')).getByRole('button', { name: 'Link to a project file' }),
    );

    expect(
      await screen.findByRole('dialog', { name: 'Link .env.test to a project file' }),
    ).toBeInTheDocument();
  });

  it('asks to confirm a link that came from another computer, starting on its file', async () => {
    const synced: ProjectEnvironment = {
      ...environment,
      files: [
        envFile({
          id: 'f9',
          fileName: '.env.shared',
          link: { path: 'config/.env.shared', state: 'needsConfirmation' },
        }),
      ],
    };
    const { user } = renderTab({
      'environments.list': [synced],
      'environments.scanFolder': [],
      'environments.inspectLinkFile': {
        path: 'config/.env.shared',
        keyCount: 1,
        sameAsSaved: true,
      },
    });
    await screen.findByText('.env.shared', { selector: 'p' });
    expect(row('.env.shared')).toHaveTextContent('Not followed here until you confirm it');

    await user.click(within(row('.env.shared')).getByRole('button', { name: 'Review link' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Link .env.shared to a project file',
    });
    expect(within(dialog).getByRole('radio', { name: /config\/\.env\.shared/ })).toBeChecked();
  });

  it('unlinks and shows the file in its folder from the link menu', async () => {
    const { user, bridge } = renderLinked();
    await screen.findByText('.env.production', { selector: 'p' });

    await user.click(within(row('.env.production')).getByRole('button', { name: 'Linked file' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Show in folder' }));
    expect(bridge.$fn('explorer.revealInOs')).toHaveBeenCalledWith(
      'p1',
      String.raw`C:\work\storefront\apps\api\.env.prod`,
    );

    await user.click(within(row('.env.production')).getByRole('button', { name: 'Linked file' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Unlink' }));
    await waitFor(() =>
      expect(bridge.$fn('environments.unlinkFile')).toHaveBeenCalledWith('e1', 'f1'),
    );
  });

  it("names the link button in the app's tooltip, not a native title", async () => {
    const { user } = renderLinked();
    await screen.findByText('.env.production', { selector: 'p' });
    expect(row('.env.production').querySelector('[title]')).toBeNull();

    await user.hover(within(row('.env.production')).getByRole('button', { name: 'Linked file' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Linked file');
  });

  // Apart from the button's, since Radix holds other tooltips back while jsdom's pointer, which
  // has no position, still counts as on its way to the first bubble.
  it("shows the linked file's full path in the app's tooltip", async () => {
    const { user } = renderLinked();
    await screen.findByText('.env.production', { selector: 'p' });

    await user.hover(within(row('.env.production')).getByText('apps/api/.env.prod'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      String.raw`C:\work\storefront\apps\api\.env.prod`,
    );
  });

  it("opens the linked file in a tab of the project's workspace from the link menu", async () => {
    const openFile = vi.spyOn(useWorkspaceStore.getState(), 'openFile');
    const { user } = renderLinked();
    await screen.findByText('.env.production', { selector: 'p' });

    await user.click(within(row('.env.production')).getByRole('button', { name: 'Linked file' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Open file' }));

    expect(openFile).toHaveBeenCalledWith('p1', String.raw`C:\work\storefront\apps\api\.env.prod`, {
      pin: true,
    });
    openFile.mockRestore();
  });

  it('refetches when a linked file changes this project on disk', async () => {
    const { bridge } = renderLinked();
    await screen.findByText('.env.production', { selector: 'p' });
    const list = bridge.$fn('environments.list');
    const before = list.mock.calls.length;

    bridge.$emit('environments.onChanged', { projectId: 'other' });
    bridge.$emit('environments.onChanged', { projectId: 'p1' });

    await waitFor(() => expect(list.mock.calls.length).toBe(before + 1));
  });

  it('lights up a row its file just changed, then lets it go even when the list comes again', async () => {
    const before = envFile({ id: 'f1', origin: 'linked', updatedAt: 1_000 });
    const after = envFile({ id: 'f1', origin: 'fileChanged', updatedAt: 2_000, keyCount: 4 });
    const list = vi
      .fn()
      .mockResolvedValueOnce([{ ...environment, files: [before] }])
      .mockResolvedValue([{ ...environment, files: [after] }]);
    const { bridge } = renderTab({ 'environments.list': list });
    await screen.findByText('.env.production', { selector: 'p' });
    expect(row('.env.production')).not.toHaveClass('bg-primary/15');

    bridge.$emit('environments.onChanged', { projectId: 'p1' });
    await waitFor(() => expect(row('.env.production')).toHaveClass('bg-primary/15'));
    // A second refetch while it is lit, which used to keep the highlight on for good.
    bridge.$emit('environments.onChanged', { projectId: 'p1' });
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3));

    await waitFor(() => expect(row('.env.production')).not.toHaveClass('bg-primary/15'), {
      timeout: 5_000,
    });
  });
});

describe('EnvironmentsTab other files', () => {
  const withKeystore: ProjectEnvironment = {
    ...environment,
    otherFiles: [
      { id: 'o1', fileName: 'upload.jks', size: 2048, updatedAt: Date.now() },
      { id: 'o2', fileName: 'google-services.json', size: 812, updatedAt: Date.now() },
    ],
  };

  const section = () => screen.findByRole('region', { name: 'Other files' });

  function renderFiles(bridge: Record<string, unknown> = {}) {
    return renderTab({ 'environments.list': [withKeystore], ...bridge });
  }

  it('lists keystores and the like apart from the env files, saying what each one is', async () => {
    renderFiles();
    const other = await section();
    expect(within(other).getByText('upload.jks')).toBeInTheDocument();
    expect(row('upload.jks')).toHaveTextContent('Keystore');
    expect(row('upload.jks')).toHaveTextContent('2.00 KB');
    expect(row('google-services.json')).toHaveTextContent('Config file');

    const env = screen.getByRole('region', { name: 'Env files' });
    expect(within(env).getAllByRole('listitem')).toHaveLength(3);
    expect(within(env).queryByText('upload.jks')).not.toBeInTheDocument();
  });

  it('says that deploys leave them alone and that they stay on this computer', async () => {
    renderFiles();
    expect(await section()).toHaveTextContent(/Deploys never use them/);
    expect(await section()).toHaveTextContent(/don't sync/);
  });

  it('adds picked files, and says which ones were left out and why', async () => {
    const { user, bridge } = renderTab({
      'environments.addOtherFiles': {
        environment: withKeystore,
        added: 2,
        errors: ['huge.zip is larger than 5 MB.'],
      },
    });
    await user.click(within(await section()).getByRole('button', { name: 'Add files' }));
    await waitFor(() =>
      expect(bridge.$fn('environments.addOtherFiles')).toHaveBeenCalledWith('e1'),
    );
    expect(toast.success).toHaveBeenCalledWith('2 files saved.');
    expect(toast.error).toHaveBeenCalledWith('huge.zip is larger than 5 MB.');
    // Once for the first load and once more to show what was added.
    await waitFor(() => expect(bridge.$fn('environments.list')).toHaveBeenCalledTimes(2));
  });

  it('says nothing when the file dialog is cancelled', async () => {
    vi.mocked(toast.success).mockClear();
    const pick = vi.fn().mockResolvedValue(null);
    const { user } = renderTab({ 'environments.addOtherFiles': pick });
    await user.click(within(await section()).getByRole('button', { name: 'Add files' }));
    await waitFor(() => expect(pick).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('takes files dropped on it, and ignores dragged text', async () => {
    const { bridge } = renderFiles({
      'shell.pathForFile': (file: File) => `/picked/${file.name}`,
      'environments.addOtherFilePaths': { environment: withKeystore, added: 1, errors: [] },
    });
    const zone = await section();
    fireEvent.dragEnter(zone, { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(within(zone).queryByText('Drop to add')).not.toBeInTheDocument();

    const dataTransfer = { types: ['Files'], files: [new File(['x'], 'release.p12')] };
    fireEvent.dragEnter(zone, { dataTransfer });
    expect(within(zone).getByText('Drop to add')).toBeInTheDocument();
    fireEvent.drop(zone, { dataTransfer });
    await waitFor(() =>
      expect(bridge.$fn('environments.addOtherFilePaths')).toHaveBeenCalledWith('e1', [
        '/picked/release.p12',
      ]),
    );
    expect(within(zone).queryByText('Drop to add')).not.toBeInTheDocument();
  });

  it('saves a copy and warns when git would pick it up', async () => {
    const { user, bridge } = renderFiles({
      'environments.saveOtherFileCopy': { path: '/work/upload.jks', notIgnored: true },
    });
    await section();
    await user.click(within(row('upload.jks')).getByRole('button', { name: 'Save a copy' }));
    await waitFor(() =>
      expect(bridge.$fn('environments.saveOtherFileCopy')).toHaveBeenCalledWith('e1', 'o1'),
    );
    expect(toast.success).toHaveBeenCalledWith('Copied upload.jks to /work/upload.jks.');
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('not in .gitignore'));
  });

  it('replaces one with a newer file', async () => {
    const { user, bridge } = renderFiles({ 'environments.replaceOtherFile': withKeystore });
    await section();
    await user.click(within(row('upload.jks')).getByRole('button', { name: /^Replace/ }));
    await waitFor(() =>
      expect(bridge.$fn('environments.replaceOtherFile')).toHaveBeenCalledWith('e1', 'o1'),
    );
    expect(toast.success).toHaveBeenCalledWith('upload.jks replaced.');
  });

  it('asks before deleting one, since there is no history to bring it back from', async () => {
    const removed = vi.fn().mockResolvedValue(undefined);
    const { user } = renderFiles({ 'environments.removeOtherFile': removed });
    await section();
    await user.click(within(row('upload.jks')).getByRole('button', { name: 'Delete' }));
    const question = useConfirmStore.getState();
    expect(question.description).toContain("can't be brought back");
    expect(removed).not.toHaveBeenCalled();
    question.resolve?.(true);
    await waitFor(() => expect(removed).toHaveBeenCalledWith('e1', 'o1'));
  });

  it('asks for the passkey before adding while the vault is locked', async () => {
    const pick = vi.fn();
    const { user } = renderFiles({
      'environments.addOtherFiles': pick,
      'ssh.vaultStatus': { hasPasskey: true, unlocked: false },
    });
    await user.click(within(await section()).getByRole('button', { name: 'Add files' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(pick).not.toHaveBeenCalled();
  });
});

describe('EnvironmentsTab overview', () => {
  it('sums up each environment in the list and in the open one', async () => {
    const empty: ProjectEnvironment = {
      ...environment,
      id: 'e2',
      name: 'Staging',
      kind: 'staging',
      files: [],
    };
    const { user } = renderTab({
      'environments.list': [
        {
          ...environment,
          otherFiles: [{ id: 'o1', fileName: 'upload.jks', size: 1, updatedAt: 1 }],
        },
        empty,
      ],
    });
    const list = await screen.findByRole('navigation', { name: 'Environments' });
    const production = within(list).getByRole('button', { name: /Production/ });
    expect(production).toHaveTextContent('3 env files, 1 other file');
    expect(production).toHaveAttribute('aria-current', 'true');

    const staging = within(list).getByRole('button', { name: /Staging/ });
    expect(staging).toHaveTextContent('Empty');
    await user.click(staging);
    expect(staging).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('heading', { name: 'Staging' })).toBeInTheDocument();
  });

  it('gives each empty section one way to fill it', async () => {
    renderTab({ 'environments.list': [{ ...environment, files: [] }] });
    await screen.findByRole('region', { name: 'Env files' });
    for (const name of ['Add env file', 'Add files', 'Add credential']) {
      expect(screen.getAllByRole('button', { name })).toHaveLength(1);
    }
  });
});

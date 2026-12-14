import type { DeployServer } from '@shared/deployTypes';
import type {
  MailBridgeRequest,
  MailInstallEvent,
  MailInstallInput,
  MailServerView,
  MailUpdateEvent,
} from '@shared/mail/bridge';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialogHost } from '@/components/ConfirmDialog';
import { useMailInstall } from '@/components/mail/installStore';
import { panelQueries } from '@/components/mail/MailPanel';
import { renderWithProviders } from '../../../test/renderer/renderWithProviders';
import MailPage from './MailPage';

/**
 * Mail in the app (E161). How the panel behaves is tested in packages/mail-ui; what matters here is
 * getting to one, by installing or connecting, and that main is the only way to the server.
 */

const SERVER: MailServerView = {
  id: 'mail-1',
  name: 'mail.example.com',
  url: 'https://mail.example.com',
  serverId: 'web-1',
  email: 'sam@example.com',
  signedIn: true,
};
const WEB: DeployServer = {
  id: 'web-1',
  nickname: 'Web 1',
  host: '10.0.0.1',
  port: 22,
  username: 'root',
  core: {} as DeployServer['core'],
  enrolled: true,
};
const ME = {
  id: 'me',
  email: 'sam@example.com',
  displayName: 'Sam',
  role: 'owner',
  mustChangePassword: false,
  twoFactorEnabled: false,
  createdAt: 0,
};

function open({
  servers = [SERVER],
  saved = [WEB],
  answers = {},
  bridge = {},
  route = '/mail',
}: {
  servers?: MailServerView[];
  saved?: DeployServer[];
  answers?: Record<string, unknown>;
  bridge?: Record<string, unknown>;
  route?: string;
} = {}) {
  let list = servers;
  const heard: {
    install?: (event: MailInstallEvent) => void;
    update?: (event: MailUpdateEvent) => void;
    changed?: () => void;
  } = {};
  const request = vi.fn(async ({ path, method }: MailBridgeRequest) => {
    const key = `${method} ${path.replace('/api/v1', '').split('?')[0]}`;
    const given: unknown = { 'GET /me': ME, ...answers }[key];
    const answer = typeof given === 'function' ? given() : given;
    if (answer === undefined)
      return {
        status: 404,
        body: { type: 'https://runovahq.com/problems/not-found', detail: 'Not there.' },
      };
    return answer && typeof answer === 'object' && 'status' in answer && 'body' in answer
      ? answer
      : { status: 200, body: answer };
  });
  const view = renderWithProviders(
    <>
      <MailPage />
      <ConfirmDialogHost />
    </>,
    {
      route,
      path: 'mail/*',
      bridge: {
        'account.status': {
          state: 'signed-in',
          deviceId: 'd',
          sessionId: 1,
          account: { id: 1, email: 'sam@example.com', displayName: 'Sam' },
          rememberedOnDisk: true,
          needsSignIn: false,
        },
        'deploy.listServers': saved,
        'deploy.account': { stepUpUntilUnixMs: Date.now() + 600_000, twoFactorEnabled: false },
        'cloudflare.status': {
          configured: true,
          locked: false,
          accounts: [{ id: 'home', label: 'Home' }],
        },
        'cloudflare.listZones': [{ id: 'z', name: 'example.com' }],
        'mail.canInstall': async () => true,
        'mail.servers': async () => list,
        'mail.request': request,
        'mail.onInstall': (callback: typeof heard.install) => {
          heard.install = callback;
          return () => undefined;
        },
        'mail.onUpdate': (callback: typeof heard.update) => {
          heard.update = callback;
          return () => undefined;
        },
        'mail.onChanged': (callback: typeof heard.changed) => {
          heard.changed = callback;
          return () => undefined;
        },
        ...bridge,
      },
    },
  );
  return {
    ...view,
    request,
    heard,
    become: (next: MailServerView[]) => {
      list = next;
      act(() => heard.changed?.());
    },
  };
}

beforeEach(() => {
  useMailInstall.setState({ run: null });
  panelQueries.clear();
});

describe('installing', () => {
  it('asks for little, shows every step and opens the guide', async () => {
    let finish: (result: unknown) => void = () => undefined;
    const install = vi.fn(
      (_input: MailInstallInput) =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { user, heard, become } = open({ servers: [], bridge: { 'mail.install': install } });

    // Everything but the password is filled in already.
    await user.type(await screen.findByLabelText('Password'), 'a few words in a row');
    expect(
      await screen.findByText('The mail server gets the address mail.example.com.'),
    ).toBeVisible();
    expect(screen.getByLabelText('Email address')).toHaveValue('sam@example.com');
    await user.click(screen.getByRole('button', { name: 'Install' }));

    expect(await screen.findByText('Installing on Web 1')).toBeVisible();
    expect(install).toHaveBeenCalledWith({
      serverId: 'web-1',
      domain: 'example.com',
      displayName: 'Sam',
      email: 'sam@example.com',
      password: 'a few words in a row',
    });
    const tell = (step: string, state: string, detail: string | null = null) =>
      act(() => heard.install?.({ serverId: 'web-1', step, state, detail } as MailInstallEvent));
    tell('docker', 'done');
    tell('app', 'running');
    act(() =>
      heard.install?.({ serverId: 'other', step: 'app', state: 'failed', detail: 'Not mine' }),
    );
    const steps = within(screen.getByRole('list', { name: 'Install steps' }));
    expect(steps.getAllByRole('listitem')[0]).toHaveTextContent('Docker, done');
    expect(steps.getAllByRole('listitem')[1]).toHaveTextContent('in progress');
    expect(steps.getAllByRole('listitem')[2]).toHaveTextContent('waiting');
    expect(screen.queryByText('Not mine')).toBeNull();

    act(() => finish({ ok: true, server: SERVER, unfinished: true }));
    // The list may hear of it a moment later, and the guide still opens.
    become([SERVER]);
    expect(await screen.findByRole('heading', { name: 'Set up your mail server' })).toBeVisible();
    expect(await screen.findByRole('navigation', { name: 'Mail server' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Mail server mail.example.com' })).toBeVisible();
  });

  it('says where it stopped, and goes on from there', async () => {
    const install = vi
      .fn()
      .mockImplementationOnce(async () => ({
        ok: false,
        step: 'app',
        message: 'The disk is full.',
      }))
      .mockImplementationOnce(async () => ({
        ok: false,
        step: 'owner',
        field: 'password',
        message: 'Use at least 12 characters.',
      }));
    const { user } = open({ servers: [], bridge: { 'mail.install': install } });
    await user.type(await screen.findByLabelText('Password'), 'short');
    await user.click(await screen.findByRole('button', { name: 'Install' }));

    expect(await screen.findByText('It stopped on the way')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    // A field that is wrong brings the form back, with everything still in it.
    expect(await screen.findByRole('alert')).toHaveTextContent('Use at least 12 characters.');
    expect(screen.getByLabelText('Password')).toHaveValue('short');
    expect(install).toHaveBeenCalledTimes(2);
  });

  it('says what is missing before it can start', async () => {
    const first = open({ servers: [], saved: [] });
    expect(await screen.findByRole('button', { name: 'Add a server' })).toBeVisible();
    first.unmount();

    const { user } = open({
      servers: [],
      saved: [{ ...WEB, core: null, enrolled: false }],
      bridge: { 'cloudflare.status': { configured: false, locked: false, accounts: [] } },
    });
    expect(await screen.findByText(/Runova is not set up on Web 1 yet/)).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Connect Cloudflare' })).toBeVisible();
    await user.type(screen.getByLabelText('Password'), 'a few words in a row');
    expect(screen.getByRole('button', { name: 'Install' })).toBeDisabled();
  });
});

describe('connecting', () => {
  it('signs in with an address and a code, and opens the panel', async () => {
    const signIn = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, field: 'url', message: 'Nothing answers.' })
      .mockResolvedValueOnce({ ok: false, needsCode: true, message: 'A code.' })
      .mockResolvedValueOnce({ ok: false, field: 'code', message: 'That code is not right.' })
      .mockResolvedValueOnce({ ok: true, server: SERVER });
    const { user, become } = open({
      servers: [],
      bridge: { 'mail.signIn': signIn, 'mail.canInstall': async () => false },
    });

    await user.type(await screen.findByLabelText('Address of the mail server'), 'mail.example.com');
    await user.type(screen.getByLabelText('Email address'), 'sam@example.com');
    await user.type(screen.getByLabelText('Password'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing answers.');
    await user.click(screen.getByRole('button', { name: 'Connect' }));

    await user.type(await screen.findByLabelText('Code'), '111111');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not right.');
    await user.click(screen.getByRole('button', { name: 'Use a recovery code' }));
    await user.type(await screen.findByLabelText('Recovery code'), 'AAAA');
    become([SERVER]);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('navigation', { name: 'Mail server' })).toBeVisible();
    expect(signIn).toHaveBeenLastCalledWith({
      server: null,
      url: 'mail.example.com',
      email: 'sam@example.com',
      password: 'secret',
      recoveryCode: 'AAAA',
    });
  });

  it('asks again when the sign-in is over, and goes on after it', async () => {
    const signIn = vi.fn(async () => ({ ok: true, server: SERVER }));
    const { user, become } = open({
      servers: [{ ...SERVER, signedIn: false }],
      bridge: { 'mail.signIn': signIn },
    });
    expect(await screen.findByText('Sign in to mail.example.com')).toBeVisible();
    expect(screen.queryByLabelText('Address of the mail server')).toBeNull();
    expect(screen.getByLabelText('Email address')).toHaveValue('sam@example.com');
    await user.type(screen.getByLabelText('Password'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(signIn).toHaveBeenCalledWith(expect.objectContaining({ server: 'mail-1' }));
    become([SERVER]);
    expect(await screen.findByRole('navigation', { name: 'Mail server' })).toBeVisible();
  });
});

describe('the panel', () => {
  it('asks main for everything, with the server it is about', async () => {
    const { request, user } = open({ route: '/mail/mail-1/server' });
    await screen.findByRole('navigation', { name: 'Mail server' });
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith({
        server: 'mail-1',
        method: 'GET',
        path: '/api/v1/admin/update',
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Domains' }));
    expect(await screen.findByRole('heading', { name: 'Domains', level: 1 })).toBeVisible();
  });

  it('updates with one press and shows what it does', async () => {
    let finish: (result: unknown) => void = () => undefined;
    const update = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { user, heard } = open({
      route: '/mail/mail-1/server',
      bridge: { 'mail.update': update },
      answers: {
        'GET /admin/update': {
          current: '4.9.0',
          latest: '4.9.1',
          notes: null,
          isNewer: true,
          checkedAt: 1,
          problem: null,
          installedBy: 'runova',
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Update to 4.9.1' }));
    expect(await screen.findByText(/Making a backup/)).toBeVisible();
    expect(update).toHaveBeenCalledWith('mail-1');
    act(() => heard.update?.({ server: 'mail-1', step: 'back' }));
    expect(await screen.findByText(/Going back to the version before/)).toBeVisible();
    act(() => finish({ ok: false, message: 'The new version did not start.' }));
    expect(await screen.findByRole('button', { name: 'Update to 4.9.1' })).toBeEnabled();
  });

  it('says so when the server does not answer', async () => {
    let up = false;
    const { user } = open({
      answers: {
        'GET /me': () => (up ? ME : { status: 403, body: { type: 'x', detail: 'It is closed.' } }),
      },
    });
    expect(await screen.findByText('mail.example.com does not answer')).toBeVisible();
    up = true;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('navigation', { name: 'Mail server' })).toBeVisible();
  });

  it('sends somebody who only has a mailbox to the browser', async () => {
    const { user, bridge } = open({ answers: { 'GET /me': { ...ME, role: 'user' } } });
    await user.click(await screen.findByRole('button', { name: 'Open my mail' }));
    expect(bridge.shell.openExternal).toHaveBeenCalledWith('https://mail.example.com');
    expect(screen.queryByRole('navigation', { name: 'Mail server' })).toBeNull();
  });

  it('moves between servers and forgets one', async () => {
    const other = { ...SERVER, id: 'mail-2', name: 'post.other.org' };
    const remove = vi.fn(async () => undefined);
    const { user, become } = open({ servers: [SERVER, other], bridge: { 'mail.remove': remove } });
    await user.click(await screen.findByRole('button', { name: 'Mail server mail.example.com' }));
    await user.click(await screen.findByRole('menuitem', { name: 'post.other.org' }));
    await user.click(await screen.findByRole('button', { name: 'Mail server post.other.org' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Disconnect' }));
    const question = await screen.findByRole('dialog', { name: 'Disconnect post.other.org?' });
    await user.click(within(question).getByRole('button', { name: 'Disconnect' }));
    expect(remove).toHaveBeenCalledWith('mail-2');
    become([SERVER]);
    expect(
      await screen.findByRole('button', { name: 'Mail server mail.example.com' }),
    ).toBeVisible();
  });
});

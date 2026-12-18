import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GithubAccount } from '../../shared/apiTypes';
import { IPC } from '../../shared/ipcChannels';
import { invoke, loadIpc, useTempUserData } from '../../test/main/ipcHarness';

/** The publish dialog lists the account and its organizations, then asks for each one's picture. */

useTempUserData();

const ghApi = vi.hoisted(() => vi.fn());
vi.mock('../git/githubCli', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../git/githubCli')>()),
  isGhCliAvailable: async () => true,
  ghApi,
}));

// This brings the Studio service with it, a cold transform of hundreds of files that ran past the
// 20 s limit of a hook or test on the Mac runner. Loaded once here, at collection, the imports in
// the tests reuse the transformed files (see heavyImports.test.ts).
await import('./git');

describe('git:githubAvatar', () => {
  beforeEach(async () => {
    await loadIpc(
      () => import('./git'),
      (module) => module.registerGitHandlers(),
    );
    ghApi.mockImplementation(async (path: string) =>
      path === 'user'
        ? { login: 'octo', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' }
        : [{ login: 'acme', avatar_url: 'https://avatars.githubusercontent.com/u/2?v=4' }],
    );
  });

  it('serves the pictures of the accounts that were listed, and no others', async () => {
    // The reset between tests rebuilds the electron mock too, so take the one the handlers got.
    const { net } = await import('electron');
    const fetched: string[] = [];
    vi.mocked(net.fetch).mockImplementation(async (url) => {
      fetched.push(String(url));
      return new Response('png', { headers: { 'content-type': 'image/png' } });
    });

    const account = await invoke<GithubAccount>(IPC.git.githubAccount);
    expect(account.owners.map((one) => one.login)).toEqual(['octo', 'acme']);

    const inline = `data:image/png;base64,${Buffer.from('png').toString('base64')}`;
    expect(await invoke(IPC.git.githubAvatar, 'octo')).toBe(inline);
    expect(await invoke(IPC.git.githubAvatar, 'acme')).toBe(inline);
    expect(await invoke(IPC.git.githubAvatar, 'https://evil.example/x.png')).toBeNull();
    expect(fetched).toEqual([
      'https://avatars.githubusercontent.com/u/1?v=4&s=64',
      'https://avatars.githubusercontent.com/u/2?v=4&s=64',
    ]);
  });
});

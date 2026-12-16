import { describe, expect, it } from 'vitest';
import {
  browsableRepoUrl,
  cloneAddressHome,
  isClonableUrl,
  normalizeCloneUrl,
  stripRemoteCredentials,
} from './remoteUrl.js';

/**
 * A remote cloned with a token is stored verbatim, so anything that shows or opens
 * the address has to drop the credentials first. The link this builds is also the
 * one "Open on GitHub" hands to the OS browser, which is why an unrecognized scheme
 * is passed through rather than guessed at.
 */

describe('stripRemoteCredentials', () => {
  it('removes a user:token pair from an https remote', () => {
    expect(stripRemoteCredentials('https://user:ghp_secret@github.com/org/repo.git')).toBe(
      'https://github.com/org/repo.git',
    );
  });

  it('removes a bare username with no password', () => {
    expect(stripRemoteCredentials('https://user@github.com/org/repo.git')).toBe(
      'https://github.com/org/repo.git',
    );
  });

  it('removes credentials from an ssh:// remote and from other schemes', () => {
    expect(stripRemoteCredentials('ssh://git@github.com/org/repo.git')).toBe(
      'ssh://github.com/org/repo.git',
    );
    expect(stripRemoteCredentials('git+https://user:pw@example.com/org/repo')).toBe(
      'git+https://example.com/org/repo',
    );
  });

  it('leaves an address with no userinfo alone', () => {
    expect(stripRemoteCredentials('https://github.com/org/repo.git')).toBe(
      'https://github.com/org/repo.git',
    );
  });

  it('leaves the scp-style form alone, since it has no password field', () => {
    expect(stripRemoteCredentials('git@github.com:org/repo.git')).toBe(
      'git@github.com:org/repo.git',
    );
  });

  it('trims surrounding whitespace, which a copied remote often carries', () => {
    expect(stripRemoteCredentials('  https://user:pw@github.com/org/repo  ')).toBe(
      'https://github.com/org/repo',
    );
  });

  it('is not fooled by an @ that appears after the path starts', () => {
    // The userinfo part cannot contain a slash, so this @ belongs to the path.
    expect(stripRemoteCredentials('https://github.com/org/repo@v1')).toBe(
      'https://github.com/org/repo@v1',
    );
  });
});

describe('browsableRepoUrl', () => {
  it('turns an scp-style remote into an https link', () => {
    expect(browsableRepoUrl('git@github.com:me/my-app.git')).toBe('https://github.com/me/my-app');
    expect(browsableRepoUrl('git@github.com:me/my-app')).toBe('https://github.com/me/my-app');
  });

  it('handles an scp-style remote on an enterprise host with a nested group path', () => {
    expect(browsableRepoUrl('git@git.corp.example.com:team/group/repo.git')).toBe(
      'https://git.corp.example.com/team/group/repo',
    );
  });

  it('handles an ssh:// remote, with or without the user and the port', () => {
    expect(browsableRepoUrl('ssh://git@github.com/me/my-app.git')).toBe(
      'https://github.com/me/my-app',
    );
    expect(browsableRepoUrl('ssh://github.com/me/my-app')).toBe('https://github.com/me/my-app');
    expect(browsableRepoUrl('ssh://git@ssh.dev.azure.com:22/org/project/repo')).toBe(
      'https://ssh.dev.azure.com/org/project/repo',
    );
  });

  it('keeps a full https URL, minus the .git suffix and any credentials', () => {
    expect(browsableRepoUrl('https://github.com/me/my-app.git')).toBe(
      'https://github.com/me/my-app',
    );
    expect(browsableRepoUrl('https://user:ghp_secret@github.com/me/my-app.git')).toBe(
      'https://github.com/me/my-app',
    );
  });

  it('keeps a self-hosted https URL with a port and a subgroup path', () => {
    expect(browsableRepoUrl('https://gitlab.corp.example:8443/group/sub/repo.git')).toBe(
      'https://gitlab.corp.example:8443/group/sub/repo',
    );
  });

  it('adds https:// to a bare host/owner/repo someone copied from the address bar', () => {
    expect(browsableRepoUrl('github.com/me/my-app')).toBe('https://github.com/me/my-app');
    expect(browsableRepoUrl('github.com/me/my-app.git')).toBe('https://github.com/me/my-app');
  });

  it('leaves an address in some other scheme exactly as typed', () => {
    expect(browsableRepoUrl('http://github.com/me/my-app')).toBe('http://github.com/me/my-app');
    expect(browsableRepoUrl('file:///home/me/repos/my-app')).toBe('file:///home/me/repos/my-app');
  });

  it("returns '' for empty and whitespace-only input", () => {
    expect(browsableRepoUrl('')).toBe('');
    expect(browsableRepoUrl('   ')).toBe('');
    // A remote that is nothing but ".git" has no address left once the suffix goes.
    expect(browsableRepoUrl('.git')).toBe('');
  });

  it('never carries a credential into the link it produces', () => {
    const inputs = [
      'https://user:ghp_secret@github.com/me/my-app.git',
      'ssh://git@github.com/me/my-app.git',
      'git+https://user:pw@example.com/me/my-app',
    ];
    for (const input of inputs) {
      expect(browsableRepoUrl(input), input).not.toContain('ghp_secret');
      expect(browsableRepoUrl(input), input).not.toContain(':pw@');
    }
  });

  it('does not crash on malformed input, it just prefixes it', () => {
    // Nothing here parses as a remote, so the fallback treats it as a bare host path.
    expect(browsableRepoUrl('not a url at all')).toBe('https://not a url at all');
    expect(browsableRepoUrl('://')).toBe('https://://');
  });
});

describe('normalizeCloneUrl / isClonableUrl', () => {
  it('accepts https, bare, scp-style and ssh GitHub addresses', () => {
    expect(normalizeCloneUrl('https://github.com/me/my-app')).toBe('https://github.com/me/my-app');
    expect(normalizeCloneUrl('https://github.com/me/my-app.git')).toBe(
      'https://github.com/me/my-app',
    );
    expect(normalizeCloneUrl('github.com/me/my-app')).toBe('https://github.com/me/my-app');
    expect(normalizeCloneUrl('git@github.com:me/my-app.git')).toBe('https://github.com/me/my-app');
    expect(normalizeCloneUrl('ssh://git@github.com/me/my-app.git')).toBe(
      'https://github.com/me/my-app',
    );
    expect(isClonableUrl('github.com/me/my-app')).toBe(true);
  });

  it('keeps only owner/repo from a link deeper into the repo', () => {
    expect(normalizeCloneUrl('https://github.com/me/my-app/tree/main')).toBe(
      'https://github.com/me/my-app',
    );
    expect(normalizeCloneUrl('https://github.com/me/my-app/blob/main/src/index.ts')).toBe(
      'https://github.com/me/my-app',
    );
    expect(normalizeCloneUrl('github.com/me/my-app/pulls?q=is%3Aopen')).toBe(
      'https://github.com/me/my-app',
    );
    expect(normalizeCloneUrl('https://github.com/me/my-app#readme')).toBe(
      'https://github.com/me/my-app',
    );
    expect(normalizeCloneUrl('https://www.github.com/me/my-app')).toBe(
      'https://github.com/me/my-app',
    );
  });

  it('strips embedded credentials before normalizing', () => {
    expect(normalizeCloneUrl('https://user:ghp_secret@github.com/me/my-app.git')).toBe(
      'https://github.com/me/my-app',
    );
  });

  it('rejects local paths, file URLs and hosts the app knows nothing about', () => {
    for (const input of [
      '',
      '   ',
      'C:\\code\\app',
      '\\\\share\\repo',
      '/home/me/repo',
      '../repo',
      'file:///home/me/repo',
      'https://code.example/me/app',
      'git@code.example:me/app.git',
      'https://gitlab.com/only-group',
      'git@bitbucket.org:me/app.git',
      'https://github.com/only-owner',
      'github.com/only-owner/',
      'https://notgithub.com/me/app',
      'not a url at all',
    ]) {
      expect(normalizeCloneUrl(input), input).toBeNull();
      expect(isClonableUrl(input), input).toBe(false);
    }
  });
});

describe('cloning from GitLab', () => {
  const servers = [{ baseUrl: 'https://code.example:8443', sshHost: 'ssh.code.example' }];

  it('takes gitlab.com addresses without a connection, since a public project needs none', () => {
    expect(normalizeCloneUrl('https://gitlab.com/team/sub/app.git')).toBe(
      'https://gitlab.com/team/sub/app',
    );
    expect(normalizeCloneUrl('gitlab.com/team/app')).toBe('https://gitlab.com/team/app');
    expect(isClonableUrl('https://gitlab.com/team/app')).toBe(true);
  });

  it('drops what follows the project in a link copied from the browser', () => {
    expect(normalizeCloneUrl('https://gitlab.com/team/sub/app/-/tree/main/src')).toBe(
      'https://gitlab.com/team/sub/app',
    );
    expect(normalizeCloneUrl('https://gitlab.com/team/app/-/merge_requests/12#note_1')).toBe(
      'https://gitlab.com/team/app',
    );
    expect(normalizeCloneUrl('https://gitlab.com/team/app?ref_type=heads')).toBe(
      'https://gitlab.com/team/app',
    );
  });

  it('goes over https with the saved token for a connected server, however it was typed', () => {
    expect(normalizeCloneUrl('git@ssh.code.example:team/app.git', servers)).toBe(
      'https://code.example:8443/team/app',
    );
    expect(normalizeCloneUrl('code.example:8443/team/app', servers)).toBe(
      'https://code.example:8443/team/app',
    );
    expect(isClonableUrl('https://code.example:8443/team/app', servers)).toBe(true);
    expect(isClonableUrl('https://code.example:8443/team/app')).toBe(false);
  });

  it('keeps an ssh address for a server that is not connected, where only a key can help', () => {
    expect(normalizeCloneUrl('git@gitlab.com:team/app.git')).toBe('git@gitlab.com:team/app.git');
    expect(normalizeCloneUrl('ssh://git@gitlab.corp.example:2222/team/app.git')).toBe(
      'ssh://git@gitlab.corp.example:2222/team/app.git',
    );
  });

  it('strips embedded credentials', () => {
    expect(normalizeCloneUrl('https://oauth2:glpat-secret@gitlab.com/team/app.git')).toBe(
      'https://gitlab.com/team/app',
    );
  });

  it('says which host an address belongs to while it is being typed', () => {
    expect(cloneAddressHome('github.com/me/app').kind).toBe('github');
    expect(cloneAddressHome('gitlab.com/team/app')).toMatchObject({
      kind: 'gitlab',
      connected: false,
    });
    expect(cloneAddressHome('code.example:8443/team/app', servers)).toMatchObject({
      kind: 'gitlab',
      connected: true,
    });
    expect(cloneAddressHome('https://forge.acme.dev/team/app')).toEqual({
      kind: 'unknown',
      baseUrl: 'https://forge.acme.dev',
      path: 'team/app',
    });
    expect(cloneAddressHome('C:\\code\\app').kind).toBe('none');
    expect(cloneAddressHome('').kind).toBe('none');
  });

  it('clones from a self-hosted GitLab it recognised, before it is connected', () => {
    const recognised = [{ baseUrl: 'https://forge.acme.dev', connected: false }];
    expect(normalizeCloneUrl('https://forge.acme.dev/team/app', recognised)).toBe(
      'https://forge.acme.dev/team/app',
    );
    expect(normalizeCloneUrl('forge.acme.dev/team/sub/app/-/tree/main', recognised)).toBe(
      'https://forge.acme.dev/team/sub/app',
    );
    // Only the user's key can open an SSH address there, so it stays as typed.
    expect(normalizeCloneUrl('git@forge.acme.dev:team/app.git', recognised)).toBe(
      'git@forge.acme.dev:team/app.git',
    );
    expect(normalizeCloneUrl('https://forge.acme.dev/team/app')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import {
  classifyRemote,
  type ForgeServer,
  forgeLinks,
  forgeRefOf,
  forgeWords,
  gitlabProblemWithPath,
  gitlabRepoFromKey,
  normalizeGitlabServer,
  parseRemoteAddress,
  repoKey,
  repoKeyLabel,
  wordsForRepo,
} from './forge.js';

const CORP: ForgeServer = { baseUrl: 'https://git.corp.example', sshHost: null };
const PORT: ForgeServer = { baseUrl: 'https://code.example:8443', sshHost: 'ssh.code.example' };
const SUB: ForgeServer = { baseUrl: 'https://tools.example/gitlab', sshHost: null };
const SERVERS = [CORP, PORT, SUB];

describe('parseRemoteAddress', () => {
  it('reads https, ssh and scp-style remotes', () => {
    expect(parseRemoteAddress('https://git.corp.example:8443/a/b.git')).toEqual({
      scheme: 'https',
      host: 'git.corp.example',
      port: '8443',
      path: 'a/b',
    });
    expect(parseRemoteAddress('ssh://git@git.corp.example:2222/a/b/c.git')).toEqual({
      scheme: 'ssh',
      host: 'git.corp.example',
      port: '2222',
      path: 'a/b/c',
    });
    expect(parseRemoteAddress('git@git.corp.example:a/b.git')).toEqual({
      scheme: 'ssh',
      host: 'git.corp.example',
      port: '',
      path: 'a/b',
    });
  });

  it('drops credentials, the default port, the host case and a trailing slash', () => {
    expect(parseRemoteAddress('https://me:glpat-x@GitLab.com:443/a/b/')).toEqual({
      scheme: 'https',
      host: 'gitlab.com',
      port: '',
      path: 'a/b',
    });
  });

  it('has no answer for local paths and things that are not addresses', () => {
    for (const input of [
      '',
      '  ',
      'C:\\code\\app',
      'C:/code/app',
      '/home/me/app',
      '../app',
      'file:///home/me/app',
      '--upload-pack=touch',
      'not an address',
    ]) {
      expect(parseRemoteAddress(input), input).toBeNull();
    }
  });
});

describe('classifyRemote', () => {
  it('knows GitHub in every form', () => {
    for (const url of [
      'https://github.com/me/app.git',
      'https://www.github.com/me/app',
      'git@github.com:me/app.git',
      'ssh://git@github.com/me/app.git',
      'ssh://git@ssh.github.com:443/me/app.git',
      'https://user:ghp_x@github.com/me/app',
    ]) {
      expect(classifyRemote(url, SERVERS), url).toEqual({
        kind: 'github',
        repo: { kind: 'github', owner: 'me', repo: 'app' },
      });
    }
  });

  it('knows gitlab.com without a connection, nested groups included', () => {
    expect(classifyRemote('git@gitlab.com:team/sub/app.git', [])).toEqual({
      kind: 'gitlab',
      connected: false,
      repo: { kind: 'gitlab', baseUrl: 'https://gitlab.com', path: 'team/sub/app' },
    });
    expect(classifyRemote('ssh://git@altssh.gitlab.com:443/team/app.git', [])).toMatchObject({
      kind: 'gitlab',
      repo: { baseUrl: 'https://gitlab.com', path: 'team/app' },
    });
  });

  it('takes a host with a gitlab label for a GitLab server nobody connected yet', () => {
    expect(classifyRemote('https://gitlab.corp.example:8443/team/app.git', [])).toEqual({
      kind: 'gitlab',
      connected: false,
      repo: { kind: 'gitlab', baseUrl: 'https://gitlab.corp.example:8443', path: 'team/app' },
    });
    // The ssh port says nothing about the web address.
    expect(classifyRemote('ssh://git@gitlab.corp.example:2222/team/app.git', [])).toMatchObject({
      repo: { baseUrl: 'https://gitlab.corp.example' },
    });
  });

  it('matches a connected server by web address, ssh host and sub-path', () => {
    expect(classifyRemote('https://git.corp.example/team/app.git', SERVERS)).toEqual({
      kind: 'gitlab',
      connected: true,
      repo: { kind: 'gitlab', baseUrl: CORP.baseUrl, path: 'team/app' },
    });
    expect(classifyRemote('git@ssh.code.example:team/app.git', SERVERS)).toMatchObject({
      connected: true,
      repo: { baseUrl: PORT.baseUrl, path: 'team/app' },
    });
    expect(classifyRemote('https://code.example:8443/team/app', SERVERS)).toMatchObject({
      connected: true,
      repo: { baseUrl: PORT.baseUrl, path: 'team/app' },
    });
    expect(classifyRemote('https://tools.example/gitlab/team/app.git', SERVERS)).toMatchObject({
      connected: true,
      repo: { baseUrl: SUB.baseUrl, path: 'team/app' },
    });
    expect(classifyRemote('git@tools.example:team/app.git', SERVERS)).toMatchObject({
      connected: true,
      repo: { baseUrl: SUB.baseUrl, path: 'team/app' },
    });
  });

  it('never sends a connection to another port, path or look-alike host', () => {
    expect(classifyRemote('https://code.example/team/app', SERVERS).kind).toBe('unknown');
    expect(classifyRemote('https://tools.example/other/team/app', SERVERS).kind).toBe('unknown');
    expect(classifyRemote('https://tools.example/gitlabs/team/app', SERVERS).kind).toBe('unknown');
    expect(classifyRemote('https://git.corp.example.evil.test/team/app', SERVERS).kind).toBe(
      'unknown',
    );
    expect(classifyRemote('https://notgithub.com/me/app', SERVERS).kind).toBe('unknown');
    const lookalike = classifyRemote('https://gitlab.com.evil.test/team/app', [
      { baseUrl: 'https://gitlab.com', sshHost: null },
    ]);
    expect(lookalike).not.toMatchObject({ connected: true });
  });

  it('hands back where an unknown host is, so it can be offered for connecting', () => {
    expect(classifyRemote('https://code.acme.dev:444/team/app.git', [])).toEqual({
      kind: 'unknown',
      baseUrl: 'https://code.acme.dev:444',
      path: 'team/app',
    });
  });

  it('takes a server it recognised without a token for a GitLab that is not connected', () => {
    const recognised = [{ baseUrl: 'https://code.acme.dev:444', connected: false }];
    expect(classifyRemote('https://code.acme.dev:444/team/app.git', recognised)).toEqual({
      kind: 'gitlab',
      connected: false,
      repo: { kind: 'gitlab', baseUrl: 'https://code.acme.dev:444', path: 'team/app' },
    });
    expect(classifyRemote('git@code.acme.dev:team/app.git', recognised)).toMatchObject({
      kind: 'gitlab',
      connected: false,
    });
  });

  it('knows the hosts that are neither, and has nothing to say about a local path', () => {
    expect(classifyRemote('git@bitbucket.org:team/app.git', []).kind).toBe('other');
    expect(classifyRemote('https://dev.azure.com/org/project/_git/app', []).kind).toBe('other');
    expect(classifyRemote('/srv/git/app.git', []).kind).toBe('none');
  });

  it('refuses a path that tries to climb out of the project', () => {
    expect(classifyRemote('https://git.corp.example/team/../admin', SERVERS).kind).toBe('none');
    expect(classifyRemote('https://git.corp.example/team/%2e%2e/admin', SERVERS).kind).toBe('none');
    expect(classifyRemote('https://git.corp.example/app', SERVERS).kind).toBe('none');
  });
});

describe('repository keys', () => {
  it('keeps owner/repo for GitHub and names the server for GitLab', () => {
    expect(repoKey({ kind: 'github', owner: 'me', repo: 'app' })).toBe('me/app');
    expect(repoKey({ kind: 'gitlab', baseUrl: PORT.baseUrl, path: 'team/sub/app' })).toBe(
      'gitlab:code.example:8443/team/sub/app',
    );
  });

  it('reads a GitLab key back through the server it belongs to', () => {
    for (const repo of [
      { kind: 'gitlab' as const, baseUrl: PORT.baseUrl, path: 'team/sub/app' },
      { kind: 'gitlab' as const, baseUrl: SUB.baseUrl, path: 'team/app' },
    ]) {
      expect(gitlabRepoFromKey(repoKey(repo), SERVERS)).toEqual(repo);
    }
  });

  it('is enough to name the host and the project of a run', () => {
    expect(wordsForRepo('me/app').name).toBe('GitHub');
    expect(wordsForRepo('gitlab:git.corp.example/team/app').name).toBe('GitLab');
    expect(repoKeyLabel('gitlab:git.corp.example/team/app')).toBe('team/app');
    expect(repoKeyLabel('me/app')).toBe('me/app');
  });

  it('refuses a key for another server, another host kind or a path that climbs', () => {
    for (const key of [
      'me/app',
      'gitlab:elsewhere.example/team/app',
      'gitlab:code.example/team/app',
      'gitlab:code.example:8443/team/../app',
      'gitlab:code.example:8443/app',
      'gitlab:code.example:8443/team/%2e%2e',
      '',
    ]) {
      expect(gitlabRepoFromKey(key, SERVERS), key).toBeNull();
    }
  });
});

describe('normalizeGitlabServer', () => {
  it('cleans up what people paste', () => {
    expect(normalizeGitlabServer('gitlab.com')).toBe('https://gitlab.com');
    expect(normalizeGitlabServer(' https://Git.Corp.example/ ')).toBe('https://git.corp.example');
    expect(normalizeGitlabServer('https://git.corp.example:8443/users/sign_in')).toBe(
      'https://git.corp.example:8443',
    );
    expect(normalizeGitlabServer('https://tools.example/gitlab/')).toBe(
      'https://tools.example/gitlab',
    );
    expect(normalizeGitlabServer('https://git.corp.example/-/user_settings/applications')).toBe(
      'https://git.corp.example',
    );
    expect(normalizeGitlabServer('https://git.corp.example/api/v4')).toBe(
      'https://git.corp.example',
    );
    expect(normalizeGitlabServer('http://127.0.0.1:8929')).toBe('http://127.0.0.1:8929');
  });

  it('throws a sentence for anything else', () => {
    for (const input of ['', 'ftp://git.corp.example', 'https://user:pw@git.corp.example', 'a b']) {
      expect(() => normalizeGitlabServer(input), input).toThrow(/\w/);
    }
    expect(() => normalizeGitlabServer('github.com')).toThrow(/GitHub/);
  });
});

describe('gitlabProblemWithPath', () => {
  it('takes what GitLab takes', () => {
    expect(gitlabProblemWithPath('my-app_2.0')).toBeNull();
    expect(gitlabProblemWithPath('_internal')).toBeNull();
  });

  it('says what is wrong otherwise', () => {
    for (const path of ['', '-app', 'app.git', 'app.atom', 'a b', 'a/b', '..', 'app.']) {
      expect(gitlabProblemWithPath(path), path).toEqual(expect.any(String));
    }
  });
});

describe('forgeWords', () => {
  it('speaks each host in its own terms', () => {
    expect(forgeWords('github')).toMatchObject({
      name: 'GitHub',
      change: 'pull request',
      changeTitle: 'Pull request',
      changesTitle: 'Pull requests',
      sigil: '#',
      ci: 'GitHub Actions',
    });
    expect(forgeWords('gitlab')).toMatchObject({
      name: 'GitLab',
      change: 'merge request',
      changeTitle: 'Merge request',
      changesTitle: 'Merge requests',
      sigil: '!',
      ci: 'GitLab CI/CD',
    });
  });
});

describe('forgeLinks', () => {
  it('builds the pages people open', () => {
    const github = forgeLinks({ kind: 'github', url: 'https://github.com/me/app' });
    expect(github.branch('feat/x y')).toBe('https://github.com/me/app/tree/feat/x%20y');
    expect(github.pipelines).toBe('https://github.com/me/app/actions');
    expect(github.compare('main', 'feat/x')).toBe(
      'https://github.com/me/app/compare/main...feat/x?expand=1',
    );
    expect(github.commit('abc123')).toBe('https://github.com/me/app/commit/abc123');

    const gitlab = forgeLinks({ kind: 'gitlab', url: 'https://gitlab.com/team/app' });
    expect(gitlab.branch('feat/x y')).toBe('https://gitlab.com/team/app/-/tree/feat/x%20y');
    expect(gitlab.pipelines).toBe('https://gitlab.com/team/app/-/pipelines');
    expect(gitlab.compare('main', 'feat/x')).toBe(
      'https://gitlab.com/team/app/-/merge_requests/new?merge_request%5Bsource_branch%5D=feat%2Fx&merge_request%5Btarget_branch%5D=main',
    );
    expect(gitlab.commit('abc123')).toBe('https://gitlab.com/team/app/-/commit/abc123');
  });
});

describe('forgeRefOf', () => {
  it('describes a GitHub repository', () => {
    expect(forgeRefOf({ kind: 'github', owner: 'me', repo: 'app' })).toEqual({
      kind: 'github',
      key: 'me/app',
      label: 'me/app',
      url: 'https://github.com/me/app',
      host: 'github.com',
      baseUrl: 'https://github.com',
    });
  });

  it('describes a GitLab project', () => {
    expect(
      forgeRefOf({ kind: 'gitlab', baseUrl: 'https://code.example:8443', path: 'team/sub/app' }),
    ).toEqual({
      kind: 'gitlab',
      key: 'gitlab:code.example:8443/team/sub/app',
      label: 'team/sub/app',
      url: 'https://code.example:8443/team/sub/app',
      host: 'code.example:8443',
      baseUrl: 'https://code.example:8443',
    });
  });
});

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasGit, initGitRepo, tempDir, writeTree } from '../../test/main/fixtures';
import {
  attachFolderToRemote,
  cloneIntoFolder,
  cloneOrAttach,
  describeCloneError,
  gitAddress,
  githubCredentialArgs,
  inspectCloneFolder,
} from './cloneRepo';
import { git as runGit } from './plumbing';

// No gh sign-in here: every clone goes through plain git against a local bare repo.
vi.mock('./githubCli', () => ({
  runGh: vi.fn(async () => {
    throw new Error('gh: not logged in');
  }),
}));

const git = hasGit();

/** A bare repo with one commit on main, standing in for the GitHub remote. */
function bareRemote(files: Record<string, string> = { 'README.md': '# remote\n' }): string {
  const source = initGitRepo(files);
  const bare = join(tempDir('runova-bare-'), 'remote.git');
  source.git('clone', '--bare', source.dir, bare);
  return bare;
}

describe('gitAddress', () => {
  it('asks GitLab for the .git address, which it would otherwise redirect to', () => {
    expect(gitAddress('https://gitlab.com/team/app')).toBe('https://gitlab.com/team/app.git');
    expect(gitAddress('https://gitlab.com/team/app.git')).toBe('https://gitlab.com/team/app.git');
  });

  it('leaves GitHub, ssh and local addresses as they are', () => {
    for (const url of [
      'https://github.com/me/app',
      'git@gitlab.com:team/app.git',
      '/srv/app.git',
    ]) {
      expect(gitAddress(url)).toBe(url);
    }
  });
});

describe('describeCloneError', () => {
  it('maps the common failures to something actionable', () => {
    expect(describeCloneError({ stderr: 'remote: Repository not found.' })).toMatch(/not found/i);
    expect(
      describeCloneError({
        stderr:
          "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
      }),
    ).toMatch(/gh auth login/);
    expect(describeCloneError({ killed: true, stderr: "Cloning into '.'...\n" })).toMatch(
      /too long/,
    );
  });

  it('skips git\'s "Cloning into" banner and reports the actual reason', () => {
    expect(
      describeCloneError({
        stderr:
          "Cloning into '.'...\nfatal: unable to access 'x': Could not resolve host: github.com\n",
      }),
    ).toBe("fatal: unable to access 'x': Could not resolve host: github.com");
    expect(describeCloneError({ stderr: "Cloning into '.'...\n" })).toMatch(/Clone failed/);
  });

  it('does not blame the address when the gh credential helper could not start', () => {
    // Real output from git when `!gh auth git-credential` is not on PATH: the mac app opened from
    // Finder hit this and was told the repository did not exist.
    const bash =
      "gh auth git-credential get: line 1: gh: command not found\nfatal: could not read Username for 'https://github.com': terminal prompts disabled\n";
    const dash =
      "sh: 1: gh: not found\nfatal: could not read Username for 'https://github.com': terminal prompts disabled\n";

    for (const stderr of [bash, dash]) {
      const message = describeCloneError({ stderr });
      expect(message).not.toMatch(/Repository not found/);
      expect(message).toMatch(/GitHub CLI/);
      expect(message).toMatch(/PATH/);
    }
  });

  it('still reports a missing repository, including one with gh in its name', () => {
    expect(
      describeCloneError({
        stderr:
          "remote: Repository not found.\nfatal: repository 'https://github.com/acme/gh-tools.git/' not found\n",
      }),
    ).toMatch(/^Repository not found/);
  });

  it('does not call every "not found" line a missing repository', () => {
    expect(
      describeCloneError({ stderr: 'fatal: Remote branch release not found in upstream origin\n' }),
    ).toBe('fatal: Remote branch release not found in upstream origin');
  });

  it('names GitLab and its own way to sign in for an address there', () => {
    const url = 'https://git.corp.example/team/app';
    for (const stderr of [
      'remote: HTTP Basic: Access denied. The provided password or token is incorrect.',
      "fatal: could not read Username for 'https://git.corp.example': terminal prompts disabled",
      "remote: The project you were looking for could not be found or you don't have permission to view it.\nfatal: repository 'https://git.corp.example/team/app.git/' not found",
    ]) {
      const message = describeCloneError({ stderr }, url);
      expect(message, stderr).toMatch(/git\.corp\.example/);
      expect(message, stderr).not.toMatch(/GitHub|gh auth/);
      expect(message, stderr).toMatch(/connect/i);
    }
    expect(
      describeCloneError(
        { stderr: 'git@gitlab.com: Permission denied (publickey).' },
        'git@gitlab.com:a/b.git',
      ),
    ).toMatch(/SSH key/);
  });

  it('points an ssh key failure at the sign-in fix too', () => {
    expect(
      describeCloneError({ stderr: 'git@github.com: Permission denied (publickey).' }),
    ).toMatch(/gh auth login/);
  });
});

describe('githubCredentialArgs', () => {
  it('adds nothing when gh is not signed in', async () => {
    expect(await githubCredentialArgs()).toEqual([]);
  });
});

describe.skipIf(!git)('cloneIntoFolder', () => {
  it('clones into a folder that does not exist yet', async () => {
    const remote = bareRemote();
    const folder = join(tempDir(), 'new-project');

    const outcome = await cloneIntoFolder(folder, remote);

    expect(outcome).toMatchObject({ ok: true, mode: 'cloned' });
    // core.autocrlf on Windows may check it out with CRLF.
    expect(readFileSync(join(folder, 'README.md'), 'utf-8').trimEnd()).toBe('# remote');
  });

  it('refuses a folder with files in it', async () => {
    const folder = writeTree(tempDir(), { 'notes.txt': 'mine\n' });

    const outcome = await cloneIntoFolder(folder, bareRemote());

    expect(outcome.ok).toBe(false);
    expect(outcome.message).toMatch(/not empty/);
    expect(readFileSync(join(folder, 'notes.txt'), 'utf-8')).toBe('mine\n');
  });

  it('leaves the folder empty after a failed clone, so a retry is not blocked', async () => {
    const folder = tempDir();

    const outcome = await cloneIntoFolder(folder, join(tempDir(), 'missing.git'));

    expect(outcome.ok).toBe(false);
    expect(readdirSync(folder)).toEqual([]);
  });
});

describe.skipIf(!git)('attachFolderToRemote', () => {
  it('keeps every local file and shows differences as changes', async () => {
    const remote = bareRemote({ 'README.md': '# remote\n', 'src/app.ts': 'export {};\n' });
    const folder = writeTree(tempDir(), {
      'README.md': '# local edit\n',
      'src/app.ts': 'export {};\n',
      'local-only.txt': 'keep me\n',
    });

    const outcome = await attachFolderToRemote(folder, remote);

    expect(outcome).toMatchObject({ ok: true, mode: 'attached' });
    expect(readFileSync(join(folder, 'README.md'), 'utf-8')).toBe('# local edit\n');
    expect(readFileSync(join(folder, 'local-only.txt'), 'utf-8')).toBe('keep me\n');

    expect((await runGit(folder, ['branch', '--show-current'])).trim()).toBe('main');
    expect((await runGit(folder, ['rev-parse', '--abbrev-ref', '@{upstream}'])).trim()).toBe(
      'origin/main',
    );
    const status = await runGit(folder, ['status', '--porcelain']);
    expect(status).toContain(' M README.md');
    expect(status).toContain('?? local-only.txt');
    expect(status).not.toContain('src/app.ts');
  });

  it('removes the .git it created when the fetch fails', async () => {
    const folder = writeTree(tempDir(), { 'README.md': '# local\n' });

    const outcome = await attachFolderToRemote(folder, join(tempDir(), 'missing.git'));

    expect(outcome.ok).toBe(false);
    expect(existsSync(join(folder, '.git'))).toBe(false);
    expect(readdirSync(folder)).toEqual(['README.md']);
  });

  it('connects origin to a remote with no commits yet', async () => {
    const bare = join(tempDir(), 'empty.git');
    mkdirSync(bare);
    await runGit(bare, ['init', '--bare']);
    const folder = writeTree(tempDir(), { 'README.md': '# local\n' });

    const outcome = await attachFolderToRemote(folder, bare);

    expect(outcome).toMatchObject({ ok: true, mode: 'attached' });
    expect(outcome.message).toMatch(/no commits/);
    expect((await runGit(folder, ['remote', 'get-url', 'origin'])).trim()).toBe(bare);
  });
});

describe.skipIf(!git)('cloneOrAttach', () => {
  it('asks before touching a folder that has files', async () => {
    const folder = writeTree(tempDir(), { 'README.md': '# local\n' });

    const outcome = await cloneOrAttach(folder, bareRemote(), false);

    expect(outcome).toMatchObject({ ok: false, needsAttachConfirm: true });
    expect(existsSync(join(folder, '.git'))).toBe(false);
  });

  it('clones into an empty folder and skips one that is already a repo', async () => {
    const remote = bareRemote();
    const empty = tempDir();
    writeFileSync(join(empty, 'Thumbs.db'), '');

    expect(await cloneOrAttach(empty, remote, false)).toMatchObject({ ok: true, mode: 'cloned' });
    expect(await cloneOrAttach(empty, remote, false)).toMatchObject({ ok: true, mode: 'skipped' });
  });
});

/** Over file:// git uses the pack protocol, so it prints progress the way a GitHub clone does. */
function fileUrl(bare: string): string {
  return pathToFileURL(bare).href;
}

/**
 * An address whose "ssh" just waits, so a test has time to stop the clone or fetch. Git would
 * fail once the wait ends, but the test stops it long before that.
 */
function slowRemote(): string {
  vi.stubEnv('GIT_SSH_COMMAND', 'sleep 6; false');
  return 'ssh://git@example.invalid/acme/app.git';
}

describe.skipIf(!git)('clone progress and stopping', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reports progress that only rises and ends at 100', async () => {
    const remote = fileUrl(bareRemote({ 'README.md': '# remote\n', 'src/a.ts': 'export {};\n' }));
    const folder = join(tempDir(), 'progress');
    const percents: number[] = [];

    const outcome = await cloneIntoFolder(folder, remote, {
      onProgress: (progress) => percents.push(progress.percent),
    });

    expect(outcome).toMatchObject({ ok: true, mode: 'cloned' });
    expect(percents.length).toBeGreaterThan(1);
    expect(percents.at(-1)).toBe(100);
    for (let i = 1; i < percents.length; i += 1) {
      expect(percents[i]).toBeGreaterThanOrEqual(percents[i - 1] as number);
    }
  });

  it('stops a running clone and leaves the folder empty for a retry', async () => {
    const remote = slowRemote();
    const folder = tempDir();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 300);

    const outcome = await cloneIntoFolder(folder, remote, { signal: controller.signal });

    expect(outcome).toMatchObject({ ok: false, cancelled: true, message: 'Clone stopped.' });
    expect(readdirSync(folder)).toEqual([]);
  });

  it('stops an attach and takes back the .git it created, keeping the files', async () => {
    const remote = slowRemote();
    const folder = writeTree(tempDir(), { 'README.md': '# local\n' });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 300);

    const outcome = await cloneOrAttach(folder, remote, true, { signal: controller.signal });

    expect(outcome).toMatchObject({ ok: false, cancelled: true });
    expect(readdirSync(folder)).toEqual(['README.md']);
  });
});

describe.skipIf(!git)('inspectCloneFolder', () => {
  it('tells a repo, an empty folder and a folder with files apart', async () => {
    const repo = initGitRepo().dir;
    const missing = join(tempDir(), 'not-yet');
    const junkOnly = tempDir();
    writeFileSync(join(junkOnly, '.DS_Store'), '');
    const withFiles = writeTree(tempDir(), { 'notes.txt': 'mine\n' });

    expect(await inspectCloneFolder(repo)).toBe('repo');
    expect(await inspectCloneFolder(missing)).toBe('empty');
    expect(await inspectCloneFolder(junkOnly)).toBe('empty');
    expect(await inspectCloneFolder(withFiles)).toBe('files');
  });
});

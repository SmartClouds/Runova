import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  compareSnapshots,
  repoRoot,
  snapshotChangedFiles,
  swapFileVersion,
  writeFileHunks,
} from './versionReview';

let dir: string;
let root: string;

function git(...args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf-8' });
}

function write(path: string, content: string): void {
  const full = join(dir, path);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content);
}

function read(path: string): string {
  return readFileSync(join(dir, path), 'utf-8');
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'version-review-'));
  git('init', '--quiet', '--initial-branch', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.autocrlf', 'false');
  write('package.json', '{\n  "name": "app",\n  "version": "1.0.0"\n}\n');
  write('notes.md', 'one\ntwo\nthree\nfour\n');
  git('add', '.');
  git('commit', '--quiet', '-m', 'init');
  root = await repoRoot(dir);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Snapshots, runs `edit` the way a version bump would, and returns the changes it made. */
async function run(edit: () => void) {
  const before = await snapshotChangedFiles(root);
  edit();
  return compareSnapshots(root, before, await snapshotChangedFiles(root));
}

describe('swapFileVersion', () => {
  it('puts a file back to how it was before the run', async () => {
    const [change] = await run(() =>
      write('package.json', '{\n  "name": "app",\n  "version": "1.1.0"\n}\n'),
    );

    await swapFileVersion(root, change.path, change.afterId, change.beforeId, change.beforeRawId);

    expect(read('package.json')).toContain('"1.0.0"');
  });

  it('refuses when the file was edited after the run, and leaves the edit alone', async () => {
    const [change] = await run(() =>
      write('package.json', '{\n  "name": "app",\n  "version": "1.1.0"\n}\n'),
    );
    write('package.json', 'edited by hand\n');

    await expect(
      swapFileVersion(root, change.path, change.afterId, change.beforeId, change.beforeRawId),
    ).rejects.toThrow('package.json changed again after the run, so it was left as it is.');
    expect(read('package.json')).toBe('edited by hand\n');
  });

  it('does nothing when the file already holds the version it is asked for', async () => {
    const [change] = await run(() =>
      write('package.json', '{\n  "name": "app",\n  "version": "1.1.0"\n}\n'),
    );
    // Something else (here, the same file under another path) already put it back.
    git('checkout', '--', 'package.json');

    await expect(
      swapFileVersion(root, change.path, change.afterId, change.beforeId, change.beforeRawId),
    ).resolves.toBeUndefined();
    expect(read('package.json')).toContain('"1.0.0"');
  });

  it('does nothing when a file it would remove is already gone', async () => {
    const [change] = await run(() => write('added.txt', 'new\n'));
    expect(change.kind).toBe('added');
    rmSync(join(dir, 'added.txt'));

    await swapFileVersion(root, change.path, change.afterId, null);

    expect(existsSync(join(dir, 'added.txt'))).toBe(false);
  });

  it('still checks the version ids before running git with them', async () => {
    write('package.json', 'edited\n');
    await expect(
      swapFileVersion(root, 'package.json', null, '--output=evil', null),
    ).rejects.toThrow('Unknown file version.');
  });
});

describe('writeFileHunks', () => {
  it('does nothing when the file already holds the kept lines', async () => {
    const [change] = await run(() => write('notes.md', 'ONE\ntwo\nthree\nFOUR\n'));
    expect(change.hunks?.length).toBe(2);
    const { beforeId, afterId } = change;
    if (!beforeId || !afterId) throw new Error('expected a modified file');
    const input = {
      path: change.path,
      fromId: afterId,
      beforeId,
      afterId,
      beforeRawId: change.beforeRawId,
      afterRawId: change.afterRawId,
      revertEdits: [1],
    };

    const id = await writeFileHunks(root, input);
    expect(read('notes.md')).toBe('ONE\ntwo\nthree\nfour\n');

    // A second write naming the run's result finds the same lines already there.
    await expect(writeFileHunks(root, input)).resolves.toBe(id);
    expect(read('notes.md')).toBe('ONE\ntwo\nthree\nfour\n');

    // A different pick for the same file is an edit it would throw away, so it is refused.
    await expect(writeFileHunks(root, { ...input, revertEdits: [0] })).rejects.toThrow(
      'notes.md changed again after the run',
    );
    expect(read('notes.md')).toBe('ONE\ntwo\nthree\nfour\n');
  });
});

// Git for Windows walks into a junction as a plain folder, so the files under it are tracked
// twice. Elsewhere git keeps a symlinked folder as a link, and the case can't come up.
describe.runIf(process.platform === 'win32')('a folder that is a junction to another', () => {
  it('reverts the file under both paths', async () => {
    write('.agents/skills/tool/SKILL.md', '---\nversion: 1.0.0\n---\n');
    mkdirSync(join(dir, '.claude', 'skills'), { recursive: true });
    symlinkSync(
      join(dir, '.agents', 'skills', 'tool'),
      join(dir, '.claude', 'skills', 'tool'),
      'junction',
    );
    git('add', '.');
    git('commit', '--quiet', '-m', 'skills');

    const changes = await run(() =>
      write('.agents/skills/tool/SKILL.md', '---\nversion: 1.1.0\n---\n'),
    );
    expect(changes.map((change) => change.path)).toEqual([
      '.agents/skills/tool/SKILL.md',
      '.claude/skills/tool/SKILL.md',
    ]);

    for (const change of changes) {
      await swapFileVersion(root, change.path, change.afterId, change.beforeId, change.beforeRawId);
    }

    expect(read('.claude/skills/tool/SKILL.md')).toBe('---\nversion: 1.0.0\n---\n');
    expect(git('status', '--porcelain')).toBe('');
  });
});

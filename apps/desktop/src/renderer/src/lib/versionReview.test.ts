import type { VersionFileChange } from '@shared/apiTypes';
import { describe, expect, it, vi } from 'vitest';
import {
  fileDecision,
  onDiskMatches,
  revertAll,
  type VersionDiskStates,
  type VersionReviewGit,
  type VersionReviews,
  writeVersionReview,
} from './versionReview';

const id = (char: string): string => char.repeat(40);

/** A file reviewed whole: one change, no hunks. */
const whole: VersionFileChange = {
  path: 'package.json',
  kind: 'modified',
  beforeId: id('a'),
  afterId: id('b'),
  beforeRawId: id('c'),
  afterRawId: null,
  additions: 1,
  deletions: 1,
  diff: '@@ -1 +1 @@\n-1.0.0\n+1.1.0',
};

/** A file split into three line edits, like the pbxproj with three MARKETING_VERSION lines. */
const split: VersionFileChange = {
  path: 'app/ios/Runner.xcodeproj/project.pbxproj',
  kind: 'modified',
  beforeId: id('d'),
  afterId: id('e'),
  beforeRawId: null,
  afterRawId: id('f'),
  additions: 3,
  deletions: 3,
  diff: '',
  hunks: [1, 2, 3].map((n) => ({
    header: `@@ -${n * 10} +${n * 10} @@`,
    oldLine: n * 10,
    newLine: n * 10,
    lead: [],
    edits: [{ removed: 'MARKETING_VERSION = 1.0;', added: 'MARKETING_VERSION = 1.4.0;' }],
    trail: [],
  })),
};

/** An added file: reverting it means deleting it. */
const added: VersionFileChange = {
  path: 'VERSION',
  kind: 'added',
  beforeId: null,
  afterId: id('9'),
  beforeRawId: null,
  afterRawId: id('8'),
  additions: 1,
  deletions: 0,
  diff: '@@ -0,0 +1 @@\n+1.1.0',
};

function fakeGit(overrides: Partial<VersionReviewGit> = {}) {
  return {
    swapVersionFile: vi.fn<VersionReviewGit['swapVersionFile']>(async () => ({
      ok: true,
      message: 'Updated.',
    })),
    writeVersionHunks: vi.fn<VersionReviewGit['writeVersionHunks']>(async () => ({
      ok: true,
      message: 'Updated.',
      id: id('7'),
    })),
    ...overrides,
  };
}

async function write(
  changes: VersionFileChange[],
  reviews: VersionReviews,
  disk: VersionDiskStates = {},
  git = fakeGit(),
) {
  const written: VersionDiskStates = {};
  const result = await writeVersionReview({
    projectId: 'p1',
    changes,
    reviews,
    disk,
    git,
    onWritten: (path, state) => {
      written[path] = state;
    },
  });
  return { result, written, git };
}

describe('fileDecision', () => {
  it('is undecided until every line is picked, and partial when they differ', () => {
    expect(fileDecision(split, undefined)).toBeUndefined();
    expect(fileDecision(split, { choices: ['keep', undefined, 'keep'] })).toBeUndefined();
    expect(fileDecision(split, { choices: ['keep', 'keep', 'keep'] })).toBe('keep');
    expect(fileDecision(split, { choices: ['keep', 'revert', 'keep'] })).toBe('partial');
    expect(fileDecision(whole, { choices: ['revert'] })).toBe('revert');
  });
});

describe('writeVersionReview', () => {
  it('leaves kept files alone, since the run already wrote them', async () => {
    const { result, git } = await write([whole, split], {
      [whole.path]: { choices: ['keep'] },
      [split.path]: { choices: ['keep', 'keep', 'keep'] },
    });
    expect(result).toEqual({ ok: true });
    expect(git.swapVersionFile).not.toHaveBeenCalled();
    expect(git.writeVersionHunks).not.toHaveBeenCalled();
  });

  it('puts a reverted file back from the run result to its exact bytes before the run', async () => {
    const { result, written, git } = await write([whole], {
      [whole.path]: { choices: ['revert'] },
    });
    expect(result).toEqual({ ok: true });
    expect(git.swapVersionFile).toHaveBeenCalledWith({
      projectId: 'p1',
      path: whole.path,
      fromId: whole.afterId,
      toId: whole.beforeId,
      toRawId: whole.beforeRawId,
    });
    expect(written[whole.path]).toEqual({ id: whole.beforeId, reverted: [0] });
  });

  it('reverts a split file whole with a swap, not by rebuilding its lines', async () => {
    const { git, written } = await write([split], {
      [split.path]: { choices: ['revert', 'revert', 'revert'] },
    });
    expect(git.writeVersionHunks).not.toHaveBeenCalled();
    expect(git.swapVersionFile).toHaveBeenCalledWith(
      expect.objectContaining({ fromId: split.afterId, toId: split.beforeId, toRawId: null }),
    );
    expect(written[split.path]).toEqual({ id: split.beforeId, reverted: [0, 1, 2] });
  });

  it('rebuilds a partly kept file with only the lines marked Revert left out', async () => {
    const { git, written } = await write([split], {
      [split.path]: { choices: ['keep', 'revert', 'keep'] },
    });
    expect(git.writeVersionHunks).toHaveBeenCalledWith({
      projectId: 'p1',
      path: split.path,
      fromId: split.afterId,
      beforeId: split.beforeId,
      afterId: split.afterId,
      beforeRawId: split.beforeRawId,
      afterRawId: split.afterRawId,
      revertEdits: [1],
    });
    expect(written[split.path]).toEqual({ id: id('7'), reverted: [1] });
  });

  it('deletes an added file that is reverted', async () => {
    const { git, written } = await write([added], { [added.path]: { choices: ['revert'] } });
    expect(git.swapVersionFile).toHaveBeenCalledWith(
      expect.objectContaining({ fromId: added.afterId, toId: null }),
    );
    expect(written[added.path]).toEqual({ id: null, reverted: [0] });
  });

  it('writes from what the disk holds after an earlier try, and skips what already matches', async () => {
    // A commit that failed after its reverts landed, then the user changed their mind about one
    // file. The other stays as it is; the changed one starts from the reverted copy on disk.
    const disk: VersionDiskStates = {
      [whole.path]: { id: whole.beforeId, reverted: [0] },
      [split.path]: { id: id('7'), reverted: [1] },
    };
    const { git, written } = await write(
      [whole, split],
      {
        [whole.path]: { choices: ['keep'] },
        [split.path]: { choices: ['keep', 'revert', 'keep'] },
      },
      disk,
    );
    expect(git.writeVersionHunks).not.toHaveBeenCalled();
    expect(git.swapVersionFile).toHaveBeenCalledTimes(1);
    expect(git.swapVersionFile).toHaveBeenCalledWith({
      projectId: 'p1',
      path: whole.path,
      fromId: whole.beforeId,
      toId: whole.afterId,
      toRawId: whole.afterRawId,
    });
    expect(written).toEqual({ [whole.path]: { id: whole.afterId, reverted: [] } });
  });

  it('stops at the first failure, naming the file, after recording what it already wrote', async () => {
    const git = fakeGit({
      swapVersionFile: vi.fn(async (input) =>
        input.path === split.path
          ? { ok: false, message: `${split.path} changed again after the run.` }
          : { ok: true, message: 'Updated.' },
      ),
    });
    const { result, written } = await write(
      [whole, split, added],
      {
        [whole.path]: { choices: ['revert'] },
        [split.path]: { choices: ['revert', 'revert', 'revert'] },
        [added.path]: { choices: ['revert'] },
      },
      {},
      git,
    );
    expect(result).toEqual({
      ok: false,
      path: split.path,
      message: `${split.path} changed again after the run.`,
    });
    expect(Object.keys(written)).toEqual([whole.path]);
    expect(git.swapVersionFile).toHaveBeenCalledTimes(2);
  });

  it('turns a thrown error into a failure instead of rejecting', async () => {
    const git = fakeGit({
      swapVersionFile: vi.fn(async () => {
        throw new Error('IPC went away');
      }),
    });
    const { result } = await write([whole], { [whole.path]: { choices: ['revert'] } }, {}, git);
    expect(result).toEqual({ ok: false, path: whole.path, message: 'IPC went away' });
  });
});

describe('onDiskMatches and revertAll', () => {
  it('reads an untouched file as the run result, with nothing reverted', () => {
    expect(onDiskMatches(whole, undefined, undefined)).toBe(true);
    expect(onDiskMatches(whole, { choices: ['keep'] }, undefined)).toBe(true);
    expect(onDiskMatches(whole, { choices: ['revert'] }, undefined)).toBe(false);
    expect(
      onDiskMatches(whole, { choices: ['revert'] }, { id: whole.beforeId, reverted: [0] }),
    ).toBe(true);
  });

  it('marks every edit of every file to revert, for putting a run back before running again', () => {
    const all = revertAll([whole, split]);
    expect(all[whole.path].choices).toEqual(['revert']);
    expect(all[split.path].choices).toEqual(['revert', 'revert', 'revert']);
  });
});

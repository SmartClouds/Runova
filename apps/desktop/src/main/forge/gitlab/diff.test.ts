import { describe, expect, it } from 'vitest';
import { diffFiles, joinDiffs, linePositions } from './diff';

/** GitLab's diffs as the rest of the app reads them: one unified diff, and where a comment can go. */

const DIFF = [
  'diff --git a/src/old.ts b/src/new.ts',
  'similarity index 90%',
  'rename from src/old.ts',
  'rename to src/new.ts',
  '--- a/src/old.ts',
  '+++ b/src/new.ts',
  '@@ -10,4 +10,5 @@ function x() {',
  ' ten',
  '-eleven',
  '+eleven!',
  '+twelve',
  ' thirteen',
  '--- a comment that starts like a header',
  'diff --git a/gone.ts b/gone.ts',
  'deleted file mode 100644',
  '--- a/gone.ts',
  '+++ /dev/null',
  '@@ -1,1 +0,0 @@',
  '-bye',
  '',
].join('\n');

describe('linePositions', () => {
  it('knows the old line of an unchanged one, which GitLab wants next to the new one', () => {
    const file = linePositions(DIFF).get('src/new.ts');
    expect(file?.oldPath).toBe('src/old.ts');
    expect([...(file?.lines ?? [])]).toEqual([
      [10, 10],
      [11, null],
      [12, null],
      [13, 12],
    ]);
  });

  it('has nowhere to comment in a deleted file', () => {
    expect(linePositions(DIFF).has('gone.ts')).toBe(false);
  });
});

describe('joinDiffs', () => {
  const entry = {
    old_path: 'a.ts',
    new_path: 'a.ts',
    a_mode: '100644',
    b_mode: '100644',
    new_file: false,
    renamed_file: false,
    deleted_file: false,
    diff: '@@ -1 +1 @@\n-a\n+b\n',
  };

  it('puts the headers back that the list of diffs leaves out', () => {
    const text = joinDiffs([
      entry,
      { ...entry, old_path: 'n.ts', new_path: 'n.ts', new_file: true, diff: '@@ -0,0 +1 @@\n+n' },
      { ...entry, old_path: 'd.ts', new_path: 'd.ts', deleted_file: true },
      { ...entry, old_path: 'x.ts', new_path: 'y.ts', renamed_file: true, diff: '' },
    ]);
    expect(text).toContain(
      'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n',
    );
    expect(text).toContain('new file mode 100644\n--- /dev/null\n+++ b/n.ts\n');
    expect(text).toContain('deleted file mode 100644\n--- a/d.ts\n+++ /dev/null\n');
    expect(text).toContain('rename from x.ts\nrename to y.ts\n');
    expect([...linePositions(text).keys()]).toEqual(['a.ts', 'n.ts']);
  });

  it('says so when GitLab left a file out for its size', () => {
    expect(joinDiffs([{ ...entry, diff: '', too_large: true }])).toContain('too large');
  });
});

describe('diffFiles', () => {
  it('counts each file and says how it changed', () => {
    expect(diffFiles(DIFF)).toEqual([
      { path: 'src/new.ts', additions: 2, deletions: 2, changeType: 'RENAMED' },
      { path: 'gone.ts', additions: 0, deletions: 1, changeType: 'DELETED' },
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  checkExpectReason,
  groupChanges,
  MAX_EXPECT_ITEMS,
  MAX_EXPECT_REASON,
  scriptCount,
} from './siteFilesValidation';

/**
 * The Files card's rules (T032) shared by the form, main and the fake core: a reason is required
 * and fits one line, and changes are grouped the way the card lists them.
 */

describe('checkExpectReason', () => {
  it('needs a reason', () => {
    expect(checkExpectReason('   ')).toEqual({
      ok: false,
      reason: 'Say why these files are expected.',
    });
  });

  it('keeps it to one line under the limit', () => {
    expect(checkExpectReason('one\ntwo').ok).toBe(false);
    expect(checkExpectReason('a'.repeat(MAX_EXPECT_REASON + 1)).ok).toBe(false);
    expect(checkExpectReason(`  ${'a'.repeat(MAX_EXPECT_REASON)}  `)).toEqual({
      ok: true,
      value: 'a'.repeat(MAX_EXPECT_REASON),
    });
  });

  it('matches the core on the item limit', () => {
    expect(MAX_EXPECT_ITEMS).toBe(500);
  });
});

describe('groupChanges', () => {
  const change = (kind: string, path: string, script = false) =>
    ({ source: 'disk', kind, path, script, linkOutside: false }) as never;

  it('groups added and renamed, changed and mode changes, and deleted, scripts first', () => {
    const groups = groupChanges([
      change('added', 'files/a.jpg'),
      change('added', 'files/z.php', true),
      change('changed', 'files/index.php', true),
      change('modeChanged', 'files/run.sh'),
      change('renamed', 'files/b.txt'),
      change('deleted', 'files/robots.txt'),
    ]);

    expect(groups.map((group) => [group.kind, group.changes.map((c) => c.path)])).toEqual([
      ['added', ['files/z.php', 'files/a.jpg', 'files/b.txt']],
      ['changed', ['files/index.php', 'files/run.sh']],
      ['deleted', ['files/robots.txt']],
    ]);
  });

  it('leaves out empty groups and counts new scripts only', () => {
    const changes = [change('added', 'x.php', true), change('changed', 'index.php', true)];

    expect(groupChanges(changes).map((group) => group.kind)).toEqual(['added', 'changed']);
    expect(scriptCount(changes)).toBe(1);
  });
});

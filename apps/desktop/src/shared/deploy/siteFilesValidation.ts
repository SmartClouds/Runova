import type {
  SiteFileChangeInfo,
  SiteFileChangeKind,
} from './protocol/generated/Runova.ServerCore.Contracts';

/**
 * The Files card's rules (T032), shared by the form, main and the fake core, and matching the
 * core's: marking paths as expected needs a reason on one line, and at most 500 paths at once.
 */

/** FileIntegrityModel.MaxReason in the core. */
export const MAX_EXPECT_REASON = 200;

/** SiteFiles.MaxExpectItems in the core. */
export const MAX_EXPECT_ITEMS = 500;

export type ReasonCheck = { ok: true; value: string } | { ok: false; reason: string };

export function checkExpectReason(reason: string): ReasonCheck {
  const value = reason.trim();
  if (value.length === 0) return { ok: false, reason: 'Say why these files are expected.' };
  if (/[\r\n]/.test(value) || value.length > MAX_EXPECT_REASON) {
    return {
      ok: false,
      reason: `The reason must be one line of at most ${MAX_EXPECT_REASON} characters.`,
    };
  }
  return { ok: true, value };
}

/** The card's three lists. A rename is listed with what arrived, a mode change with what changed. */
export type ChangeGroupKind = 'added' | 'changed' | 'deleted';

export interface ChangeGroup {
  kind: ChangeGroupKind;
  changes: SiteFileChangeInfo[];
}

const GROUP_OF: Record<SiteFileChangeKind, ChangeGroupKind> = {
  added: 'added',
  renamed: 'added',
  changed: 'changed',
  modeChanged: 'changed',
  deleted: 'deleted',
};

/** A new script: one that arrived, which is what raises the alert. */
export function isNewScript(change: Pick<SiteFileChangeInfo, 'kind' | 'script'>): boolean {
  return change.script && (change.kind === 'added' || change.kind === 'renamed');
}

export function scriptCount(changes: readonly SiteFileChangeInfo[]): number {
  return changes.filter(isNewScript).length;
}

/** The changes in their lists, scripts first in each, then by path; empty lists left out. */
export function groupChanges(changes: readonly SiteFileChangeInfo[]): ChangeGroup[] {
  const order: ChangeGroupKind[] = ['added', 'changed', 'deleted'];
  return order
    .map((kind) => ({
      kind,
      changes: changes
        .filter((change) => GROUP_OF[change.kind] === kind)
        .sort(
          (a, b) =>
            Number(b.script) - Number(a.script) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
        ),
    }))
    .filter((group) => group.changes.length > 0);
}

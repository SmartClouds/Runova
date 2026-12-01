import type {
  GitOpResult,
  SwapVersionFileInput,
  VersionFileChange,
  WriteVersionHunksInput,
  WriteVersionHunksResult,
} from '@shared/apiTypes';

/**
 * The review of a version bump's edits, and how it reaches the disk.
 *
 * Keep and Revert are only marks while the user reviews. Nothing is written until they click
 * the commit button, so a wrong click costs nothing and the files on disk always hold the run's
 * result until then. That also means a review that gets lost (the dialog remounted, the app
 * switched projects) can never leave the disk out of step with what the dialog thinks is there,
 * which is what made Revert fail with "changed again after the run" when picks went to disk on
 * every click.
 */

/** What the user said about one changed file, or one changed line inside it. */
export type VersionFileDecision = 'keep' | 'revert';

export type Choices = (VersionFileDecision | undefined)[];

/**
 * The review of one changed file. `choices` has an entry per changed line for a file split
 * into lines, or a single entry for a file reviewed whole; a missing entry is still to review.
 */
export interface VersionFileReview {
  choices: Choices;
}

export type VersionReviews = Record<string, VersionFileReview>;

/**
 * What one file holds on disk after the review was written to it: the blob id and which of its
 * line edits are left out. A file with no entry still holds the run's result untouched.
 */
export interface VersionDiskState {
  id: string | null;
  reverted: number[];
}

export type VersionDiskStates = Record<string, VersionDiskState>;

/** A file reviewed whole counts as one change. */
export function choiceCount(change: VersionFileChange): number {
  return change.hunks?.reduce((sum, hunk) => sum + hunk.edits.length, 0) ?? 1;
}

export function choicesOf(
  change: VersionFileChange,
  review: VersionFileReview | undefined,
): Choices {
  return Array.from({ length: choiceCount(change) }, (_, index) => review?.choices[index]);
}

/** The single choice a run of lines shares, or undefined when they differ or some are open. */
export function sharedChoice(choices: Choices): VersionFileDecision | undefined {
  const first = choices[0];
  return choices.every((choice) => choice === first) ? first : undefined;
}

/**
 * Where a file stands: undefined while any of its lines is undecided, and 'partial' once some
 * are kept and the rest reverted. Keep and partial files both go into the commit.
 */
export function fileDecision(
  change: VersionFileChange,
  review: VersionFileReview | undefined,
): VersionFileDecision | 'partial' | undefined {
  const choices = choicesOf(change, review);
  if (choices.some((choice) => !choice)) return undefined;
  return sharedChoice(choices) ?? 'partial';
}

/** The line edits a list of choices leaves out. Undecided lines keep their edit. */
export function revertedEdits(choices: Choices): number[] {
  return choices.flatMap((choice, index) => (choice === 'revert' ? [index] : []));
}

/** What the file holds now, which is the run's result until the review was written to it. */
export function diskStateOf(
  change: VersionFileChange,
  disk: VersionDiskState | undefined,
): VersionDiskState {
  return disk ?? { id: change.afterId, reverted: [] };
}

function sameEdits(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** Whether the file on disk already matches the review, so writing it again would do nothing. */
export function onDiskMatches(
  change: VersionFileChange,
  review: VersionFileReview | undefined,
  disk: VersionDiskState | undefined,
): boolean {
  return sameEdits(diskStateOf(change, disk).reverted, revertedEdits(choicesOf(change, review)));
}

/** Every edit of the file marked to revert, which is how "Run again" leaves the files. */
export function revertAll(changes: VersionFileChange[]): VersionReviews {
  return Object.fromEntries(
    changes.map((change) => [
      change.path,
      { choices: Array.from({ length: choiceCount(change) }, () => 'revert' as const) },
    ]),
  );
}

/** The two git calls the write needs, so tests can stand in for the main process. */
export interface VersionReviewGit {
  swapVersionFile: (input: SwapVersionFileInput) => Promise<GitOpResult>;
  writeVersionHunks: (input: WriteVersionHunksInput) => Promise<WriteVersionHunksResult>;
}

export type WriteVersionReviewResult = { ok: true } | { ok: false; path: string; message: string };

/**
 * Brings every file on disk in line with the review: a file marked Revert goes back to how it
 * was before the run, a kept one stays as the run left it (or goes back to that, if an earlier
 * write had reverted it), and a partly kept one is rebuilt with only the kept lines.
 *
 * Files already in line are skipped, so after a failure part way (or a commit that failed after
 * the writes) running it again picks up where it stopped. Each write is reported through
 * `onWritten` as soon as it lands, so the caller always knows what the disk holds even when a
 * later file fails. It stops at the first failure and says which file.
 */
export async function writeVersionReview({
  projectId,
  changes,
  reviews,
  disk,
  git,
  onWritten,
}: {
  projectId: string;
  changes: VersionFileChange[];
  reviews: VersionReviews;
  disk: VersionDiskStates;
  git: VersionReviewGit;
  onWritten: (path: string, state: VersionDiskState) => void;
}): Promise<WriteVersionReviewResult> {
  for (const change of changes) {
    const { path } = change;
    const choices = choicesOf(change, reviews[path]);
    const reverted = revertedEdits(choices);
    const current = diskStateOf(change, disk[path]);
    if (sameEdits(current.reverted, reverted)) continue;

    const partial = reverted.length > 0 && reverted.length < choices.length;
    let result: GitOpResult;
    let id: string | null;
    try {
      if (partial) {
        if (!change.hunks || !change.beforeId || !change.afterId || !current.id) {
          return { ok: false, path, message: `${path} can't be split into separate changes.` };
        }
        const written = await git.writeVersionHunks({
          projectId,
          path,
          fromId: current.id,
          beforeId: change.beforeId,
          afterId: change.afterId,
          beforeRawId: change.beforeRawId,
          afterRawId: change.afterRawId,
          revertEdits: reverted,
        });
        result = written;
        id = written.id ?? null;
        if (written.ok && !written.id) {
          return { ok: false, path, message: `${path} was written but git did not say how.` };
        }
      } else {
        // All or nothing puts back the exact bytes of one side, so no line splitting is needed.
        const toBefore = reverted.length > 0;
        id = toBefore ? change.beforeId : change.afterId;
        result = await git.swapVersionFile({
          projectId,
          path,
          fromId: current.id,
          toId: id,
          toRawId: toBefore ? change.beforeRawId : change.afterRawId,
        });
      }
    } catch (error) {
      return { ok: false, path, message: (error as Error).message };
    }
    if (!result.ok) return { ok: false, path, message: result.message };
    onWritten(path, { id, reverted });
  }
  return { ok: true };
}

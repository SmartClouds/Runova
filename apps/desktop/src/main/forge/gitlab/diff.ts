import type { GithubReviewFile } from '../../../shared/apiTypes';

/** One file of a merge request, as GitLab's list of diffs has it. */
export interface GitlabDiffEntry {
  old_path: string;
  new_path: string;
  a_mode?: string;
  b_mode?: string;
  new_file: boolean;
  renamed_file: boolean;
  deleted_file: boolean;
  diff: string;
  too_large?: boolean;
  collapsed?: boolean;
}

/**
 * The unified diff of a merge request from GitLab's list of files, for servers that can't hand
 * over the raw one. The list has the hunks only, so the headers are written here.
 */
export function joinDiffs(entries: readonly GitlabDiffEntry[]): string {
  return entries
    .map((entry) => {
      const lines = [`diff --git a/${entry.old_path} b/${entry.new_path}`];
      if (entry.new_file) lines.push(`new file mode ${entry.b_mode || '100644'}`);
      if (entry.deleted_file) lines.push(`deleted file mode ${entry.a_mode || '100644'}`);
      if (entry.renamed_file) {
        lines.push(`rename from ${entry.old_path}`, `rename to ${entry.new_path}`);
      }
      if (entry.diff) {
        lines.push(`--- ${entry.new_file ? '/dev/null' : `a/${entry.old_path}`}`);
        lines.push(`+++ ${entry.deleted_file ? '/dev/null' : `b/${entry.new_path}`}`);
        lines.push(entry.diff.replace(/\n$/, ''));
      } else if (entry.too_large || entry.collapsed) {
        lines.push('(GitLab left this file out because its diff is too large)');
      }
      return `${lines.join('\n')}\n`;
    })
    .join('');
}

interface DiffLine {
  /** A line of the new file, or of the old one when it was removed. */
  kind: 'added' | 'removed' | 'context';
  oldLine: number;
  newLine: number;
}

interface DiffFile {
  oldPath: string | null;
  newPath: string | null;
  renamed: boolean;
  lines: DiffLine[];
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const FILE = /^diff --git a\/(.+) b\/(.+)$/;

/**
 * Reads a unified diff file by file. Each hunk says how many lines it has, and those counts are
 * followed, so a removed line that happens to start with "--" is never taken for a file header.
 */
function readDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let oldLine = 0;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const raw of diff.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (file && (oldLeft > 0 || newLeft > 0)) {
      if (line.startsWith('+')) {
        file.lines.push({ kind: 'added', oldLine, newLine });
        newLine += 1;
        newLeft -= 1;
        continue;
      }
      if (line.startsWith('-')) {
        file.lines.push({ kind: 'removed', oldLine, newLine });
        oldLine += 1;
        oldLeft -= 1;
        continue;
      }
      // An empty line is an unchanged empty one whose leading space was trimmed on the way.
      if (line.startsWith(' ') || line === '') {
        file.lines.push({ kind: 'context', oldLine, newLine });
        oldLine += 1;
        newLine += 1;
        oldLeft -= 1;
        newLeft -= 1;
        continue;
      }
      if (line.startsWith('\\')) continue;
      oldLeft = 0;
      newLeft = 0;
    }
    const header = FILE.exec(line);
    if (header) {
      file = { oldPath: header[1], newPath: header[2], renamed: false, lines: [] };
      files.push(file);
      continue;
    }
    if (!file) continue;
    const hunk = HUNK.exec(line);
    if (hunk) {
      oldLine = Number(hunk[1]);
      oldLeft = hunk[2] === undefined ? 1 : Number(hunk[2]);
      newLine = Number(hunk[3]);
      newLeft = hunk[4] === undefined ? 1 : Number(hunk[4]);
    } else if (line.startsWith('rename from ')) {
      file.renamed = true;
      file.oldPath = line.slice('rename from '.length);
    } else if (line.startsWith('rename to ')) {
      file.newPath = line.slice('rename to '.length);
    } else if (line.startsWith('--- ')) {
      file.oldPath = pathOf(line);
    } else if (line.startsWith('+++ ')) {
      file.newPath = pathOf(line);
    }
  }
  return files;
}

function pathOf(line: string): string | null {
  const target = line.slice(4).trim();
  return target === '/dev/null' ? null : target.replace(/^[ab]\//, '');
}

export interface FilePositions {
  oldPath: string;
  /** Every line of the new file the diff shows, with its old number when it is unchanged. */
  lines: Map<number, number | null>;
}

/** Where a comment can go, by the file's new path. */
export function linePositions(diff: string): Map<string, FilePositions> {
  const result = new Map<string, FilePositions>();
  for (const file of readDiff(diff)) {
    if (file.newPath === null) continue;
    const lines = new Map<number, number | null>();
    for (const line of file.lines) {
      if (line.kind !== 'removed') {
        lines.set(line.newLine, line.kind === 'context' ? line.oldLine : null);
      }
    }
    if (lines.size > 0) {
      result.set(file.newPath, { oldPath: file.oldPath ?? file.newPath, lines });
    }
  }
  return result;
}

/** The files of a diff with their counts, for the review pane. */
export function diffFiles(diff: string): GithubReviewFile[] {
  return readDiff(diff).map((file) => ({
    path: file.newPath ?? file.oldPath ?? '',
    additions: file.lines.filter((line) => line.kind === 'added').length,
    deletions: file.lines.filter((line) => line.kind === 'removed').length,
    changeType:
      file.newPath === null
        ? 'DELETED'
        : file.oldPath === null
          ? 'ADDED'
          : file.renamed
            ? 'RENAMED'
            : 'MODIFIED',
  }));
}

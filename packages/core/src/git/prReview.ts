/**
 * An AI review of someone else's pull request, in a shape the user can triage: the model answers
 * with a summary and a list of findings, each on a file and (when it can) a line. The ones the
 * user keeps become one GitHub review, with a line comment for every finding GitHub can place on
 * the diff and the rest listed in the review's own text.
 */

import { type ForgeKind, forgeWords, repoKeyLabel } from './forge.js';

export type ReviewSeverity = 'blocker' | 'major' | 'minor' | 'nit';

export const REVIEW_SEVERITIES: readonly ReviewSeverity[] = ['blocker', 'major', 'minor', 'nit'];

export const SEVERITY_LABELS: Record<ReviewSeverity, string> = {
  blocker: 'Blocker',
  major: 'Major',
  minor: 'Minor',
  nit: 'Nit',
};

export interface ReviewFinding {
  id: string;
  path: string;
  /** The line in the new version of the file, or null when the finding is about the file as a whole. */
  line: number | null;
  severity: ReviewSeverity;
  title: string;
  body: string;
}

export interface ParsedReview {
  summary: string;
  findings: ReviewFinding[];
}

/** More than this is noise nobody triages, and GitHub caps a review's comments anyway. */
export const MAX_REVIEW_FINDINGS = 50;

const TITLE_LIMIT = 200;
const BODY_LIMIT = 4000;

export interface RequestedReviewTarget {
  number: number;
  title: string;
  author: string | null;
  /** owner/name */
  repo: string;
  head: string;
  base: string;
}

/** The part of the prompt the user reads and may change before the review runs. */
export function buildRequestedReviewInstructions(
  pr: RequestedReviewTarget,
  forge: ForgeKind = 'github',
): string {
  const words = forgeWords(forge);
  const by = pr.author ? ` by @${pr.author}` : '';
  return [
    `Review ${words.change} ${words.sigil}${pr.number} "${pr.title}"${by} in ${repoKeyLabel(pr.repo)} (${pr.head} into ${pr.base}) as a careful senior engineer. A coworker asked for this review.`,
    'Do not edit any files. Read the repository only where you need context for the diff.',
    '',
    'Look for bugs, missing edge cases, security problems and anything that would break existing behaviour. Skip style nits a formatter would catch.',
    'Only report what you are confident about. For each finding, say what is wrong and how to fix it, in a tone that is kind to the author.',
  ].join('\n');
}

const ANSWER_FORMAT = [
  'Answer with exactly one JSON object in a ```json fence, and nothing after it:',
  '```json',
  '{',
  '  "summary": "one or two sentences: your overall verdict",',
  '  "findings": [',
  '    {',
  '      "path": "path/of/the/file.ts",',
  '      "line": 42,',
  '      "severity": "blocker | major | minor | nit",',
  '      "title": "a short headline",',
  '      "body": "what is wrong and how to fix it, in Markdown"',
  '    }',
  '  ]',
  '}',
  '```',
  '"path" is the file as the diff names it after the change. "line" is its line number in the new version of the file (use null when the finding is about the whole file). Use an empty "findings" list when there is nothing worth changing.',
].join('\n');

/** The whole prompt for a background run: the user's instructions, the diff and the answer format. */
export function buildFindingsReviewPrompt(instructions: string, diff: string): string {
  return [
    instructions.trim(),
    '',
    'The diff:',
    '```diff',
    diff.trim(),
    '```',
    '',
    ANSWER_FORMAT,
  ].join('\n');
}

function candidates(text: string): string[] {
  const fenced = [...text.matchAll(/```(?:json)?[^\S\r\n]*\r?\n([\s\S]*?)```/g)].map(
    (match) => match[1],
  );
  const out = fenced.reverse();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) out.push(text.slice(start, end + 1));
  return out;
}

function severityOf(value: unknown): ReviewSeverity {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if ((REVIEW_SEVERITIES as readonly string[]).includes(text)) return text as ReviewSeverity;
  if (text === 'critical' || text === 'high' || text === 'error') return 'blocker';
  if (text === 'medium' || text === 'warning') return 'major';
  if (text === 'low' || text === 'info') return 'minor';
  if (text === 'style' || text === 'nitpick') return 'nit';
  return 'minor';
}

function lineOf(value: unknown): number | null {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isInteger(number) && number > 0 ? number : null;
}

function textOf(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

function findingOf(value: unknown, index: number): ReviewFinding | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const path = textOf(raw.path, 500).replace(/^\.\//, '');
  const body = textOf(raw.body, BODY_LIMIT);
  const title = textOf(raw.title, TITLE_LIMIT) || body.split('\n')[0].slice(0, TITLE_LIMIT);
  if (!path || !title) return null;
  return {
    id: `f${index + 1}`,
    path,
    line: lineOf(raw.line),
    severity: severityOf(raw.severity),
    title,
    body,
  };
}

/**
 * Reads the model's answer. The last json fence wins (a model may draft first), then a bare object.
 * Returns null when no answer holds a findings list, so the caller can show the raw text instead.
 */
export function parseReviewFindings(text: string): ParsedReview | null {
  for (const candidate of candidates(text)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object') continue;
    const { summary, findings } = parsed as { summary?: unknown; findings?: unknown };
    if (!Array.isArray(findings)) continue;
    const kept: ReviewFinding[] = [];
    for (const entry of findings) {
      if (kept.length >= MAX_REVIEW_FINDINGS) break;
      const finding = findingOf(entry, kept.length);
      if (finding) kept.push(finding);
    }
    return { summary: textOf(summary, BODY_LIMIT), findings: kept };
  }
  return null;
}

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * The lines GitHub accepts a review comment on, per file: every line of the new version that a
 * hunk shows (added or context). A deleted file has none.
 */
export function commentableLines(diff: string): Map<string, Set<number>> {
  const result = new Map<string, Set<number>>();
  let current: Set<number> | null = null;
  let next = 0;
  let inHunk = false;
  for (const raw of diff.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.startsWith('diff --git ')) {
      current = null;
      inHunk = false;
      continue;
    }
    if (!inHunk && line.startsWith('+++ ')) {
      const target = line.slice(4).trim();
      if (target === '/dev/null') {
        current = null;
      } else {
        const path = target.replace(/^b\//, '');
        current = result.get(path) ?? new Set<number>();
        result.set(path, current);
      }
      continue;
    }
    const hunk = HUNK.exec(line);
    if (hunk) {
      next = Number(hunk[1]);
      inHunk = true;
      continue;
    }
    if (!inHunk || !current) continue;
    if (line.startsWith('+') || line.startsWith(' ')) {
      current.add(next);
      next += 1;
    }
  }
  return result;
}

export interface PlannedReviewComment {
  path: string;
  line: number;
  side: 'RIGHT';
  body: string;
}

export interface PlannedReview {
  body: string;
  comments: PlannedReviewComment[];
}

function findingText(finding: ReviewFinding): string {
  const head = `**${SEVERITY_LABELS[finding.severity]}: ${finding.title}**`;
  return finding.body && finding.body !== finding.title ? `${head}\n\n${finding.body}` : head;
}

/**
 * Turns the findings the user kept into one GitHub review. A finding on a line the diff shows
 * becomes a line comment; the others go in the review's text under "Also noticed". With
 * `inline: false` every finding goes in the text (for when GitHub refuses the line comments).
 */
export function planPullRequestReview({
  summary,
  findings,
  diff = '',
  inline = true,
  canComment,
}: {
  summary: string;
  findings: ReviewFinding[];
  diff?: string;
  inline?: boolean;
  /** Decides per finding instead of reading the diff (for a preview made without it). */
  canComment?: (finding: ReviewFinding) => boolean;
}): PlannedReview {
  const lines = inline && !canComment ? commentableLines(diff) : null;
  const onLine = (finding: ReviewFinding): boolean =>
    inline &&
    finding.line !== null &&
    (canComment ? canComment(finding) : !!lines?.get(finding.path)?.has(finding.line));
  const comments: PlannedReviewComment[] = [];
  const rest: string[] = [];
  for (const finding of findings) {
    if (onLine(finding) && finding.line !== null) {
      comments.push({
        path: finding.path,
        line: finding.line,
        side: 'RIGHT',
        body: findingText(finding),
      });
    } else {
      const where = finding.line !== null ? `${finding.path}:${finding.line}` : finding.path;
      rest.push(`- \`${where}\` ${findingText(finding).replace(/\n/g, '\n  ')}`);
    }
  }
  const parts = [summary.trim()].filter(Boolean);
  if (rest.length > 0) parts.push(['### Also noticed', '', ...rest].join('\n'));
  return { body: parts.join('\n\n'), comments };
}

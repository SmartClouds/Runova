import type { GithubLogLine, GithubLogLineKind, GithubStepLog } from '../../../shared/apiTypes';

const ESC = String.fromCharCode(27);
/** Colours and the "erase line" codes GitLab puts after its section markers. */
const ANSI = new RegExp(`${ESC}\\[[0-9;?]*[A-Za-z]`, 'g');
const SECTION = /section_(start|end):\d+:[^\r\n[\]]+(?:\[[^\]]*\])?\r?/g;
/** Newer runners stamp every line: time, stream number, O or E, and + when it goes on the last. */
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z \d{2}[OE]([+ ]?)/;

/** A terminal shows only what was written after the last carriage return. */
function afterLastReturn(text: string): string {
  const parts = text.split('\r').filter((part) => part.replace(ANSI, '').trim());
  return parts.at(-1) ?? '';
}

function kindOf(text: string, opensSection: boolean): GithubLogLineKind {
  if (opensSection) return 'group';
  if (/^\$ /.test(text)) return 'command';
  if (/^(ERROR|FATAL)\b/.test(text)) return 'error';
  if (/^WARNING\b/.test(text)) return 'warning';
  return 'plain';
}

/** Cuts the trace into lines, without markers, colours, timestamps or overwritten progress bars. */
function traceLines(trace: string): GithubLogLine[] {
  const rows: string[] = [];
  for (const raw of trace.split('\n')) {
    const stamp = STAMP.exec(raw);
    const row = raw.slice(stamp?.[0].length ?? 0).replace(/\r$/, '');
    if (stamp?.[1] === '+' && rows.length > 0) rows[rows.length - 1] += row;
    else rows.push(row);
  }

  const lines: GithubLogLine[] = [];
  for (const row of rows) {
    let opensSection = false;
    const unmarked = row.replace(SECTION, (_match, which: string) => {
      opensSection = which === 'start';
      return '';
    });
    const text = afterLastReturn(unmarked).replace(ANSI, '').trimEnd();
    if (text) lines.push({ text, kind: kindOf(text, opensSection) });
  }
  return lines;
}

/**
 * A job's whole log as one step. GitLab has no steps, but its log is cut into sections (getting
 * the sources, the script, uploading artifacts), and each one becomes a group heading.
 */
export function parseJobTrace(trace: string, stepNumber: number): GithubStepLog {
  const lines = traceLines(trace);
  return {
    number: stepNumber,
    lines,
    errors: lines.filter((line) => line.kind === 'error').length,
    warnings: lines.filter((line) => line.kind === 'warning').length,
  };
}

/** The end of a log as plain text, which is where a failed job says what went wrong. */
export function logTail(trace: string, maxChars: number): string {
  const text = traceLines(trace)
    .map((line) => line.text)
    .join('\n')
    .trim();
  return text.length <= maxChars ? text : `...\n${text.slice(-maxChars).trim()}`;
}

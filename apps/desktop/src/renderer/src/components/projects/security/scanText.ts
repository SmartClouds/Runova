import type { ScannerRunStatus, SecurityScannerId } from '@runova/core';
import { getSecurityScanner, SECURITY_SCANNERS } from '@runova/core';

/**
 * Turns what the scanners print into something to read. Their output is written for a terminal:
 * every line opens with a timestamp and a level and closes with key=value fields. The log keeps
 * all of that; the one line a row shows does not.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVELS: Record<string, LogLevel> = {
  TRACE: 'debug',
  DEBUG: 'debug',
  INFO: 'info',
  WARN: 'warn',
  WARNING: 'warn',
  ERROR: 'error',
  FATAL: 'error',
};

const TIME = /^\s*(\d{4}[-/]\d\d[-/]\d\d[T ]\d\d:\d\d:\d\d\S*|\d\d:\d\d:\d\d(?:\.\d+)?)\s+/;
const LEVEL = /^\s*(TRACE|DEBUG|INFO|WARNING|WARN|ERROR|FATAL):?(?=\s)\s*/;
/** A trailing `file="a b.xml"`, the way structured loggers put their fields. */
const TRAILING_FIELD = /\s+[\w.-]+="[^"]*"\s*$/;

export interface LogLine {
  time: string | null;
  level: LogLevel | null;
  /** The level the way the scanner wrote it: "FATAL" also counts as an error. */
  label: string | null;
  text: string;
}

export function parseLogLine(line: string): LogLine {
  const time = TIME.exec(line);
  const afterTime = time ? line.slice(time[0].length) : line;
  const level = LEVEL.exec(afterTime);
  return {
    time: time?.[1] ?? null,
    level: level ? (LEVELS[level[1]] ?? null) : null,
    label: level?.[1] ?? null,
    text: level ? afterTime.slice(level[0].length) : afterTime,
  };
}

/** The sentence inside a log line, or nothing when the line is a piece of a JSON report. */
export function readableLine(line: string): string {
  const { level, text } = parseLogLine(line);
  let sentence = text.trim();
  if (/^[{[]["{[]/.test(sentence)) return '';
  if (level) {
    sentence = sentence.split('\t')[0].replace(/^\[[^\]]+\]\s*/, '');
    while (TRAILING_FIELD.test(sentence)) sentence = sentence.replace(TRAILING_FIELD, '');
  }
  return sentence.trim();
}

/**
 * The last error a scanner printed itself. Our own reason for a failure is a best guess from the
 * exit code, so this goes next to it.
 */
export function lastProblem(log: string | null): string | null {
  if (!log) return null;
  const lines = log.split('\n');
  for (let index = lines.length - 1; index >= 0; index--) {
    const { level, text } = parseLogLine(lines[index]);
    if (level !== 'error') continue;
    const problem = text
      .replace(/^Fatal error\s+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (problem) return problem;
  }
  return null;
}

/** A scanner's usual running time, read from the estimate its card shows. */
export function estimateMinutes(id: SecurityScannerId): { min: number; max: number } | null {
  const match = /(\d+) to (\d+) minutes/.exec(getSecurityScanner(id)?.estimate ?? '');
  return match ? { min: Number(match[1]), max: Number(match[2]) } : null;
}

/** The scanners in the order a run takes them, which is not the order they were ticked in. */
export function inRunOrder(ids: SecurityScannerId[]): SecurityScannerId[] {
  return SECURITY_SCANNERS.filter((scanner) => ids.includes(scanner.id)).map(({ id }) => id);
}

/**
 * Why a scanner has not started. The first phase runs side by side; after it they go one at a
 * time, so a later one waits for everything ahead of it.
 */
export function waitingFor(
  id: SecurityScannerId,
  selection: SecurityScannerId[],
  hasEnded: (id: SecurityScannerId) => boolean,
): string {
  const phase = getSecurityScanner(id)?.phase ?? 1;
  const order = inRunOrder(selection);
  const ahead = order
    .slice(0, order.indexOf(id))
    .filter((other) => phase > 1 && !hasEnded(other))
    .map(scannerName);
  if (ahead.length === 0) return 'Getting ready';
  return `Starts after ${ahead.length > 2 ? `${ahead.length} others` : ahead.join(' and ')}`;
}

export function scannerName(id: SecurityScannerId): string {
  return getSecurityScanner(id)?.name ?? id;
}

/** "Trivy", "Trivy and Bearer", "Semgrep, Trivy and Bearer". */
export function nameList(ids: SecurityScannerId[]): string {
  const names = ids.map(scannerName);
  if (names.length < 2) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function findingsLabel(count: number): string {
  if (count === 0) return 'No findings';
  return `${count} finding${count === 1 ? '' : 's'}`;
}

export const RUN_STATUS_LABEL: Record<Exclude<ScannerRunStatus, 'ok'>, string> = {
  failed: 'Failed',
  skipped: 'Skipped',
  cancelled: 'Cancelled',
  'timed-out': 'Timed out',
};

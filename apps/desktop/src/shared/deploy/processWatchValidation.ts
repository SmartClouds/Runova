import type { ProcessRule } from './protocol/generated/Runova.ServerCore.Contracts';

/**
 * The process watch's limits and wording (T038), shared by the main process, the window and the
 * fake core so all three hold the same rules as the core (ProcessWatchService, CoreHub).
 */

/** Evidence one review may mark (ProcessWatchService.MaxReview). */
export const MAX_REVIEW = 500;

/** A review note's length (ProcessWatchModel.MaxNote). */
export const MAX_NOTE = 500;

/** A container's full id: what Kill and Stop take. */
export const CONTAINER_ID = /^[0-9a-f]{64}$/;

/** A container's id or name, as the live tree takes it. */
export const CONTAINER_REF = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,255}$/;

export const PROCESS_RULES: readonly ProcessRule[] = [
  'webRuntimeShell',
  'inlineCode',
  'downloadToShell',
  'tempExecutable',
  'deletedExecutable',
  'minerName',
  'sustainedCpu',
  'poolConnection',
];

export function isProcessRule(value: unknown): value is ProcessRule {
  return typeof value === 'string' && (PROCESS_RULES as readonly string[]).includes(value);
}

export type NoteCheck = { ok: true; value?: string } | { ok: false; reason: string };

/** An optional note: trimmed, empty means none, and at most MAX_NOTE characters. */
export function checkReviewNote(note: string | undefined): NoteCheck {
  const trimmed = note?.trim() ?? '';
  if (trimmed.length === 0) return { ok: true };
  if (trimmed.length > MAX_NOTE) {
    return { ok: false, reason: `Keep the note under ${MAX_NOTE} characters.` };
  }
  return { ok: true, value: trimmed };
}

/** What a character the eye cannot see shows as: \n, \t, \r, or \xNN. */
function visible(text: string): string {
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (char === '\n') out += '\\n';
    else if (char === '\t') out += '\\t';
    else if (char === '\r') out += '\\r';
    else if (code < 0x20 || code === 0x7f || (code >= 0x80 && code < 0xa0)) {
      out += `\\x${code.toString(16).padStart(2, '0')}`;
    } else out += char;
  }
  return out;
}

/**
 * One argument as a person reads it: plain when it is plain, otherwise in single quotes the way a
 * shell would need it, with invisible characters spelled out. This is for reading and copying into
 * a report; nothing ever runs it.
 */
export function quoteArgument(arg: string): string {
  const shown = visible(arg);
  if (shown.length > 0 && /^[A-Za-z0-9_@%+=:,./-]+$/.test(shown)) return shown;
  return `'${shown.replace(/'/g, `'\\''`)}'`;
}

/**
 * A command line from its arguments, each one quoted as needed. A single argument is a title the
 * program gave itself (nginx and php-fpm write "nginx: worker process" over their arguments), so
 * it shows as it is, invisible characters still spelled out.
 */
export function commandLine(argv: readonly string[]): string {
  if (argv.length === 1) return visible(argv[0] ?? '');
  return argv.map(quoteArgument).join(' ');
}

/** The first characters of a command line, with an ellipsis when it was longer. */
export function shortCommandLine(argv: readonly string[], max = 120): string {
  const full = commandLine(argv);
  return full.length <= max ? full : `${full.slice(0, max - 1)}…`;
}

import type { ServerChangeKind } from './protocol/generated/Runova.ServerCore.Contracts';

/**
 * The Server changes card's rules (T037), shared by the form, main and the fake core, and
 * matching the core's: at most 500 changes accepted at once, and a note of one line.
 */

/** ServerChangesService.MaxAccept in the core. */
export const MAX_ACCEPT = 500;

/** ServerChangesModel.MaxNote in the core. */
export const MAX_NOTE = 500;

/** ServerChangesService.MaxPage in the core. */
export const MAX_PAGE = 200;

export const SERVER_CHANGE_KINDS: readonly ServerChangeKind[] = [
  'sshKey',
  'user',
  'sudo',
  'shadow',
  'cron',
  'unit',
  'preload',
  'setId',
  'sshConfig',
];

export function isServerChangeKind(value: unknown): value is ServerChangeKind {
  return typeof value === 'string' && (SERVER_CHANGE_KINDS as readonly string[]).includes(value);
}

export type NoteCheck = { ok: true; value: string | undefined } | { ok: false; reason: string };

/** The note is optional; when there is one it is a single line the core can keep. */
export function checkAcceptNote(note: string | undefined): NoteCheck {
  const value = note?.trim() ?? '';
  if (value.length === 0) return { ok: true, value: undefined };
  if (/[\r\n]/.test(value) || value.length > MAX_NOTE) {
    return { ok: false, reason: `The note must be one line of at most ${MAX_NOTE} characters.` };
  }
  return { ok: true, value };
}

/** OpenSSH's SHA256 fingerprint of a public key blob: "SHA256:" and unpadded base64. */
export const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/;

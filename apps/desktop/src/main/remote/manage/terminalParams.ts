import { ManageError } from './session';

/** The terminal a phone's call is about. */
export function sessionIdOf(params: unknown): string {
  const sessionId = (params as { sessionId?: unknown } | null | undefined)?.sessionId;
  if (typeof sessionId !== 'string' || sessionId.length === 0) {
    throw new ManageError('bad-params', 'Say which terminal.');
  }
  return sessionId;
}

import type { GitlabConnectionSummary } from '@shared/gitlabTypes';
import type { ChipTone } from '@/components/pageKit';

const DAY_MS = 86_400_000;
/** Long enough to ask an administrator for a new token, short enough to not be noise. */
const WARN_DAYS = 14;

export interface ConnectionState {
  tone: ChipTone;
  label: string;
  /** Something to do about it: a token that failed, ran out or is about to. */
  attention: boolean;
}

/** How a saved GitLab connection is doing, in a word or two. */
export function connectionState(
  connection: Pick<GitlabConnectionSummary, 'locked' | 'problem' | 'expiresAt'>,
  now = Date.now(),
): ConnectionState {
  if (connection.locked) return { tone: 'warning', label: 'Locked', attention: false };
  if (connection.problem) {
    return { tone: 'destructive', label: connection.problem, attention: true };
  }
  const end = connection.expiresAt ? Date.parse(connection.expiresAt) : Number.NaN;
  if (Number.isFinite(end)) {
    // GitLab ends a token at the start of its last day, in its own time zone.
    const days = Math.ceil((end - now) / DAY_MS);
    if (days <= 0) return { tone: 'destructive', label: 'Token expired', attention: true };
    if (days <= WARN_DAYS) {
      return {
        tone: 'warning',
        label: days === 1 ? 'Token ends tomorrow' : `Token ends in ${days} days`,
        attention: true,
      };
    }
  }
  return { tone: 'success', label: 'Connected', attention: false };
}

import type {
  ServerChangeAction,
  ServerChangeKind,
  ServerChangeStatus,
  ServerKeyInfo,
} from '@shared/deployServerChangesTypes';

/** The Server changes card's words (T037). */
export const CHANGES_TEXT = {
  title: 'Server changes',
  description:
    "The places attackers use to stay on a server, compared with a baseline every few minutes. Runova's own changes are left out and kept in the audit trail.",
  checkNow: 'Check now',
  checked: 'Checked the server. Nothing new.',
  checkedFound: (count: number) =>
    count === 1 ? '1 change is waiting.' : `${count} changes are waiting.`,
  waiting: 'Waiting',
  all: 'All',
  allKinds: 'All kinds',
  filterLabel: 'Kind of change',
  showLabel: 'Which changes',
  listLabel: 'Changes',
  emptyWaiting: (since: string | null) =>
    since
      ? `Nothing changed since the baseline was taken ${since}.`
      : 'The first check has not run yet. It takes the baseline without raising an alert.',
  emptyFiltered: 'No changes of this kind.',
  emptyAll: 'No changes have been found on this server yet.',
  watchedHeading: 'What the core watches',
  thisWasMe: 'This was me',
  thisWasMeAll: (count: number) => `This was me for all ${count} shown`,
  undo: 'Undo',
  showLines: 'Show the lines',
  hideLines: 'Hide the lines',
  older: 'Show older changes',
  acceptTitle: (count: number) =>
    count === 1 ? 'Was this change you?' : `Were these ${count} changes you?`,
  acceptBody:
    'The core takes them into its baseline and stops warning about them. The audit trail keeps who said so, and the note. If you are not sure, leave them waiting and look at the server first.',
  acceptNote: 'Note for the audit trail (optional)',
  acceptConfirm: 'Yes, this was me',
  accepted: (count: number) =>
    count === 1 ? 'Taken into the baseline.' : `${count} changes taken into the baseline.`,
  acceptStepUp: 'Confirm it is you to take these changes into the baseline.',
  undoTitle: 'Remove this SSH key?',
  undoBody: (key: ServerKeyInfo) =>
    `The core removes exactly one line from ${key.file}, the ${key.type} key ${key.fingerprint}${key.comment ? ` with the comment '${key.comment}'` : ''}, and keeps the file's owner and permissions. Anyone signing in with this key is locked out.`,
  undoConfirm: 'Remove the key',
  undone: 'The key was removed.',
  undoStepUp: (fingerprint: string) => `Confirm it is you to remove the key ${fingerprint}.`,
  resolvedBy: (who: string | undefined, when: string) => (who ? `${who}, ${when}` : when),
} as const;

export const KIND_TEXT: Record<ServerChangeKind, string> = {
  sshKey: 'SSH keys',
  user: 'Users',
  sudo: 'sudo',
  shadow: 'Passwords',
  cron: 'Cron',
  unit: 'Units',
  preload: 'Preload',
  setId: 'SUID files',
  sshConfig: 'SSH settings',
};

export const ACTION_TEXT: Record<ServerChangeAction, string> = {
  added: 'Added',
  removed: 'Removed',
  changed: 'Changed',
};

export const STATUS_TEXT: Record<ServerChangeStatus, string> = {
  pending: 'Waiting',
  accepted: 'This was me',
  undone: 'Undone',
  gone: 'Went back',
};

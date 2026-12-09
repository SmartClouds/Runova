import type { ProcessEvidenceInfo } from '@shared/deployProcessWatchTypes';

/** The words of the Suspicious processes card (T038). */
export const EVIDENCE_TEXT = {
  title: 'Suspicious processes',
  description:
    'Every minute the core looks at the processes in your containers and on the server. A website that starts a shell, or anything that looks like a crypto miner, is kept here with a snapshot of its process tree, even after it ends.',
  showLabel: 'Show',
  open: 'Open',
  all: 'All',
  listLabel: 'Suspicious processes',
  where: (row: Pick<ProcessEvidenceInfo, 'containerName'>) =>
    row.containerName ? `in ${row.containerName}` : 'on the server itself',
  seen: (times: number) => (times === 1 ? 'seen once' : `seen ${times} times`),
  running: 'Still running',
  ended: 'Ended',
  reviewed: 'Reviewed',
  reviewedBy: (by: string | undefined, when: string) =>
    by ? `Reviewed by ${by} ${when}` : `Reviewed ${when}`,
  emptyOpen:
    'Nothing suspicious waits for a look. The core checks every minute and keeps what it finds here.',
  emptyAll: 'The process watch has not flagged anything yet.',
  details: 'Details',
  hide: 'Hide',
  snapshotHeading: 'The process tree when it was flagged',
  snapshotMissing: 'The snapshot of this one could not be read.',
  stop: 'Stop container',
  stopTitle: (name: string) => `Stop ${name}?`,
  stopBody: (name: string) =>
    `The site served by ${name} goes down until you start it again. Everything running in it stops, the suspicious process included. Do this when killing the process is not enough, for example when it keeps coming back.`,
  stopConfirm: 'Stop container',
  markReviewed: 'Mark reviewed',
  markAllReviewed: (count: number) => `Mark all ${count} reviewed`,
  reviewTitle: (count: number) =>
    count === 1 ? 'Mark this as reviewed?' : `Mark ${count} pieces of evidence as reviewed?`,
  reviewBody:
    'The alert closes once nothing open is left for that container. The evidence stays here for 90 days. If the same thing runs again, it opens again.',
  reviewNote: 'What did you find or do? (optional)',
  reviewConfirm: 'Mark reviewed',
  reviewed1: (count: number) =>
    count === 1 ? 'Marked as reviewed.' : `Marked ${count} as reviewed.`,
  lastCheck: (when: string) => `Last checked ${when}.`,
} as const;

import type { ProcessNodeInfo } from '@shared/deployProcessWatchTypes';

/** The words of the process views (T038), in one place so the tests and the views agree. */
export const PROCESS_TEXT = {
  treeLabel: 'Processes',
  main: 'Main process',
  kill: 'Kill',
  killLabel: (node: Pick<ProcessNodeInfo, 'name' | 'pid'>) => `Kill ${node.name} (PID ${node.pid})`,
  killTitle: (node: Pick<ProcessNodeInfo, 'name' | 'pid'>) =>
    `Kill ${node.name} (PID ${node.pid})?`,
  killBody: (container: string | undefined) =>
    container
      ? `It stops at once, with no chance to clean up. ${container} and its main process keep running, so the site stays up. A process it started may keep running too.`
      : 'It stops at once, with no chance to clean up. A process it started may keep running.',
  killConfirm: 'Kill process',
  copyCommand: 'Copy command line',
  cutShort: 'The command line was cut short by the core.',
  connections: 'Connections',
  cpu: (share: number) => `${Math.round(share * 100)}% CPU`,
  user: (node: Pick<ProcessNodeInfo, 'user' | 'uid'>) =>
    node.user ?? (node.uid !== undefined ? `uid ${node.uid}` : 'unknown user'),
  adminsOnly:
    'Reading processes is for Admins, since a command line can hold a password or a token.',
  empty: 'No processes to show. The container may have just stopped.',
  truncated:
    'The tree was too big to show in full. The flagged processes and their parents are kept.',
  readAt: (ago: string) => `Read ${ago}.`,
  refresh: 'Refresh',
  noCommand: '(no command line)',
} as const;

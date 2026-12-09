import { commandLine } from '../../../shared/deploy/processWatchValidation';
import type {
  ProcessEvidenceInfo,
  ProcessNodeInfo,
  ProcessTreeInfo,
} from '../../../shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import type { DeployAccess } from '../../../shared/deployTypes';
import type { DeployProcessWatch } from '../../deploy/processWatch/service';
import { serverId as checkServer } from '../../ipc/deploy';
import { roleOf } from './cloudflareOriginMethods';
import { ManageError, type ManageMethods } from './session';

/** What the phone's suspicious processes screen needs from the rest of the app (T038). */
export interface ManageProcessEvidenceDeps {
  access(serverId: string): Promise<DeployAccess>;
  processes: Pick<DeployProcessWatch, 'evidence'>;
}

/** How many of the newest pieces of evidence come with their snapshot tree. */
const PHONE_TREES = 5;
/** How many pieces of evidence the phone lists at most. */
const PHONE_ITEMS = 50;
/** The core keeps a snapshot to this many processes; the phone never takes more. */
const MAX_NODES = 300;

const ADMINS_ONLY =
  'Only an Admin or the Owner can see suspicious processes, since command lines can hold secrets.';

function field(params: unknown, name: string): unknown {
  return (params as Record<string, unknown> | null | undefined)?.[name];
}

async function run<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ManageError) throw error;
    throw new ManageError('failed', (error as Error).message);
  }
}

function nodeView(node: ProcessNodeInfo) {
  return {
    pid: node.pid,
    parentPid: node.parentPid,
    name: node.name,
    user: node.user ?? null,
    cpu: node.cpuPercent ?? null,
    commandLine: commandLine(node.argv),
    cutShort: node.argvTruncated,
    reasons: node.reasons.map((reason) => reason.text),
    flagged: node.reasons.length > 0,
    main: node.main,
    connections: node.connections.map(
      (connection) =>
        `${connection.local} → ${connection.remote}${connection.established ? '' : ' (not connected)'}`,
    ),
  };
}

function treeView(tree: ProcessTreeInfo) {
  return {
    nodes: tree.nodes.slice(0, MAX_NODES).map(nodeView),
    truncated: tree.truncated || tree.nodes.length > MAX_NODES,
    problem: tree.problem ?? null,
    readAt: tree.readAtUnixMs,
  };
}

function itemView(item: ProcessEvidenceInfo, tree: ProcessTreeInfo | undefined) {
  return {
    id: item.id,
    where: item.containerName ?? null,
    processName: item.processName,
    pid: item.pid,
    reasons: item.reasons.map((reason) => reason.text),
    firstSeen: item.firstSeenAtUnixMs,
    lastSeen: item.lastSeenAtUnixMs,
    occurrences: item.occurrences,
    stillRunning: item.stillRunning,
    tree: tree ? treeView(tree) : null,
  };
}

/**
 * Suspicious processes on a server for a phone (T038), through the desktop's own process watch
 * service. Read only: the open evidence, newest first, and the snapshot tree of the newest few,
 * each command line as one quoted string. An Admin's or the Owner's, as on the computer, since a
 * command line can hold a secret. Kill, Stop and Mark reviewed stay on the computer.
 */
export function processEvidenceMethods(deps: ManageProcessEvidenceDeps): ManageMethods['calls'] {
  return {
    'deploy.processEvidence': async (params) => {
      let id: string;
      try {
        id = checkServer(field(params, 'serverId'));
      } catch (error) {
        throw new ManageError('bad-params', (error as Error).message);
      }
      const access = await run(() => deps.access(id));
      const role = access.state === 'signed-in' ? roleOf(access) : null;
      if (role !== 'owner' && role !== 'admin') throw new ManageError('forbidden', ADMINS_ONLY);
      const report = await run(() => deps.processes.evidence({ serverId: id }));
      const open = report.items
        .filter((item) => item.status === 'open')
        .sort((a, b) => b.lastSeenAtUnixMs - a.lastSeenAtUnixMs)
        .slice(0, PHONE_ITEMS);
      const trees = await Promise.all(
        open.slice(0, PHONE_TREES).map((item) =>
          deps.processes
            .evidence({ serverId: id, id: item.id })
            .then((one) => one.items.find((row) => row.id === item.id)?.snapshot)
            // One snapshot that cannot be read leaves the rest of the list standing.
            .catch(() => undefined),
        ),
      );
      return {
        openCount: report.openCount,
        problem: report.problem ?? null,
        lastCheck: report.lastCheckAtUnixMs ?? null,
        items: open.map((item, index) => itemView(item, trees[index])),
      };
    },
  };
}

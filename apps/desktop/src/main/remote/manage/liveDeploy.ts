import { liveDeployService } from '../../deploy/liveServices';
import { DeployProcessWatch } from '../../deploy/processWatch/service';
import type { ManageDeployDeps } from './deployMethods';
import type { ManageProcessEvidenceDeps } from './processEvidenceMethods';
import type { ManageSshGuardDeps } from './sshGuardMethods';
import type { ManageTrafficDeps } from './trafficMethods';

const SERVER_READ_TIMEOUT_MS = 12_000;
const BACKUP_RUNS = 1;
const ALERT_LIMIT = 100;

/** The same service instances the Deploy pages use, so a phone goes through their tunnels. */
export const liveDeploy: ManageDeployDeps = {
  servers: () => liveDeployService('deploy').listServers(),
  connection: (id) => liveDeployService('deploy').connection(id),
  health: (id) => liveDeployService('deploy').health(id),
  containers: (id) => liveDeployService('docker').listContainers(id),
  stacks: (id) => liveDeployService('stacks').list(id),
  alerts: (id) =>
    liveDeployService('system').alerts(id, { includeResolved: false, limit: ALERT_LIMIT }),
  certificates: (id) => liveDeployService('sites').certificates(id),
  exposure: (id) => liveDeployService('firewall').exposure(id),
  backups: (id) => liveDeployService('backups').runs(id, BACKUP_RUNS),
  containerAction: (serverId, containerId, action) =>
    liveDeployService('docker').act({ serverId, containerId, action }),
  logs: (serverId, containerId, tail) =>
    liveDeployService('docker').logTail({ serverId, containerId, tail }),
  stackAction: (id, stack, action) => liveDeployService('stacks').action(id, stack, action),
  redeploy: (id, stack, revision) => liveDeployService('stacks').deploy(id, stack, revision),
  now: Date.now,
  timeoutMs: SERVER_READ_TIMEOUT_MS,
};

/** Website traffic and attacks (E111), through the service the Traffic section uses. */
export const liveTraffic: ManageTrafficDeps = {
  access: (id) => liveDeployService('deploy').access(id),
  traffic: {
    status: (id) => liveDeployService('traffic').status(id),
    report: (input) => liveDeployService('traffic').report(input),
    dimension: (input) => liveDeployService('traffic').dimension(input),
    saveSettings: (input) => liveDeployService('traffic').saveSettings(input),
    saveAttackSettings: (input) => liveDeployService('traffic').saveAttackSettings(input),
    attacks: (input) => liveDeployService('traffic').attacks(input),
    attack: (input) => liveDeployService('traffic').attack(input),
    blocked: (id) => liveDeployService('traffic').blocked(id),
    block: (input) => liveDeployService('traffic').block(input),
    unblock: (input) => liveDeployService('traffic').unblock(input),
  },
  now: Date.now,
};

/** Wrong SSH passwords and the blocks at the firewall (T031), through the Security tab's service. */
export const liveSshGuard: ManageSshGuardDeps = {
  access: (id) => liveDeployService('deploy').access(id),
  guard: {
    attempts: (id) => liveDeployService('sshGuard').attempts(id),
    blocks: (id) => liveDeployService('sshGuard').blocks(id),
    block: (input) => liveDeployService('sshGuard').block(input),
    unblock: (input) => liveDeployService('sshGuard').unblock(input),
    signIns: (input) => liveDeployService('sshGuard').signIns(input),
  },
};

let processWatch: DeployProcessWatch | undefined;

/**
 * Suspicious processes (T038), read only, through the same tunnels and roles as the Deploy pages.
 * Made on first use, once Deploy has started, since the service keeps no state of its own.
 */
function liveProcesses(): DeployProcessWatch {
  if (!processWatch) {
    const deploy = liveDeployService('deploy');
    processWatch = new DeployProcessWatch({
      links: deploy.links,
      roles: (id) => deploy.roles(id),
    });
  }
  return processWatch;
}

export const liveProcessWatch: ManageProcessEvidenceDeps = {
  access: (id) => liveDeployService('deploy').access(id),
  processes: {
    evidence: (input) => liveProcesses().evidence(input),
  },
};

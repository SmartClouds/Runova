import type {
  SshAttemptAddressInfo,
  SshAttemptsInfo,
  SshBlockInfo,
  SshSignInInfo,
} from '../../../shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { methodText } from '../../../shared/deploy/sshSignInText';
import { countryName } from '../../../shared/deploy/trafficFormat';
import type { DeployAccess } from '../../../shared/deployTypes';
import type { DeploySshGuard } from '../../deploy/sshGuard/service';
import { serverId as checkServer } from '../../ipc/deploy';
import { deploySshGuardInputs as inputs } from '../../ipc/deploySshGuard';
import { roleOf } from './cloudflareOriginMethods';
import { ManageError, type ManageMethods } from './session';

/** What the phone's SSH sign-ins screen needs from the rest of the app. */
export interface ManageSshGuardDeps {
  access(serverId: string): Promise<DeployAccess>;
  guard: Pick<DeploySshGuard, 'attempts' | 'blocks' | 'block' | 'unblock' | 'signIns'>;
}

const PHONE_REASON = 'Blocked from the phone';
/** How many of the newest sign-ins the phone lists (T033). */
const PHONE_SIGN_INS = 20;

function field(params: unknown, name: string): unknown {
  return (params as Record<string, unknown> | null | undefined)?.[name];
}

function checked<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw new ManageError('bad-params', (error as Error).message);
  }
}

async function run<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ManageError) throw error;
    throw new ManageError('failed', (error as Error).message);
  }
}

function addressView(row: SshAttemptAddressInfo) {
  return {
    address: row.address,
    count: row.count,
    lastSeen: row.lastAtUnixMs,
    country: row.country ?? null,
    countryName: row.country ? countryName(row.country) : null,
    blockId: row.blockId ?? null,
    blockedUntil: row.blockedUntilUnixMs ?? null,
  };
}

function blockView(block: SshBlockInfo) {
  return {
    id: block.id,
    address: block.address,
    reason: block.reason,
    automatic: block.automatic,
    createdBy: block.createdBy ?? null,
    createdAt: block.createdAtUnixMs,
    expiresAt: block.expiresAtUnixMs,
    ports: block.ports,
    countryName: block.country ? countryName(block.country) : null,
  };
}

/** A sign-in for the phone (T033): new place or not, since the phone lists rather than explains. */
function signInView(row: SshSignInInfo) {
  return {
    user: row.user,
    method: methodText(row.method),
    address: row.address,
    country: row.country ?? null,
    countryName: row.country ? countryName(row.country) : null,
    newPlace: row.place !== 'known' && !row.fromApp && !row.trusted,
    fromApp: row.fromApp,
    trusted: row.trusted,
    at: row.atUnixMs,
  };
}

function attemptsView(info: SshAttemptsInfo) {
  return {
    last24Hours: info.last24Hours,
    last7Days: info.last7Days,
    passwordsAccepted: info.passwordsAccepted ?? null,
    firewall: info.firewall,
    firewallActive: info.firewallActive,
    enabled: info.settings.enabled,
    attempts: info.settings.attempts,
    windowMinutes: info.settings.windowMinutes,
    blockMinutes: info.settings.blockMinutes,
    autoBlock: info.settings.autoBlock,
    readProblem: info.readProblem ?? null,
    addresses: info.addresses.map(addressView),
    users: info.users.map((user) => ({ userName: user.userName, count: user.count })),
  };
}

/**
 * Wrong SSH passwords on a server for a phone (T031), through the desktop's own SSH guard service
 * and the checks its IPC makes. The phone reads the attempts, the blocked list and the newest
 * sign-ins (T033) in one call, and
 * blocks or unblocks one address. The settings and auto-block (an Owner's, with a step-up) stay on
 * the computer.
 */
export function sshGuardMethods(deps: ManageSshGuardDeps): ManageMethods['calls'] {
  const { guard } = deps;
  return {
    'deploy.sshAttempts': async (params) => {
      const id = checked(() => checkServer(field(params, 'serverId')));
      const [access, info, blocks, signIns] = await run(() =>
        Promise.all([
          deps.access(id),
          guard.attempts(id),
          guard.blocks(id),
          // A core from before T033 has no sign-ins; the attempts still show.
          guard
            .signIns({ serverId: id, limit: PHONE_SIGN_INS })
            .then((read) => read.items)
            .catch(() => [] as SshSignInInfo[]),
        ]),
      );
      return {
        role: roleOf(access),
        ...attemptsView(info),
        blocks: blocks.map(blockView),
        signIns: signIns.map(signInView),
      };
    },
    'deploy.sshBlock': async (params) => {
      const input = checked(() =>
        inputs.blockInput({
          serverId: field(params, 'serverId'),
          address: field(params, 'address'),
          reason: PHONE_REASON,
        }),
      );
      const result = await run(() => guard.block(input));
      if (result.problems.length > 0) {
        throw new ManageError('bad-params', result.problems.join(' '));
      }
      const address = result.blocked?.address ?? input.address.trim();
      return { ok: true, message: `Blocked ${address} from SSH. The block ends by itself.` };
    },
    'deploy.sshUnblock': async (params) => {
      const input = checked(() => inputs.unblockInput(params));
      const problems = await run(() => guard.unblock(input));
      if (problems.length > 0) throw new ManageError('failed', problems.join(' '));
      return { ok: true, message: 'Unblocked. That address can reach SSH again.' };
    },
  };
}

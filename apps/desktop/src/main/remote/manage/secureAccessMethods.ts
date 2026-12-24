import { cloudflareErrorMessage } from '../../../shared/cloudflareErrors';
import { coreErrorCode, coreErrorMessage } from '../../../shared/coreErrors';
import type { DeployAccess } from '../../../shared/deployTypes';
import type { SecureAccessPlan, SecureAccessRun } from '../../../shared/secureAccessTypes';
import type { SecureAccess } from '../../deploy/secureAccess/service';
import { serverId, stepUpInput } from '../../ipc/deploy';
import { startInput } from '../../ipc/secureAccess';
import { roleOf } from './cloudflareOriginMethods';
import { ManageError, type ManageMethods } from './session';

/** What secure access needs from the rest of the app. */
export interface ManageSecureAccessDeps {
  access(serverId: string): Promise<DeployAccess>;
  secureAccess: Pick<SecureAccess, 'plan' | 'check' | 'checkName' | 'start' | 'turnOff' | 'status'>;
}

/** An error in words, whichever of the two put a code in it. */
const words = (error: unknown) => cloudflareErrorMessage(new Error(coreErrorMessage(error)));

function field(params: unknown, name: string): unknown {
  return (params as Record<string, unknown> | null | undefined)?.[name];
}

function checked<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw new ManageError('bad-params', words(error));
  }
}

async function run<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ManageError) throw error;
    throw new ManageError('failed', words(error));
  }
}

/** The run as a phone shows it: its steps and why it stopped, without the zone's id. */
function runView(live: SecureAccessRun) {
  return {
    kind: live.kind,
    state: live.state,
    domain: live.domain,
    ssh: live.choice?.ssh ?? null,
    error: live.error ? words(new Error(live.error)) : null,
    steps: live.steps.map(({ id, state, note }) => ({ id, state, note: note ?? null })),
  };
}

function planView(plan: SecureAccessPlan) {
  return {
    state: plan.state,
    cloudflare: plan.cloudflare,
    zones: plan.zones.map(({ name }) => name),
    suggestedLabel: plan.suggestedLabel,
    sshWay: plan.sshWay,
    risks: plan.risks.map(({ kind, name }) => ({ kind, name })),
    canCloseSsh: plan.canCloseSsh,
    problem: plan.problem === null ? null : words(new Error(plan.problem)),
    now: plan.now,
  };
}

const serverOf = (params: unknown) => checked(() => serverId(field(params, 'serverId')));

/** Starts a run, or hands back the core's question for a password when it wants one first. */
async function launch(work: () => Promise<SecureAccessRun>) {
  try {
    return { run: runView(await work()), proof: null };
  } catch (error) {
    if (coreErrorCode(error) === 'stepUpRequired') return { run: null, proof: words(error) };
    throw new ManageError('failed', words(error));
  }
}

/**
 * Secure access (E186) for a phone (E187). The computer does all of it: the phone asks for a name
 * in a domain, follows the steps and can take it down again. A run started here is the one the
 * card on the computer shows, and the proof that the domain works is made from the computer, since
 * that is the machine that has to get in.
 */
export function secureAccessMethods(deps: ManageSecureAccessDeps): ManageMethods['calls'] {
  const { secureAccess } = deps;

  async function zoneIn(plan: SecureAccessPlan, params: unknown): Promise<string> {
    const zone = plan.zones.find(({ name }) => name === field(params, 'zone'));
    if (!zone) throw new ManageError('bad-params', 'That domain is not in Cloudflare any more.');
    return zone.id;
  }

  return {
    'cloudflare.secureAccess': async (params) => {
      const id = serverOf(params);
      const access = await run(() => deps.access(id));
      const live = secureAccess.status(id);
      // Reading the server while a run changes it only slows both down.
      const reading = live?.state !== 'running' && access.state === 'signed-in';
      const [plan, problem] = reading
        ? await secureAccess.plan(id).then(
            (read) => [planView(read), null] as const,
            (error) => [null, words(error)] as const,
          )
        : [null, null];
      return {
        role: roleOf(access),
        signedIn: access.state === 'signed-in',
        plan,
        problem,
        run: live ? runView(live) : null,
      };
    },
    'cloudflare.secureAccessName': async (params) => {
      const id = serverOf(params);
      const label = field(params, 'label');
      if (typeof label !== 'string' || label.length > 253) {
        throw new ManageError('bad-params', 'That name is too long.');
      }
      return run(async () => {
        const zoneId = await zoneIn(await secureAccess.plan(id), params);
        const { state, message } = await secureAccess.checkName({ serverId: id, zoneId, label });
        return { state, message };
      });
    },
    'cloudflare.secureAccessStart': async (params) => {
      const id = serverOf(params);
      const closeSsh = field(params, 'closeSsh');
      if (typeof closeSsh !== 'boolean') {
        throw new ManageError('bad-params', 'Choose what happens to SSH.');
      }
      const plan = await run(() => secureAccess.plan(id));
      const zoneId = await zoneIn(plan, params);
      const input = checked(() =>
        startInput({
          ...(params as object),
          zoneId,
          ssh: closeSsh && plan.canCloseSsh ? plan.sshWay : 'open',
        }),
      );
      return launch(() => secureAccess.start(input));
    },
    'cloudflare.secureAccessRetry': async (params) => {
      const proof = checked(() => stepUpInput(params));
      const last = secureAccess.status(proof.serverId);
      if (last?.state !== 'failed') {
        throw new ManageError('failed', 'There is nothing to try again here.');
      }
      const { choice } = last;
      return launch(() =>
        choice ? secureAccess.start({ ...proof, ...choice }) : secureAccess.turnOff(proof),
      );
    },
    'cloudflare.secureAccessOff': async (params) => {
      const proof = checked(() => stepUpInput(params));
      return launch(() => secureAccess.turnOff(proof));
    },
    'cloudflare.secureAccessCheck': async (params) => {
      const id = serverOf(params);
      return { plan: planView(await run(() => secureAccess.check(id))) };
    },
  };
}

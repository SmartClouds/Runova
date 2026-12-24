import type { CloudflareDnsRecord, CloudflareZone } from '../../../shared/cloudflareTypes';
import { encodeCoreError } from '../../../shared/coreErrors';
import type {
  CloudflareTunnelStatus,
  CoreDomainMode,
  CoreDomainStatus,
  FirewallChangeSetInfo,
  JobInfo,
} from '../../../shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import type { ICoreHub } from '../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import type { DeployCoreDomainInfo } from '../../../shared/deployCoreDomainTypes';
import type {
  SecureAccessNameCheck,
  SecureAccessNameInput,
  SecureAccessNow,
  SecureAccessOffInput,
  SecureAccessPlan,
  SecureAccessRisk,
  SecureAccessRun,
  SecureAccessStartInput,
  SecureAccessStep,
  SecureAccessStepId,
} from '../../../shared/secureAccessTypes';
import type { CloudflareService } from '../cloudflare/service';
import { type CloudflareTunnelOps, slug, tunnelTarget } from '../cloudflare/tunnel';
import { callCore, type OnLinkConnection } from '../coreCalls';
import type { DeployCoreDomain } from '../coreDomain/service';
import type { DeployFirewall } from '../firewall';
import type { CoreLinks } from '../live/coreLinks';
import { firewallOnChanges, freeLabel, labelProblem, otherWebServers, sitesAtRisk } from './plan';

/**
 * Secure access (E186): one domain behind the Cloudflare Tunnel, the ports closed, one button.
 * It puts what the Security and Firewall pages do step by step in the one order that cannot lock
 * anyone out: everything is made and proven first, over a real sign-in through the domain, and
 * only then does a port close. SSH closes last. Each firewall change is kept over a new
 * connection of the kind that has to work from then on, or put back at once; the core's own timer
 * does the same if this computer goes away.
 *
 * Each step looks at what is there, so starting again after a failure goes on from where it
 * stopped. The person's password stays in memory for the length of the run and nowhere else.
 */

export interface SecureAccessDeps {
  tunnel: Pick<
    CloudflareTunnelOps,
    | 'status'
    | 'names'
    | 'setUp'
    | 'claim'
    | 'release'
    | 'route'
    | 'closePorts'
    | 'previewSsh'
    | 'probeSsh'
    | 'applySsh'
    | 'previewOff'
    | 'turnOff'
    | 'cleanUp'
    | 'breakGlass'
    | 'useSshRoute'
  >;
  coreDomain: Pick<DeployCoreDomain, 'status' | 'enable' | 'disable' | 'check'>;
  firewall: Pick<DeployFirewall, 'status' | 'exposure' | 'apply' | 'confirm' | 'revert'>;
  cloudflare: Pick<CloudflareService, 'status' | 'allZones' | 'listRecords' | 'useApi'>;
  links: Pick<CoreLinks, 'call'>;
  roles: (serverId: string) => string[] | null;
  onLinkConnection: OnLinkConnection;
  withCoreDomainHub: <T>(serverId: string, work: (hub: ICoreHub) => Promise<T>) => Promise<T>;
  serverName: (serverId: string) => Promise<string>;
  /** The developer's own core, which has no SSH to check. */
  isDevHost: (serverId: string) => boolean;
  changed: (run: SecureAccessRun) => void;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  /** How long the domain gets to answer, 3 minutes unless an e2e run cannot wait that long. */
  proofMs?: number;
}

const ON_STEPS: readonly SecureAccessStepId[] = [
  'check',
  'nginx',
  'tunnel',
  'domain',
  'proof',
  'ports',
  'ssh',
];
const OFF_STEPS: readonly SecureAccessStepId[] = ['check', 'reopen', 'domainOff', 'cleanUp'];

const PROOF_MS = 3 * 60_000;
const PROOF_EVERY_MS = 5_000;
const SSH_PROBE_MS = 2 * 60_000;
const JOB_MS = 15 * 60_000;
const JOB_EVERY_MS = 1_000;
/** Reads of a job that may fail in a row while the link comes back. */
const JOB_READ_FAILURES = 30;
/** A step-up has to last for most of the run. */
const STEP_UP_LEFT_MS = 5 * 60_000;
const REOPEN_SSH_MINUTES = 15;

/** What was there before the first run, for an undo. */
interface Before {
  tunnelOn: boolean;
  domain: { domain: string; mode: CoreDomainMode; sources: string[] } | null;
}

interface Proof {
  password?: string;
}

interface Live {
  run: SecureAccessRun;
  before: Before | null;
  done: Promise<void>;
}

/** What a step says when it leaves things as they are. */
type StepResult = { skipped: string } | { note: string } | undefined;

function words(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function list(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return names.length > 4
    ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

function portsClosed(status: CloudflareTunnelStatus): boolean {
  return (
    status.enabled &&
    (status.state === 'connected' || status.state === 'drifted' || status.state === 'down')
  );
}

export class SecureAccess {
  private readonly live = new Map<string, Live>();
  private readonly now: () => number;
  private readonly wait: (ms: number) => Promise<void>;

  constructor(private readonly deps: SecureAccessDeps) {
    this.now = deps.now ?? Date.now;
    this.wait = deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** The run on a server, going on or the last one; null when there was none. */
  status(serverId: string): SecureAccessRun | null {
    const live = this.live.get(serverId);
    return live ? structuredClone(live.run) : null;
  }

  /** The run once it has ended. */
  async finished(serverId: string): Promise<SecureAccessRun | null> {
    await this.live.get(serverId)?.done;
    return this.status(serverId);
  }

  async plan(serverId: string): Promise<SecureAccessPlan> {
    const [tunnel, core] = await Promise.all([
      this.deps.tunnel.status(serverId),
      this.deps.coreDomain.status(serverId),
    ]);
    return this.describe(serverId, tunnel, core);
  }

  /** The plan again, after a new check of the domain from this computer. */
  async check(serverId: string): Promise<SecureAccessPlan> {
    const [tunnel, core] = await Promise.all([
      this.deps.tunnel.status(serverId),
      this.deps.coreDomain.check(serverId),
    ]);
    return this.describe(serverId, tunnel, core);
  }

  async checkName(input: SecureAccessNameInput): Promise<SecureAccessNameCheck> {
    const problem = labelProblem(input.label);
    if (problem) return { state: 'invalid', message: problem };
    const zone = (await this.deps.cloudflare.allZones()).find(({ id }) => id === input.zoneId);
    if (!zone) return { state: 'invalid', message: 'That domain is not in Cloudflare any more.' };
    const [tunnel, core, records] = await Promise.all([
      this.deps.tunnel.status(input.serverId),
      this.core(input.serverId, (hub) => hub.getCoreDomain()),
      this.deps.cloudflare.listRecords(zone.id),
    ]);
    return this.nameState(input.serverId, `${input.label}.${zone.name}`, tunnel, core, records);
  }

  /** Starts, or goes on after a failure. A run that is going on is answered with as it is. */
  async start(input: SecureAccessStartInput): Promise<SecureAccessRun> {
    const { serverId } = input;
    return this.begin(serverId, 'on', input, async (last) => {
      const zone = (await this.deps.cloudflare.allZones()).find(({ id }) => id === input.zoneId);
      if (!zone) throw new Error('That domain is not in Cloudflare any more. Pick another one.');
      const before = last?.run.kind === 'on' && last.run.state === 'failed' ? last.before : null;
      return {
        domain: `${input.label}.${zone.name}`,
        choice: {
          zoneId: input.zoneId,
          label: input.label,
          ssh: input.ssh,
          acceptRisks: input.acceptRisks,
        },
        before,
        work: (live) => this.turnOn(live, input, zone),
      };
    });
  }

  /** Turns it off, or undoes a run that stopped halfway. */
  async turnOff(input: SecureAccessOffInput): Promise<SecureAccessRun> {
    const { serverId } = input;
    return this.begin(serverId, 'off', input, async (last) => {
      const core = await this.core(serverId, (hub) => hub.getCoreDomain());
      // Only a run that stopped is undone; after one that finished, the domain just goes.
      const undo =
        last?.run.state === 'failed' ? { before: last.before, domain: last.run.domain } : null;
      return {
        domain: undo?.domain ?? core.domain ?? '',
        choice: null,
        before: undo?.before ?? null,
        work: (live) => this.takeDown(live, input),
      };
    });
  }

  private async begin(
    serverId: string,
    kind: SecureAccessRun['kind'],
    proof: { password?: string; totpCode?: string },
    prepare: (last: Live | undefined) => Promise<{
      domain: string;
      choice: SecureAccessRun['choice'];
      before: Before | null;
      work: (live: Live) => Promise<void>;
    }>,
  ): Promise<SecureAccessRun> {
    const going = () => {
      const live = this.live.get(serverId);
      return live?.run.state === 'running' ? structuredClone(live.run) : null;
    };
    const already = going();
    if (already) return already;
    await this.stepUp(serverId, proof);
    const { domain, choice, before, work } = await prepare(this.live.get(serverId));
    const meanwhile = going();
    if (meanwhile) return meanwhile;
    const live: Live = {
      run: {
        serverId,
        kind,
        state: 'running',
        domain,
        steps: (kind === 'on' ? ON_STEPS : OFF_STEPS).map((id) => ({ id, state: 'waiting' })),
        startedAt: this.now(),
        choice,
      },
      before,
      done: Promise.resolve(),
    };
    this.live.set(serverId, live);
    live.done = work(live).then(
      () => this.end(live, 'done'),
      (error: unknown) => {
        live.run.error = words(error);
        this.end(live, 'failed');
      },
    );
    return structuredClone(live.run);
  }

  private end(live: Live, state: 'done' | 'failed'): void {
    live.run.state = state;
    this.tell(live);
  }

  private tell(live: Live): void {
    this.deps.changed(structuredClone(live.run));
  }

  /** Only the Owner, and with a password given a moment ago: the core asks for both later on. */
  private async stepUp(
    serverId: string,
    proof: { password?: string; totpCode?: string },
  ): Promise<void> {
    const account = await this.core(serverId, (hub) => hub.getAccount());
    if (!account.roles.includes('owner')) {
      throw new Error(
        encodeCoreError(
          'forbidden',
          `Your role on this server (${account.roles.join(', ')}) cannot do that. Ask its Owner.`,
        ),
      );
    }
    if (proof.password || proof.totpCode) {
      await this.core(serverId, (hub) =>
        hub.stepUp({
          ...(proof.password ? { password: proof.password } : {}),
          ...(proof.totpCode ? { totpCode: proof.totpCode } : {}),
        }),
      );
    } else if ((account.stepUpUntilUnixMs ?? 0) < this.now() + STEP_UP_LEFT_MS) {
      throw new Error(
        encodeCoreError(
          'stepUpRequired',
          'Confirm your password (or a code from your authenticator app) to do this.',
        ),
      );
    }
  }

  private async step(
    live: Live,
    id: SecureAccessStepId,
    work: () => Promise<StepResult | undefined>,
  ): Promise<void> {
    const step = live.run.steps.find((candidate) => candidate.id === id) as SecureAccessStep;
    step.state = 'running';
    this.tell(live);
    try {
      const result = await work();
      step.state = result && 'skipped' in result ? 'skipped' : 'done';
      if (result) step.note = 'skipped' in result ? result.skipped : result.note;
    } catch (error) {
      step.state = 'failed';
      throw error;
    }
    this.tell(live);
  }

  // Turning it on

  private async turnOn(
    live: Live,
    input: SecureAccessStartInput,
    zone: CloudflareZone,
  ): Promise<void> {
    const { serverId } = input;
    const { domain } = live.run;
    const proof: Proof = input.password ? { password: input.password } : {};
    let sshHostname: string | null = null;
    let own = false;

    await this.step(live, 'check', async () => {
      const problem = labelProblem(input.label);
      if (problem) throw new Error(problem);
      const [tunnel, core, records] = await Promise.all([
        this.deps.tunnel.status(serverId),
        this.core(serverId, (hub) => hub.getCoreDomain()),
        this.deps.cloudflare.listRecords(zone.id),
      ]);
      live.before ??= {
        tunnelOn: tunnel.enabled,
        domain:
          core.enabled && core.domain
            ? { domain: core.domain, mode: core.mode ?? 'direct', sources: core.sources }
            : null,
      };
      if (tunnel.enabled && tunnel.accountTag !== zone.cloudflareAccountId) {
        throw new Error(
          `This server's tunnel is in another Cloudflare account than ${zone.name}. Pick a domain from that account, or turn the tunnel off first.`,
        );
      }
      const name = this.nameState(serverId, domain, tunnel, core, records);
      if (name.state !== 'free' && name.state !== 'own') throw new Error(name.message ?? '');
      own = name.state === 'own';
      if (input.ssh === 'cloudflare' && !tunnel.sshHostname) {
        const label = slug(`ssh-${await this.deps.serverName(serverId)}`);
        sshHostname = `${freeLabel(label, zone.name, records)}.${zone.name}`;
      }
      await this.nothingWaiting(serverId);
      if (tunnel.sshMode !== 'closed') await this.requireSsh(serverId);
      await this.askTunnels(zone);
      const taken = await this.nginxBlocker(serverId);
      if (taken) throw new Error(taken);
      return undefined;
    });

    await this.step(live, 'nginx', async () => {
      if (await this.nginxReady(serverId)) return undefined;
      const job = await this.core(serverId, (hub) => hub.installNginx());
      await this.jobDone(serverId, job, 'nginx could not be set up');
      return undefined;
    });

    await this.step(live, 'tunnel', async () => {
      const [tunnel, core] = await Promise.all([
        this.deps.tunnel.status(serverId),
        this.core(serverId, (hub) => hub.getCoreDomain()),
      ]);
      // The core starts no tunnel beside a domain that leads straight to the server.
      if (core.enabled && (core.mode ?? 'direct') === 'direct') {
        await this.deps.coreDomain.disable(serverId);
      }
      const claim = { domain, replace: own };
      const ssh = tunnel.sshHostname ?? sshHostname;
      if (tunnel.enabled && tunnel.connections > 0 && (!sshHostname || tunnel.sshHostname)) {
        await this.deps.tunnel.claim(serverId, claim);
      } else {
        const job = await this.deps.tunnel.setUp(
          { serverId, cloudflareAccountId: zone.cloudflareAccountId, sshHostname: ssh },
          claim,
        );
        await this.jobDone(serverId, job, 'The tunnel did not connect');
      }
      await this.deps.tunnel.route(serverId, ssh ? [ssh] : []);
      return undefined;
    });

    await this.step(live, 'domain', async () => {
      const core = await this.core(serverId, (hub) => hub.getCoreDomain());
      if (core.enabled && core.domain === domain && core.mode === 'cloudflare') return undefined;
      await this.deps.coreDomain.enable({
        serverId,
        domain,
        sources: live.before?.domain?.sources ?? [],
        mode: 'cloudflare',
        ...proof,
      });
      return undefined;
    });

    await this.step(live, 'proof', () => this.prove(serverId, domain));

    let portsLeft: string | null = null;
    await this.step(live, 'ports', async () => {
      const result = await this.closePorts(input, zone.cloudflareAccountId, proof);
      if (result && 'skipped' in result) portsLeft = result.skipped;
      return result;
    });

    await this.step(live, 'ssh', async () => {
      if (input.ssh === 'open') return { skipped: 'SSH stays open, as you chose.' };
      if (portsLeft) return { skipped: 'SSH stays open for as long as the web ports do.' };
      return this.closeSsh(serverId, input.ssh, proof);
    });
  }

  private nameState(
    serverId: string,
    domain: string,
    tunnel: CloudflareTunnelStatus,
    core: CoreDomainStatus,
    records: CloudflareDnsRecord[],
  ): SecureAccessNameCheck {
    const at = records.filter((record) => record.name === domain);
    const target = tunnel.tunnelId ? tunnelTarget(tunnel.tunnelId) : null;
    // A run that stopped after it took the old domain down still owns the name.
    const had = this.live.get(serverId)?.before?.domain?.domain;
    if (
      (core.enabled && core.domain === domain) ||
      had === domain ||
      (at.length > 0 && at.every((record) => record.type === 'CNAME' && record.content === target))
    ) {
      return { state: 'own', message: null };
    }
    return at.length === 0
      ? { state: 'free', message: null }
      : {
          state: 'taken',
          message: `${domain} already has a DNS record for something else. Pick another name.`,
        };
  }

  private async nothingWaiting(serverId: string): Promise<void> {
    if ((await this.deps.firewall.status(serverId)).pending) {
      throw new Error(
        'A firewall change is still waiting to be kept. Keep it or put it back under Firewall, then try again.',
      );
    }
  }

  /** Without an SSH login that works now, nothing could show that a firewall change is safe. */
  private async requireSsh(serverId: string): Promise<void> {
    if (this.deps.isDevHost(serverId)) return;
    let reason = 'the connection did not go over SSH';
    try {
      const connection = await this.deps.onLinkConnection(serverId, async (value) => value);
      if (connection) return;
    } catch (error) {
      reason = words(error);
    }
    throw new Error(
      `This computer cannot open SSH to the server right now (${reason}). Runova needs it to make sure you can still get in after each change, so nothing was changed.`,
    );
  }

  /** Asks Cloudflare for something harmless, so a missing permission shows before the start. */
  private async askTunnels(zone: CloudflareZone): Promise<void> {
    await this.deps.cloudflare.useApi(zone.accountId, 'tunnel', (api) =>
      api.zeroTrust.tunnels.cloudflared.list({
        account_id: zone.cloudflareAccountId,
        per_page: 1,
      }),
    );
  }

  /** Whether the token can put SSH behind Cloudflare Access, so this app keeps its terminals. */
  private async sshWay(zone: CloudflareZone): Promise<'cloudflare' | 'closed'> {
    try {
      await this.deps.cloudflare.useApi(zone.accountId, 'access', (api) =>
        api.zeroTrust.access.applications.list({ account_id: zone.cloudflareAccountId }),
      );
      return 'cloudflare';
    } catch {
      return 'closed';
    }
  }

  private async nginxReady(serverId: string): Promise<boolean> {
    const nginx = await this.core(serverId, (hub) => hub.getNginxStatus());
    return nginx.installed && nginx.running && nginx.managed;
  }

  /** Another web server on the port nginx would need. */
  private async nginxBlocker(serverId: string): Promise<string | null> {
    if (await this.nginxReady(serverId)) return null;
    const other = otherWebServers(await this.deps.firewall.exposure(serverId))[0];
    return other
      ? `${other.name} already answers on port ${other.port}, and Runova needs that port for nginx. Stop ${other.name} or move it to another port, then try again.`
      : null;
  }

  private async jobDone(serverId: string, started: JobInfo, what: string): Promise<void> {
    let job = started;
    let failures = 0;
    const deadline = this.now() + JOB_MS;
    while (job.state === 'running') {
      if (this.now() >= deadline) throw new Error(`${what}: it took too long.`);
      await this.wait(JOB_EVERY_MS);
      try {
        job = await this.core(serverId, (hub) => hub.getJob(started.id));
        failures = 0;
      } catch (error) {
        failures += 1;
        if (failures >= JOB_READ_FAILURES) throw error;
      }
    }
    if (job.state !== 'succeeded') {
      throw new Error(`${what}. ${job.error ?? 'Its log under Jobs says why.'}`);
    }
  }

  /** A signed check of the domain and a real sign-in through it, both from this computer. */
  private async prove(serverId: string, domain: string): Promise<undefined> {
    const deadline = this.now() + (this.deps.proofMs ?? PROOF_MS);
    for (;;) {
      let why: string;
      try {
        const { status, route, check } = await this.deps.coreDomain.check(serverId);
        if (check?.ok && route?.enabled) {
          await this.deps.withCoreDomainHub(serverId, (hub) => hub.getCoreDomain());
          return undefined;
        }
        why = check && !check.ok ? check.message : (status.error ?? `${domain} is not ready yet.`);
        const hopeless =
          (status.ready && !check) ||
          (check && !check.ok && (check.problem === 'clock' || check.problem === 'access-gate'));
        if (hopeless) {
          throw new Hopeless(check ? why : `This computer cannot reach the server over ${domain}.`);
        }
      } catch (error) {
        if (error instanceof Hopeless) throw this.unproven(error.message);
        why = words(error);
      }
      if (this.now() >= deadline) throw this.unproven(why);
      await this.wait(PROOF_EVERY_MS);
    }
  }

  private unproven(why: string): Error {
    return new Error(`${why} No port was closed, so you can still get in as before.`);
  }

  private async risks(
    serverId: string,
    cloudflareAccountId: string,
  ): Promise<{ risks: SecureAccessRisk[]; safe: string[] }> {
    const names = (await this.deps.tunnel.names(serverId)).filter(({ role }) => role === 'site');
    const zoneIds = new Set(names.flatMap(({ zoneId }) => (zoneId ? [zoneId] : [])));
    const records = new Map<string, CloudflareDnsRecord[]>();
    for (const id of zoneIds) records.set(id, await this.deps.cloudflare.listRecords(id));
    const sites = sitesAtRisk(names, records, cloudflareAccountId);
    const risky = new Set(sites.map(({ name }) => name));
    const others = otherWebServers(await this.deps.firewall.exposure(serverId));
    return {
      risks: [
        ...sites,
        ...others.map(
          ({ name, port }): SecureAccessRisk => ({
            kind: 'other-server',
            name: `${name} on port ${port}`,
          }),
        ),
      ],
      safe: names.map(({ domain }) => domain).filter((name) => !risky.has(name)),
    };
  }

  private async closePorts(
    { serverId, acceptRisks }: SecureAccessStartInput,
    cloudflareAccountId: string,
    proof: Proof,
  ): Promise<StepResult> {
    const { risks, safe } = await this.risks(serverId, cloudflareAccountId);
    if (risks.length > 0 && !acceptRisks) {
      return {
        skipped: `Ports 80 and 443 stay open, because ${list(risks.map(({ name }) => name))} would stop answering without them.`,
      };
    }
    const status = await this.deps.firewall.status(serverId);
    if (!status.installed || status.backend === 'none') {
      return {
        skipped:
          'This server has no firewall Runova can use, so its ports stay as they are. The domain works all the same.',
      };
    }
    const changes = firewallOnChanges(status, await this.deps.firewall.exposure(serverId));
    if (changes.length > 0) {
      await this.keep(
        serverId,
        await this.deps.firewall.apply({ serverId, changes, ...proof }),
        'ssh',
      );
    }
    // The sites move to the tunnel only now that it is known to work, and before their ports go.
    await this.deps.tunnel.route(serverId, safe);
    const { changeSet } = await this.deps.tunnel.closePorts(serverId, proof);
    if (changeSet) await this.keep(serverId, changeSet, 'ssh');
    return changes.length > 0
      ? {
          note: 'The firewall was off or let everyone in. It is on now, and every other port that answered still does.',
        }
      : undefined;
  }

  private async closeSsh(
    serverId: string,
    way: 'cloudflare' | 'closed',
    proof: Proof,
  ): Promise<StepResult> {
    const status = await this.deps.tunnel.status(serverId);
    if (status.sshMode !== 'open') return undefined;
    if (!status.watchesCoreDomain) {
      return {
        skipped:
          'SSH stays open. Update the server core first: this version cannot open SSH again by itself when the domain stops answering.',
      };
    }
    if (!status.breakGlassEnabled) {
      await this.deps.tunnel.breakGlass({
        serverId,
        enabled: true,
        delayMinutes: REOPEN_SSH_MINUTES,
      });
    }
    if (way === 'closed') {
      const preview = await this.deps.tunnel.previewSsh({ serverId, mode: 'closed' });
      const phrase = preview.firewall?.guard.confirmationPhrase;
      const { changeSet } = await this.deps.tunnel.applySsh({
        serverId,
        mode: 'closed',
        ...proof,
        ...(phrase ? { overrideConfirmation: phrase } : {}),
      });
      if (changeSet) await this.keep(serverId, changeSet, 'coreDomain');
      return undefined;
    }
    const deadline = this.now() + SSH_PROBE_MS;
    for (;;) {
      const probe = await this.deps.tunnel.probeSsh(serverId, 'cloudflare');
      if (probe.ok) break;
      if (this.now() >= deadline) throw new Error(`${probe.message} SSH stays open.`);
      await this.wait(PROOF_EVERY_MS);
    }
    try {
      const { changeSet } = await this.deps.tunnel.applySsh({
        serverId,
        mode: 'cloudflare',
        ...proof,
      });
      if (changeSet) await this.keep(serverId, changeSet, 'ssh');
    } catch (error) {
      await this.deps.tunnel.useSshRoute(serverId, null);
      throw error;
    }
    return undefined;
  }

  /** Keeps a firewall change over a new connection of the kind that has to work, or undoes it. */
  private async keep(
    serverId: string,
    change: FirewallChangeSetInfo,
    over: 'ssh' | 'coreDomain',
  ): Promise<void> {
    const decision = { serverId, changeSetId: change.id };
    try {
      await this.deps.firewall
        .confirm(decision, over)
        .catch(() => this.deps.firewall.confirm(decision, over));
    } catch (error) {
      // When this cannot get through either, the core's timer does it within the minute.
      await this.deps.firewall.revert(decision).catch(() => undefined);
      throw new Error(`${words(error)} Runova put the firewall back as it was.`);
    }
  }

  // Turning it off

  private async takeDown(live: Live, input: SecureAccessOffInput): Promise<void> {
    const { serverId } = input;
    const { before } = live;
    const { domain } = live.run;
    const proof: Proof = input.password ? { password: input.password } : {};
    // A tunnel that was there before the run that stopped is not this run's to take away.
    const keepTunnel = before?.tunnelOn === true;
    let sshHostname: string | undefined;

    await this.step(live, 'check', async () => {
      const tunnel = await this.deps.tunnel.status(serverId);
      sshHostname = tunnel.sshHostname;
      await this.nothingWaiting(serverId);
      if (!tunnel.enabled && !tunnel.tunnelId) return undefined;
      const zones = await this.deps.cloudflare.allZones();
      if (!zones.some((zone) => zone.cloudflareAccountId === tunnel.accountTag)) {
        throw new Error(
          'The Cloudflare account that holds this tunnel is not connected on this computer. Connect it first, so your websites can be pointed back at the server.',
        );
      }
      return undefined;
    });

    await this.step(live, 'reopen', async () => {
      const tunnel = await this.deps.tunnel.status(serverId);
      if (keepTunnel) return { skipped: 'The tunnel was on before, so it stays.' };
      if (!tunnel.enabled) return undefined;
      const { firewall } = await this.deps.tunnel.previewOff({ serverId, reopenWeb: true });
      const phrase = firewall?.guard.blocked ? firewall.guard.confirmationPhrase : undefined;
      const { changeSet } = await this.deps.tunnel.turnOff({
        serverId,
        reopenWeb: true,
        ...proof,
        ...(phrase ? { overrideConfirmation: phrase } : {}),
      });
      if (!changeSet) return undefined;
      // The tunnel stops once this is kept, so what has to get in is a login without it.
      const route =
        tunnel.sshMode === 'cloudflare' || tunnel.sshMode === 'mesh' ? tunnel.sshMode : null;
      await this.deps.tunnel.useSshRoute(serverId, null);
      try {
        await this.keep(serverId, changeSet, 'ssh');
      } catch (error) {
        await this.deps.tunnel.useSshRoute(serverId, route);
        throw error;
      }
      return undefined;
    });

    await this.step(live, 'domainOff', async () => {
      const core = await this.core(serverId, (hub) => hub.getCoreDomain());
      const had = before?.domain;
      if (had && core.enabled && core.domain === had.domain && core.mode === had.mode) {
        return undefined;
      }
      if (core.enabled) await this.deps.coreDomain.disable(serverId);
      if (!had) return undefined;
      await this.deps.coreDomain.enable({ serverId, ...had, ...proof });
      return { note: `${had.domain} is on again as it was before.` };
    });

    await this.step(live, 'cleanUp', async () => {
      const hadName = before?.domain?.domain === domain;
      if (keepTunnel) {
        if (!hadName) await this.deps.tunnel.release(serverId, domain);
        return undefined;
      }
      const { skipped } = await this.deps.tunnel.cleanUp(serverId, true, {
        remove: [...(hadName ? [] : [domain]), ...(sshHostname ? [sshHostname] : [])],
        dnsOnly: hadName && before?.domain?.mode === 'direct' ? [domain] : [],
      });
      return skipped.length > 0
        ? { note: `Cloudflare kept ${list(skipped)}. You can delete it there.` }
        : undefined;
    });
  }

  // What the card shows

  private async describe(
    serverId: string,
    tunnel: CloudflareTunnelStatus,
    { status: core, check }: DeployCoreDomainInfo,
  ): Promise<SecureAccessPlan> {
    const through = tunnel.enabled && core.enabled && core.mode === 'cloudflare';
    const now: SecureAccessNow | null =
      through && core.domain
        ? {
            domain: core.domain,
            connected: tunnel.connections > 0,
            portsClosed: portsClosed(tunnel),
            ssh: tunnel.sshMode,
            reopensSsh: tunnel.breakGlassEnabled && tunnel.watchesCoreDomain === true,
            sshReopened: tunnel.breakGlassOpen,
            warnings: tunnel.warnings,
            check: check
              ? {
                  ok: check.ok,
                  message: check.ok ? null : check.message,
                  checkedAt: check.checkedAt,
                }
              : null,
          }
        : null;
    const plan: SecureAccessPlan = {
      state: !now ? 'off' : now.portsClosed ? 'on' : 'partial',
      cloudflare: 'ready',
      zones: [],
      suggestedLabel: '',
      sshWay: 'closed',
      risks: [],
      canCloseSsh: tunnel.watchesCoreDomain === true,
      problem: null,
      now,
      run: this.status(serverId),
    };
    const { accounts, locked } = await this.deps.cloudflare.status();
    if (accounts.length === 0) return { ...plan, cloudflare: 'no-account' };
    if (locked && accounts.every((account) => account.locked)) {
      return { ...plan, cloudflare: 'locked' };
    }
    try {
      return { ...plan, ...(await this.choices(serverId, tunnel, core)) };
    } catch (error) {
      return { ...plan, problem: words(error) };
    }
  }

  private async choices(
    serverId: string,
    tunnel: CloudflareTunnelStatus,
    core: CoreDomainStatus,
  ): Promise<Partial<SecureAccessPlan>> {
    const zones = (await this.deps.cloudflare.allZones()).filter(
      (zone) =>
        zone.status === 'active' &&
        !zone.paused &&
        // A tunnel serves names of its own account only.
        (!tunnel.enabled || zone.cloudflareAccountId === tunnel.accountTag),
    );
    if (zones.length === 0) return { cloudflare: 'no-zones' };
    const names = await this.deps.tunnel.names(serverId);
    // The zone of the domain that is on now, else the one most of the server's names are in.
    const weight = (zone: CloudflareZone) =>
      (core.enabled && core.domain?.endsWith(`.${zone.name}`) ? 1_000 : 0) +
      names.filter(({ zoneId }) => zoneId === zone.id).length;
    const ordered = zones
      .map((zone, index) => ({ zone, index, weight: weight(zone) }))
      .sort((a, b) => b.weight - a.weight || a.index - b.index)
      .map(({ zone }) => zone);
    const best = ordered[0] as CloudflareZone;
    const current =
      core.enabled && core.domain?.endsWith(`.${best.name}`)
        ? core.domain.slice(0, -(best.name.length + 1))
        : null;
    const [records, sshWay, risks, blocker, base] = await Promise.all([
      this.deps.cloudflare.listRecords(best.id),
      this.sshWay(best),
      this.risks(serverId, best.cloudflareAccountId),
      this.nginxBlocker(serverId),
      this.deps.serverName(serverId).then((name) => slug(`runova-${name}`)),
    ]);
    let problem = blocker;
    if (!problem) {
      problem = await this.askTunnels(best).then(
        () => null,
        (error: unknown) => words(error),
      );
    }
    return {
      zones: ordered.map(({ id, name }) => ({ id, name })),
      suggestedLabel:
        current && !labelProblem(current) ? current : freeLabel(base, best.name, records),
      sshWay,
      risks: risks.risks,
      problem,
    };
  }

  private core<T>(serverId: string, work: (hub: ICoreHub) => Promise<T>): Promise<T> {
    return callCore({ links: this.deps.links, roles: this.deps.roles }, serverId, work);
  }
}

/** A check that waiting will not mend. */
class Hopeless extends Error {}

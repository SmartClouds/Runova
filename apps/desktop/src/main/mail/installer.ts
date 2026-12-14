import { randomUUID } from 'node:crypto';
import { cloudflareErrorMessage } from '../../shared/cloudflareErrors';
import { coreErrorCode, coreErrorMessage } from '../../shared/coreErrors';
import type {
  MailInstallEvent,
  MailInstallInput,
  MailInstallResult,
  MailInstallStep,
  MailUpdateEvent,
  MailUpdateResult,
} from '../../shared/mail/bridge';
import type { DeployDocker } from '../deploy/docker';
import type { MailCloudflareTokens } from './cloudflareToken';
import { type MailConnections, problemSlug, problemWords, readAnswer, viewOf } from './connections';
import type { MailApp, MailApps } from './jobs';
import type { MailState, StoredMailServer } from './state';

/**
 * Puts Runova Mail on a server and brings it as far as it gets by itself (E161): Docker, the app, the
 * owner, a Cloudflare token, the address and notifications. Each step first looks whether it is done,
 * so pressing Install again goes on where it stopped. A refusal that wants the server's password is
 * thrown as it is, because the page asks for it and then starts over.
 */

const API = '/api/v1';
/** The start waits for Garage, and a large mailbox takes a while to move to a new version. */
const START_MS = 6 * 60_000;
const BACKUP_MS = 2 * 60 * 60_000;
const POLL_MS = 2_000;
/** A token that was just made is not known everywhere at Cloudflare at once. */
const TOKEN_TRIES = 6;
const SIGNED_OUT = 'The sign-in to the mail server has ended. Sign in again.';

export interface MailInstallerDeps {
  state: MailState;
  connections: Pick<MailConnections, 'reach' | 'send' | 'takeTokens' | 'learn'>;
  docker: Pick<DeployDocker, 'status' | 'install'>;
  apps: MailApps;
  tokens: Pick<MailCloudflareTokens, 'zone' | 'mint' | 'forget'>;
  serverName: (serverId: string) => Promise<string>;
  /** A key for notifications from the Runova account, or null when nobody is signed in to one. */
  pushKey: (name: string) => Promise<string | null>;
  onInstall: (event: MailInstallEvent) => void;
  onUpdate: (event: MailUpdateEvent) => void;
  changed: () => void;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
}

class StepFailure extends Error {
  constructor(
    message: string,
    readonly field?: 'email' | 'password',
  ) {
    super(message);
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What the page acts on itself: the server's password, or a sign-in to the server. */
const isForThePage = (error: unknown): boolean => {
  const code = coreErrorCode(error);
  return code !== null && ['stepUpRequired', 'notEnrolled', 'sessionExpired'].includes(code);
};

export class MailInstaller {
  private readonly busy = new Set<string>();
  private readonly wait: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(private readonly deps: MailInstallerDeps) {
    this.wait = deps.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
    this.now = deps.now ?? Date.now;
  }

  install(input: MailInstallInput): Promise<MailInstallResult> {
    const { serverId } = input;
    return this.alone(serverId, async () => {
      let step: MailInstallStep = 'docker';
      let unfinished = false;
      const tell = (state: MailInstallEvent['state'], detail: string | null = null) =>
        this.deps.onInstall({ serverId, step, state, detail });
      /** Runs a step. One that answers with words is left to the guide, for that reason. */
      const run = async <T>(name: MailInstallStep, work: () => Promise<T>): Promise<T> => {
        step = name;
        tell('running');
        const answer = await work();
        if (typeof answer === 'string') {
          unfinished = true;
          tell('later', answer);
        } else tell('done');
        return answer;
      };
      try {
        await run('docker', () => this.docker(serverId));
        const { app, code } = await run('app', () => this.deps.apps.ensure(serverId));
        const label = await this.deps.serverName(serverId);
        const known = (await this.deps.state.list()).find((one) => one.serverId === serverId);
        const server: StoredMailServer = {
          id: known?.id ?? randomUUID(),
          url: known?.url ?? null,
          serverId,
          port: app.port,
          label,
          email: known?.refresh ? known.email : input.email.trim(),
          refresh: known?.refresh ?? null,
          cloudflare: known?.cloudflare ?? null,
        };
        const { setupRequired } = await run('start', () => this.health(server));
        await run('owner', () => this.owner(server, input, setupRequired, app, code));

        // It can be used from here on, so nothing below may take that away again.
        const now = () => this.deps.state.find(server.id);
        const cloudflare = await run('cloudflare', async () =>
          this.cloudflare(await now(), input, label).catch(cloudflareErrorMessage),
        );
        await run('address', async () =>
          typeof cloudflare === 'string'
            ? 'It needs Cloudflare first.'
            : this.address(await now(), input.domain, cloudflare.address).catch(coreErrorMessage),
        );
        await run('push', async () => this.push(await now(), label).catch(coreErrorMessage));
        return { ok: true, server: viewOf(await now()), unfinished };
      } catch (error) {
        const message = coreErrorMessage(error);
        tell('failed', message);
        if (isForThePage(error)) throw error;
        const field = error instanceof StepFailure ? error.field : undefined;
        return { ok: false, step, ...(field && { field }), message };
      }
    });
  }

  /** A backup, the newer version, and the old one again when the newer one does not start. */
  async update(id: string): Promise<MailUpdateResult> {
    const server = await this.deps.state.find(id);
    const { serverId } = server;
    if (!serverId)
      return { ok: false, message: 'Runova does not know which server this one runs on.' };
    const { apps } = this.deps;
    const tell = (step: MailUpdateEvent['step']) => this.deps.onUpdate({ server: id, step });
    return this.alone(serverId, async () => {
      try {
        const app = await apps.find(serverId);
        if (!app || app.liveRevision === null)
          throw new Error('Runova did not install this mail server, so it cannot update it.');
        const { liveRevision } = app;
        const before = await this.health(server);
        tell('backup');
        await this.backup(server);
        tell('update');
        const problem = await this.attempt(server, () => apps.update(serverId, app));
        if (!problem) {
          const { version } = await this.health(server);
          if (version === before.version)
            return { ok: false, message: `There is nothing newer than version ${version} yet.` };
          this.deps.changed();
          return { ok: true, version };
        }
        tell('back');
        // A job that failed early left the old one as it was.
        const isUntouched =
          (await apps.liveRevision(serverId, app)) === liveRevision &&
          (await this.ask(server).catch(() => null)) !== null;
        const stuck = isUntouched
          ? null
          : await this.attempt(server, () => apps.goBack(serverId, app, liveRevision));
        return {
          ok: false,
          message: stuck
            ? `The new version did not start, and neither did the old one. ${stuck} The backup from just before is on the server.`
            : `The new version did not start, so version ${before.version} runs again with all its mail. ${problem}`,
        };
      } catch (error) {
        if (isForThePage(error)) throw error;
        return { ok: false, message: coreErrorMessage(error) };
      }
    });
  }

  private async alone<T>(serverId: string, work: () => Promise<T>): Promise<T> {
    if (this.busy.has(serverId)) throw new Error('Runova is working on this mail server already.');
    this.busy.add(serverId);
    try {
      return await work();
    } finally {
      this.busy.delete(serverId);
    }
  }

  private async docker(serverId: string): Promise<null> {
    const status = await this.deps.docker.status(serverId);
    if (status.installed && status.running && status.composeSupported) return null;
    if (status.installed && !status.running)
      throw new Error(status.message || 'Docker is on this server, but it is not running.');
    if (status.conflictingPackages.length > 0)
      throw new Error(
        `Another Docker is on this server (${status.conflictingPackages.join(', ')}). Replace it under Deploy, in Docker, which stops what runs in it for a moment.`,
      );
    const job = await this.deps.docker.install({ serverId, removeConflictingPackages: false });
    await this.deps.apps.finish(serverId, job.id);
    return null;
  }

  /** Over SSH, so it is this server that answers and not whoever has the address now. */
  private async ask(server: StoredMailServer) {
    const call = { method: 'GET', path: `${API}/health`, timeoutMs: 10_000 };
    const { status, body } = await readAnswer(
      await this.deps.connections.reach({ ...server, url: null }, call),
    );
    return status === 200 && isObject(body) && typeof body.version === 'string'
      ? { version: body.version, setupRequired: body.setupRequired === true }
      : null;
  }

  /** Waits until it answers. */
  private async health(server: StoredMailServer) {
    const end = this.now() + START_MS;
    let words = '';
    do {
      try {
        const health = await this.ask(server);
        if (health) return health;
      } catch (error) {
        if (isForThePage(error)) throw error;
        words = ` ${coreErrorMessage(error)}`;
      }
      await this.wait(POLL_MS);
    } while (this.now() < end);
    throw new Error(`The mail server does not answer.${words} Its log is under Deploy, in Apps.`);
  }

  private async owner(
    server: StoredMailServer,
    input: MailInstallInput,
    setupRequired: boolean,
    app: MailApp,
    made: string | null,
  ): Promise<null> {
    if (!setupRequired && server.refresh) {
      const me = await this.deps.connections.send(server, { method: 'GET', path: `${API}/me` });
      await me?.body?.cancel();
      if (me?.ok) return null;
    }
    const email = input.email.trim();
    if (setupRequired) {
      const code = made ?? (await this.deps.apps.setupCode(input.serverId, app));
      const { displayName, password } = input;
      const { status, body } = await readAnswer(
        await this.deps.connections.reach(
          { ...server, url: null },
          { method: 'POST', path: `${API}/setup`, json: { code, email, displayName, password } },
        ),
      );
      // Somebody who was faster is fine, as long as the password fits below.
      if (status !== 201 && problemSlug(body) !== 'conflict') throw refusal(body);
    }
    const { status, body } = await this.deps.connections.takeTokens({ ...server, email }, input);
    if (status === 200) return null;
    throw new StepFailure(
      problemSlug(body) === 'two-factor-required'
        ? 'The owner of this mail server signs in with a code as well. Connect to it by its address instead.'
        : `This mail server has an owner already. ${problemWords(body, 'Type their email address and password.')}`,
      'password',
    );
  }

  /** What is there once a token is, or in words why there is none. */
  private async cloudflare(
    server: StoredMailServer,
    input: MailInstallInput,
    label: string,
  ): Promise<{ address: string | null } | string> {
    const status = await this.read(server, '/admin/cloudflare');
    // One that was set up before has its address already.
    const asked = { method: 'GET', path: `${API}/admin/cloudflare` };
    await this.deps.connections.learn(server, asked, status);
    const address =
      isObject(status.address) && typeof status.address.hostname === 'string'
        ? status.address.hostname
        : null;
    if (status.connected === true) return { address };
    if (!input.domain) return 'Connect it in the guide.';
    const zone = await this.deps.tokens.zone(input.domain);
    if (!zone) return `${input.domain} is in no Cloudflare account that is connected to Runova.`;
    const made = await this.deps.tokens.mint(zone, label);
    try {
      const { password } = input;
      const unconfirmed = await this.write(server, 'POST', '/auth/step-up', { password });
      if (unconfirmed) throw new Error(unconfirmed);
      const give = () =>
        this.write(server, 'PUT', '/admin/cloudflare/token', { token: made.token });
      let problem = await give();
      for (let tries = 1; problem && tries < TOKEN_TRIES; tries += 1) {
        await this.wait(POLL_MS);
        problem = await give();
      }
      if (problem) throw new Error(problem);
    } catch (error) {
      await this.deps.tokens.forget(made).catch(() => undefined);
      throw error;
    }
    const { accountId, tokenId } = made;
    await this.deps.state.patch(server.id, { cloudflare: { accountId, tokenId } });
    return { address };
  }

  private async address(
    server: StoredMailServer,
    domain: string | null,
    has: string | null,
  ): Promise<null | string> {
    if (has) return null;
    if (!domain) return 'Choose one in the guide.';
    const call = { method: 'PUT', path: `${API}/admin/address` };
    const json = { hostname: `mail.${domain}`, replace: [] };
    const response = await this.deps.connections.send(server, { ...call, json });
    if (!response) return SIGNED_OUT;
    const { body } = await readAnswer(response);
    if (!response.ok) return problemWords(body, 'It could not be set. Try it in the guide.');
    await this.deps.connections.learn(server, call, body);
    return null;
  }

  private async push(server: StoredMailServer, label: string): Promise<null | string> {
    if ((await this.read(server, '/admin/push')).connected === true) return null;
    const key = await this.deps.pushKey(label);
    return key
      ? this.write(server, 'PUT', '/admin/push', { key })
      : 'Sign in to your Runova account, then turn them on under Server.';
  }

  private async backup(server: StoredMailServer): Promise<void> {
    const look = () => this.read(server, '/admin/backups');
    const { lastRunAt } = await look();
    // A refusal means that one is running already, and that one is as good.
    await this.write(server, 'POST', '/admin/backups');
    const end = this.now() + BACKUP_MS;
    while (this.now() < end) {
      await this.wait(POLL_MS);
      const now = await look();
      if (now.running) continue;
      if (now.lastRunAt !== lastRunAt) return;
      throw new Error(
        `Nothing was changed, as there is no backup. ${typeof now.lastProblem === 'string' ? now.lastProblem : ''}`.trim(),
      );
    }
    throw new Error('Nothing was changed, as the backup took too long.');
  }

  /** Changes the app and waits until it answers. Null when it does, or in words why not. */
  private async attempt(
    server: StoredMailServer,
    change: () => Promise<void>,
  ): Promise<string | null> {
    try {
      await change();
      await this.health(server);
      return null;
    } catch (error) {
      if (isForThePage(error)) throw error;
      return coreErrorMessage(error);
    }
  }

  private async read(server: StoredMailServer, route: string): Promise<Record<string, unknown>> {
    const call = { method: 'GET', path: `${API}${route}` };
    const response = await this.deps.connections.send(server, call);
    if (!response) throw new Error(SIGNED_OUT);
    const { status, body } = await readAnswer(response);
    if (status !== 200 || !isObject(body))
      throw new Error(problemWords(body, 'The mail server does not answer.'));
    return body;
  }

  /** Null when it was done, or in words why not. */
  private async write(
    server: StoredMailServer,
    method: string,
    route: string,
    json?: unknown,
  ): Promise<string | null> {
    const call = { method, path: `${API}${route}`, ...(json !== undefined && { json }) };
    const response = await this.deps.connections.send(server, call);
    if (!response) throw new Error(SIGNED_OUT);
    const { body } = await readAnswer(response);
    return response.ok ? null : problemWords(body, 'The mail server refused.');
  }
}

function refusal(body: unknown): StepFailure {
  const errors = isObject(body) && isObject(body.errors) ? body.errors : {};
  const field = (['email', 'password'] as const).find((name) => name in errors);
  const [first] = field && Array.isArray(errors[field]) ? errors[field] : [];
  return new StepFailure(
    typeof first === 'string' ? first : problemWords(body, 'The mail server did not take this.'),
    field,
  );
}

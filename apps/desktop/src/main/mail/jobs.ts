import type { AnyCatalogTemplate } from '@runova/core';
import { generateCatalogSecrets, RUNOVA_MAIL_PORT, readCatalogInstall } from '@runova/core';
import type { DeployAppStore } from '../deploy/appStore/service';
import type { JobFeedEvents } from '../deploy/live/feeds';
import type { DeployStacks } from '../deploy/stacks/service';

/** The mail server as an app on a server: found, put there, and the jobs that change it (E161). */

export const MAIL_TEMPLATE = 'runova-mail';
const JOB_MS = 30 * 60_000;

export interface MailAppDeps {
  stacks: Pick<DeployStacks, 'list' | 'get' | 'files' | 'deploy' | 'rollback' | 'revealEnv'>;
  store: Pick<DeployAppStore, 'install' | 'update'>;
  watchJob: (serverId: string, jobId: string, events: JobFeedEvents) => () => void;
  /** The catalog's template. A build without a released mail image has none. */
  template: () => AnyCatalogTemplate | null;
}

export interface MailApp {
  stackId: string;
  port: number;
  liveRevision: number | null;
  lastRevision: number;
  running: boolean;
}

export class MailApps {
  constructor(private readonly deps: MailAppDeps) {}

  async find(serverId: string): Promise<MailApp | null> {
    for (const stack of await this.deps.stacks.list(serverId)) {
      if (stack.name !== MAIL_TEMPLATE && !stack.description?.startsWith('Runova Mail')) continue;
      const { revisions } = await this.deps.stacks.get(serverId, stack.id);
      const last = revisions.reduce((most, { number }) => Math.max(most, number), 0);
      if (last === 0) continue;
      const files = await this.deps.stacks.files(serverId, stack.id, stack.liveRevision ?? last);
      const read = readCatalogInstall(files.compose, () => this.deps.template());
      if (!read.ok || read.install.template.id !== MAIL_TEMPLATE) continue;
      const { port } = read.install.params as { port?: unknown };
      return {
        stackId: stack.id,
        port: typeof port === 'number' ? port : RUNOVA_MAIL_PORT,
        liveRevision: stack.liveRevision ?? null,
        lastRevision: last,
        running: stack.liveRevision !== undefined && stack.runningContainers === stack.containers,
      };
    }
    return null;
  }

  /** The app that is there, running, or a new one. `code` is known only for one that was just made. */
  async ensure(serverId: string): Promise<{ app: MailApp; code: string | null }> {
    const found = await this.find(serverId);
    if (found?.running) return { app: found, code: null };
    if (found) {
      const liveRevision = found.liveRevision ?? found.lastRevision;
      const job = await this.deps.stacks.deploy(serverId, found.stackId, liveRevision);
      await this.finish(serverId, job.id);
      return { app: { ...found, liveRevision, running: true }, code: null };
    }
    const template = this.deps.template();
    if (!template)
      throw new Error('This version of Runova has no mail server to install. Update Runova first.');
    const secrets = generateCatalogSecrets(template.secrets);
    const { stack, revision, job } = await this.deps.store.install({
      serverId,
      templateId: MAIL_TEMPLATE,
      version: template.defaultVersion,
      name: MAIL_TEMPLATE,
      params: { port: RUNOVA_MAIL_PORT },
      secrets,
      domain: null,
    });
    if (!job) throw new Error('The server did not take the files of the mail server.');
    await this.finish(serverId, job.id);
    const app = {
      stackId: stack.id,
      port: RUNOVA_MAIL_PORT,
      liveRevision: revision.number,
      lastRevision: revision.number,
      running: true,
    };
    return { app, code: secrets.MAIL_SETUP_CODE ?? null };
  }

  /** From the app's settings on the server, which asks for the password of the server. */
  async setupCode(serverId: string, app: MailApp): Promise<string> {
    const entries = await this.deps.stacks.revealEnv({
      serverId,
      stackId: app.stackId,
      revision: app.liveRevision ?? app.lastRevision,
    });
    const code = entries.find(({ key }) => key === 'MAIL_SETUP_CODE')?.value;
    if (!code) throw new Error('The setup code of the mail server was not found.');
    return code;
  }

  async liveRevision(serverId: string, app: MailApp): Promise<number | null> {
    return (await this.deps.stacks.get(serverId, app.stackId)).stack.liveRevision ?? null;
  }

  /** Puts the newest version there. */
  async update(serverId: string, app: MailApp): Promise<void> {
    const template = this.deps.template();
    if (!template) throw new Error('Update Runova on this computer first.');
    const { job } = await this.deps.store.update({
      serverId,
      stackId: app.stackId,
      version: template.defaultVersion,
    });
    if (!job) throw new Error('The server did not take the new version.');
    await this.finish(serverId, job.id);
  }

  async goBack(serverId: string, app: MailApp, revision: number): Promise<void> {
    const job = await this.deps.stacks.rollback(serverId, app.stackId, revision);
    await this.finish(serverId, job.id);
  }

  /** Waits for a job, and throws with what it said last when it did not go well. */
  finish(serverId: string, jobId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      let said = '';
      let stop: () => void = () => undefined;
      const timer = setTimeout(() => {
        stop();
        reject(new Error('It took too long.'));
      }, JOB_MS);
      stop = this.deps.watchJob(serverId, jobId, {
        lines: (lines) => {
          for (const { source, text } of lines) {
            if (source !== 'system' && text.trim() !== '') said = text;
          }
        },
        ended: ({ job, error }) => {
          clearTimeout(timer);
          if (job?.state === 'succeeded') resolve();
          else
            reject(new Error(job?.error || error || said || 'It stopped before it was finished.'));
        },
      });
    });
  }
}

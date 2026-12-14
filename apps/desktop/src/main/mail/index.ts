import { connect } from 'node:net';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { findCatalogTemplate } from '@runova/core';
import { app, BrowserWindow, dialog, type IpcMainInvokeEvent, ipcMain, net } from 'electron';
import { IPC } from '../../shared/ipcChannels';
import { getAccountRuntime } from '../account/live';
import { DeployAppStore, type DeployAppStoreDeps } from '../deploy/appStore/service';
import { asSocket } from '../deploy/connection/socketShim';
import type { DeployDocker } from '../deploy/docker';
import { liveDeployService } from '../deploy/liveServices';
import { DEV_SERVER_ID, type DeployService } from '../deploy/service';
import type { DeployStacks } from '../deploy/stacks/service';
import { jsonFilePort } from '../deploy/state';
import { registerMailHandlers } from '../ipc/mail';
import { sendToWindow } from '../ipc/send';
import { getMainWindow } from '../mainWindow';
import { getSshPool } from '../ssh/sharedPool';
import { decryptSecret, encryptSecret, registerSealedSecretStore } from '../ssh/vault';
import { MailCloudflareTokens } from './cloudflareToken';
import { MailConnections } from './connections';
import { addressLane, tunnelLane } from './http';
import { MailInstaller } from './installer';
import { MAIL_TEMPLATE, MailApps } from './jobs';
import { MailState } from './state';
import { mailTemplate } from './template';

/** Wires Runova Mail (E161) to SSH, the server's apps, Cloudflare, the account and the window. */

/** A stream to the mail server's port on the server. Ends with the request that asked for it. */
async function openStream(serverId: string, port: number) {
  // The development server core is this computer, so its mail server is here too.
  const here = app.isPackaged ? 0 : Number(process.env.RUNOVA_DEPLOY_DEV_MAIL);
  if (serverId === DEV_SERVER_ID && here) return connect(here, '127.0.0.1');
  const lease = await getSshPool().acquire(serverId);
  try {
    const stream = asSocket(await lease.connection.openStream({ host: '127.0.0.1', port }));
    stream.once('close', lease.release);
    return stream;
  } catch (error) {
    lease.release();
    throw error;
  }
}

export function registerMailIpc(deps: {
  guard: (event: IpcMainInvokeEvent) => boolean;
  service: DeployService;
  stacks: DeployStacks;
  docker: DeployDocker;
  releases: DeployAppStoreDeps['releases'];
}): void {
  const state = new MailState(jsonFilePort(join(app.getPath('userData'), 'data', 'mail.json')));
  registerSealedSecretStore(state.sealed);
  const tokens = new MailCloudflareTokens({
    allZones: () => liveDeployService('cloudflare').allZones(),
    useApi: (...call) => liveDeployService('cloudflare').useApi(...call),
  });
  const changed = () => sendToWindow(getMainWindow(), IPC.mail.onChanged, null);
  const connections = new MailConnections({
    state,
    seal: encryptSecret,
    unseal: decryptSecret,
    overAddress: (url) => addressLane((input, init) => net.fetch(String(input), init), url),
    overSsh: (serverId, port) => tunnelLane(() => openStream(serverId, port), port),
    deviceName: hostname,
    askWhere: async (name) => {
      const window = getMainWindow() ?? BrowserWindow.getFocusedWindow();
      const picked = window
        ? await dialog.showSaveDialog(window, { defaultPath: name })
        : await dialog.showSaveDialog({ defaultPath: name });
      return picked.canceled || !picked.filePath ? null : picked.filePath;
    },
    cloudflareLeft: async ({ cloudflare }) => {
      if (cloudflare) await tokens.forget(cloudflare);
    },
    changed,
  });
  const { service, stacks, docker, releases } = deps;
  const installer = new MailInstaller({
    state,
    connections,
    docker,
    apps: new MailApps({
      stacks,
      store: new DeployAppStore({
        stacks,
        releases,
        find: (id) => (id === MAIL_TEMPLATE ? mailTemplate() : findCatalogTemplate(id)),
      }),
      watchJob: (serverId, jobId, events) => service.links.watchJob(serverId, jobId, 0, events),
      template: mailTemplate,
    }),
    tokens,
    serverName: async (serverId) =>
      (await service.listServers()).find(({ id }) => id === serverId)?.nickname ?? 'This server',
    pushKey: async (name) => {
      const account = getAccountRuntime();
      const status = await account.status();
      if (status.state !== 'signed-in' || status.needsSignIn) return null;
      const made = await account.api<{ key: string }>('POST', '/mail-servers', { name });
      return made.key;
    },
    onInstall: (event) => sendToWindow(getMainWindow(), IPC.mail.onInstall, event),
    onUpdate: (event) => sendToWindow(getMainWindow(), IPC.mail.onUpdate, event),
    changed,
  });
  registerMailHandlers({
    ipc: ipcMain,
    guard: deps.guard,
    connections,
    installer,
    canInstall: () => mailTemplate() !== null,
  });
}

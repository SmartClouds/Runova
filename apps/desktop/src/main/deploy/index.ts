import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app, dialog, type IpcMainInvokeEvent, ipcMain, net, shell } from 'electron';
import { registryOfImage } from '../../shared/deploy/registries';
import { IPC } from '../../shared/ipcChannels';
import { registerDatabaseIpc } from '../database';
import { pullImage } from '../docker/dockerCli';
import { DockerHubClient } from '../docker/dockerHub';
import { indexProjectFiles } from '../explorer/fileIndex';
import { broadcastHealthChanged, mutateHealth } from '../health/store';
import { registerDeployHandlers } from '../ipc/deploy';
import { registerDeployAppStoreHandlers } from '../ipc/deployAppStore';
import { registerDeployAssistantHandlers } from '../ipc/deployAssistant';
import { registerDeployBlocklistsHandlers } from '../ipc/deployBlocklists';
import { registerDeployCoreDomainHandlers } from '../ipc/deployCoreDomain';
import { registerDeployDirectTlsHandlers } from '../ipc/deployDirectTls';
import { registerDeployDockerHandlers } from '../ipc/deployDocker';
import { registerDeployErrorReportingHandlers } from '../ipc/deployErrorReporting';
import { registerDeployFirewallHandlers } from '../ipc/deployFirewall';
import { registerDeployHardeningHandlers } from '../ipc/deployHardening';
import { registerDeployMalwareScanHandlers } from '../ipc/deployMalwareScan';
import { registerDeployProcessWatchHandlers } from '../ipc/deployProcessWatch';
import { registerDeploySecurityHandlers } from '../ipc/deploySecurity';
import { registerDeployServerBackupsHandlers } from '../ipc/deployServerBackups';
import { registerDeployServerChangesHandlers } from '../ipc/deployServerChanges';
import { registerDeploySiteFilesHandlers } from '../ipc/deploySiteFiles';
import { registerDeploySitesHandlers } from '../ipc/deploySites';
import { registerDeploySshGuardHandlers } from '../ipc/deploySshGuard';
import { registerDeployStacksHandlers } from '../ipc/deployStacks';
import { registerDeploySystemHandlers, subscriptionOwners } from '../ipc/deploySystem';
import { registerDeployTelegramHandlers } from '../ipc/deployTelegram';
import { registerDeployTrafficHandlers } from '../ipc/deployTraffic';
import { dockerHubSignIn, registerDockerHubHandlers } from '../ipc/dockerHub';
import { resolveProjectEnvironment } from '../ipc/environments';
import { broadcastToWindows, sendToWindow } from '../ipc/send';
import { registerMailIpc } from '../mail';
import { getMainWindow } from '../mainWindow';
import { showOsNotification } from '../notifications/osNotification';
import { detectLatestChatId } from '../notifications/telegramApi';
import { closeDockerFileSessions } from '../sftp';
import { SshConnection } from '../ssh/connection';
import { routedServerEndpoint } from '../ssh/savedServers';
import { getSshPool } from '../ssh/sharedPool';
import {
  decryptSecret,
  encryptSecret,
  onVaultUnlocked,
  registerSealedSecretStore,
} from '../ssh/vault';
import { store } from '../store';
import { DownloadAbortedError, ResumableDownload } from '../updater/resumableDownload';
import { RegistryClient } from './appStore/registry';
import { CatalogReleaseSource } from './appStore/releases';
import { DeployAppStore } from './appStore/service';
import { approvalSigner } from './assistant/approvals';
import { DeployAssistant } from './assistant/service';
import { BACKUP_EXTENSION, DeployBackups } from './backups';
import { DeployBlocklists } from './blocklists/service';
import {
  githubReleaseSource,
  localArtifactSource,
  parseReleaseManifest,
  type ReleaseSource,
  repoReleaseDirectory,
} from './bootstrap/releaseSource';
import { accessPassFor, registerCloudflareIpc } from './cloudflare';
import { DeployCoreDomain } from './coreDomain/service';
import { DeployDirectTls } from './directTls/service';
import { DeployDocker } from './docker';
import { setDockerFilesHost } from './dockerFiles/backend';
import { DeployErrorReporting } from './errorReporting/service';
import { registerDeployFilesIpc } from './files';
import { mutateFileSites } from './files/store';
import { DeployFirewall } from './firewall';
import { DeployHardening } from './hardening';
import { DockerLinks } from './live/dockerLinks';
import { DockerSubscriptions } from './live/dockerSubscriptions';
import { DeploySubscriptions } from './live/subscriptions';
import { liveDeployService, setLiveDeployServices } from './liveServices';
import { JournalSubscriptions } from './logs/journal';
import { DeployMalwareScan } from './malwareScan/service';
import { DeployProcessWatch } from './processWatch/service';
import { registerRecaptchaIpc } from './recaptcha';
import { createDeployRegistries, registerDeployRegistryIpc } from './registry';
import type { DeployRegistries } from './registry/service';
import { createDeployReleases } from './releases';
import { DeploySecurity } from './security';
import { ServerRestores } from './serverBackups/restore';
import { ServerBackups } from './serverBackups/service';
import { savedServerKeyFingerprint } from './serverChanges/appKey';
import { DeployServerChanges } from './serverChanges/service';
import { DeployService } from './service';
import { DeploySiteFiles } from './siteFiles/service';
import { DeploySites } from './sites/deploySites';
import { SiteLogSubscriptions } from './sites/siteLogs';
import { DeploySshGuard } from './sshGuard/service';
import { buildContextTarball } from './stacks/buildContext';
import { DeployStacks } from './stacks/service';
import { DeployState, jsonFilePort } from './state';
import { DeploySystem } from './system';
import { DeployTelegram } from './telegram/service';
import { TrafficLiveSubscriptions } from './traffic/live';
import { DeployTraffic } from './traffic/service';
import { appNotificationInbox, DeployAlertWatcher } from './watcher';
import { registerDeployWordPressIpc, wordPressState } from './wordpress';
import type { StoredWpSite } from './wordpress/state';

/**
 * Wires the Deploy service into Electron. Packaged builds install the core release published
 * with their own version, checked against the manifest built into the app. Development builds
 * use `pnpm server-core:publish` output, and can add the DevHost with RUNOVA_DEPLOY_DEV_CORE
 * (a loopback port); packaged builds ignore both. Every enrolled server keeps a lasting
 * connection while the app runs, for the Overview's live data and the alert watcher.
 */

const MANIFEST = 'server-core-manifest.json';
const DOWNLOAD_ATTEMPTS = 5;

interface CoreSource {
  releases: ReleaseSource;
  availableVersion: () => Promise<string | null>;
  unavailableReason?: string;
}

function unavailable(reason: string): CoreSource {
  return {
    releases: {
      release: async () => {
        throw new Error(reason);
      },
    },
    availableVersion: async () => null,
    unavailableReason: reason,
  };
}

async function downloadRelease(url: string, destination: string): Promise<void> {
  const download = new ResumableDownload();
  try {
    await download.run({
      url,
      destPath: destination,
      expectedSize: null,
      userAgent: `Runova/${app.getVersion()}`,
      onProgress: () => undefined,
      onReconnect: (attempt) => {
        if (attempt >= DOWNLOAD_ATTEMPTS) download.abort();
      },
    });
  } catch (error) {
    if (error instanceof DownloadAbortedError) {
      throw new Error('The server core download kept failing. Check the connection and try again.');
    }
    throw error;
  }
}

function packagedSource(): CoreSource {
  const path = join(process.resourcesPath, MANIFEST);
  if (!existsSync(path)) return unavailable('This build of Runova has no server core to install.');
  const manifest = parseReleaseManifest(JSON.parse(readFileSync(path, 'utf-8')));
  return {
    releases: githubReleaseSource(
      manifest,
      join(app.getPath('userData'), 'server-core'),
      downloadRelease,
    ),
    availableVersion: async () => manifest.version,
  };
}

const NO_DEV_BUILD =
  'No server core build found. Run "pnpm server-core:publish linux-x64" (or linux-arm64) first.';

function developmentSource(): CoreSource {
  const directory =
    process.env.RUNOVA_SERVER_CORE_ARTIFACTS ?? repoReleaseDirectory(app.getAppPath());
  if (!directory) return unavailable(NO_DEV_BUILD);
  return {
    releases: localArtifactSource(directory),
    unavailableReason: NO_DEV_BUILD,
    availableVersion: async () => {
      try {
        const manifest = readFileSync(join(directory, MANIFEST), 'utf-8');
        return parseReleaseManifest(JSON.parse(manifest)).version;
      } catch {
        return null;
      }
    },
  };
}

function devCorePort(): number | null {
  if (app.isPackaged) return null;
  const port = Number(process.env.RUNOVA_DEPLOY_DEV_CORE);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
}

export function registerDeployIpc(): void {
  const pool = getSshPool();
  const source = app.isPackaged ? packagedSource() : developmentSource();
  const state = new DeployState(jsonFilePort(join(app.getPath('userData'), 'data', 'deploy.json')));
  // Device keys are sealed with the Servers vault, so they move with a passkey change.
  registerSealedSecretStore(state.sealedKeys);
  let watcher: DeployAlertWatcher | null = null;
  const service = new DeployService({
    servers: () => store.getSshServers(),
    pool,
    state,
    seal: encryptSecret,
    unseal: decryptSecret,
    releases: source.releases,
    availableVersion: source.availableVersion,
    unavailableReason: source.unavailableReason,
    devCorePort: devCorePort(),
    accessPass: accessPassFor,
    progress: (event) => sendToWindow(getMainWindow(), IPC.deploy.onSetupProgress, event),
    connectionChanged: (connection) =>
      sendToWindow(getMainWindow(), IPC.deploy.onConnection, connection),
    serversChanged: () => void watcher?.sync(),
  });
  const guard = (event: IpcMainInvokeEvent): boolean => {
    const win = getMainWindow();
    return (
      !!win && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame
    );
  };
  registerDeployHandlers({ ipc: ipcMain, service, guard });
  // The file manager browses containers and volumes through this service (E27).
  setDockerFilesHost({
    withHub: (serverId, work) => service.withHub(serverId, work),
    withCoreHttp: (serverId, work) => service.withCoreHttp(serverId, work),
    serverName: async (serverId) =>
      (await service.listServers()).find((server) => server.id === serverId)?.nickname ?? null,
  });

  const subscriptions = new DeploySubscriptions({ links: service.links });
  const ownerOf = subscriptionOwners((ownerId) => subscriptions.dropOwner(ownerId));
  const system = new DeploySystem({ links: service.links, roles: (id) => service.roles(id) });
  registerDeploySystemHandlers({
    ipc: ipcMain,
    system,
    subscriptions,
    guard,
    owner: (event) => ownerOf(event.sender),
  });

  // The firewall's safe apply confirms over a new SSH connection of its own (pool.openSeparate).
  const firewall = new DeployFirewall({
    links: service.links,
    service,
    roles: (id) => service.roles(id),
    progress: (event) => sendToWindow(getMainWindow(), IPC.deployFirewall.onProgress, event),
  });
  registerDeployFirewallHandlers({
    ipc: ipcMain,
    firewall,
    guard,
  });

  // Direct TLS (E16): read and changed over SSH only, so the pin never comes from the port it guards.
  registerDeployDirectTlsHandlers({
    ipc: ipcMain,
    directTls: new DeployDirectTls({ service, state, roles: (id) => service.roles(id) }),
    guard,
  });

  // The core domain (E44): the core behind a domain in nginx, tried before direct TLS and SSH.
  const coreDomain = new DeployCoreDomain({ service, state, roles: (id) => service.roles(id) });
  registerDeployCoreDomainHandlers({
    ipc: ipcMain,
    coreDomain,
    guard,
  });

  // Error reporting (E29): the core's warnings and errors, sent to a Sentry project.
  registerDeployErrorReportingHandlers({
    ipc: ipcMain,
    errorReporting: new DeployErrorReporting({
      links: service.links,
      roles: (id) => service.roles(id),
    }),
    guard,
  });

  // Telegram notifications (E30): the core sends its alerts to a chat, whether or not the app is open.
  registerDeployTelegramHandlers({
    ipc: ipcMain,
    telegram: new DeployTelegram({
      links: service.links,
      roles: (id) => service.roles(id),
      detectChat: detectLatestChatId,
    }),
    guard,
  });

  // Website traffic and attacks (E109, E110). Live visitors end with the window that opened them;
  // Cloudflare's visitor location is read with this computer's token, wired with the Cloudflare page.
  const trafficLive = new TrafficLiveSubscriptions({ links: service.links });
  const trafficLiveOwnerOf = subscriptionOwners((ownerId) => trafficLive.dropOwner(ownerId));
  const traffic = new DeployTraffic({ links: service.links, roles: (id) => service.roles(id) });
  setLiveDeployServices({ traffic });
  registerDeployTrafficHandlers({
    ipc: ipcMain,
    traffic,
    live: trafficLive,
    geolocation: {
      status: (id) => liveDeployService('cloudflareGeolocation').status(id),
      turnOn: (id, zoneId) => liveDeployService('cloudflareGeolocation').turnOn(id, zoneId),
    },
    guard,
    owner: (event) => trafficLiveOwnerOf(event.sender),
  });

  // The SSH guard (T031): wrong SSH passwords and the blocks at the firewall.
  const sshGuard = new DeploySshGuard({ links: service.links, roles: (id) => service.roles(id) });
  setLiveDeployServices({ sshGuard });
  registerDeploySshGuardHandlers({ ipc: ipcMain, guardService: sshGuard, guard });

  // Private registries (E08): this computer's sign-ins go with each deploy that pulls from them.
  const registries = createDeployRegistries();
  // GitHub Release images (E105): releases through the gh sign-in, signed links for the server.
  const githubReleases = createDeployReleases({
    links: service.links,
    roles: (id) => service.roles(id),
    projectFolder: async (projectId) =>
      (await store.getProjects()).find((item) => item.id === projectId)?.folderPath ?? null,
  });
  const stacks = new DeployStacks({
    links: service.links,
    roles: (id) => service.roles(id),
    http: (serverId, work) => service.withCoreHttp(serverId, work),
    source: {
      project: async (projectId) => {
        const project = (await store.getProjects()).find((item) => item.id === projectId);
        if (!project) throw new Error('That project no longer exists.');
        return project;
      },
      index: indexProjectFiles,
      environment: resolveProjectEnvironment,
    },
    pack: buildContextTarball,
    progress: (event) => sendToWindow(getMainWindow(), IPC.deployStacks.onUploadProgress, event),
    registryAuths: (serverId, stackId, hosts) => registries.authsFor(serverId, stackId, hosts),
    releaseLink: (repository, assetId) => githubReleases.signedLink(repository, assetId),
  });
  registerDeployStacksHandlers({ ipc: ipcMain, stacks, releases: githubReleases, guard });
  // The Docker page's Hub view reads the same Docker Hub sign-in deploys send.
  registerDockerHubHandlers({
    ipc: ipcMain,
    registries,
    hub: new DockerHubClient({ signIn: dockerHubSignIn(registries) }),
    pull: pullImage,
    guard,
  });
  registerDeployRegistryIpc({
    registries,
    core: { links: service.links, roles: (id) => service.roles(id) },
    stacks,
    guard,
  });
  // The App Store (E12) installs and updates through the same stacks, on the newest releases
  // the registries list (read anonymously from here and cached for hours).
  const releases = new CatalogReleaseSource({
    // End-to-end runs stay off the internet, so the store shows the pins it shipped with there.
    client: new RegistryClient(
      process.env.RUNOVA_E2E === '1'
        ? {
            fetch: async () => {
              throw new Error('End-to-end runs do not reach the image registries.');
            },
          }
        : {},
    ),
    cacheFile: join(app.getPath('userData'), 'data', 'app-store-releases.json'),
  });
  registerDeployAppStoreHandlers({
    ipc: ipcMain,
    store: new DeployAppStore({ stacks, releases }),
    guard,
  });

  // The Websites section (E10, E11): its site logs end with the window that opened them.
  const siteLogs = new SiteLogSubscriptions({ links: service.links });
  const siteLogOwnerOf = subscriptionOwners((ownerId) => siteLogs.dropOwner(ownerId));
  const sites = new DeploySites({ links: service.links, roles: (id) => service.roles(id) });
  // AI access (E46) calls these same instances, so an agent goes through the page's own path.
  setLiveDeployServices({ deploy: service, stacks, sites, system, firewall });
  registerDeploySitesHandlers({
    ipc: ipcMain,
    sites,
    logs: siteLogs,
    guard,
    owner: (event) => siteLogOwnerOf(event.sender),
  });
  // Files changed on a website since its release (T032).
  registerDeploySiteFilesHandlers({
    ipc: ipcMain,
    files: new DeploySiteFiles({ links: service.links, roles: (id) => service.roles(id) }),
    guard,
  });
  // The malware scan of a website and its quarantine (T036).
  registerDeployMalwareScanHandlers({
    ipc: ipcMain,
    malware: new DeployMalwareScan({ links: service.links, roles: (id) => service.roles(id) }),
    guard,
  });
  // What changed in the places attackers use to stay on a server (T037).
  registerDeployServerChangesHandlers({
    ipc: ipcMain,
    changes: new DeployServerChanges({
      links: service.links,
      roles: (id) => service.roles(id),
      appKeyFingerprint: savedServerKeyFingerprint,
    }),
    guard,
  });
  // Shells started by web runtimes and crypto miners in containers (T038).
  registerDeployProcessWatchHandlers({
    ipc: ipcMain,
    processes: new DeployProcessWatch({ links: service.links, roles: (id) => service.roles(id) }),
    guard,
  });
  // Shared blocklists the server downloads and nginx refuses (T039).
  registerDeployBlocklistsHandlers({
    ipc: ipcMain,
    blocklists: new DeployBlocklists({ links: service.links, roles: (id) => service.roles(id) }),
    guard,
  });

  watcher = new DeployAlertWatcher({
    links: service.links,
    state,
    servers: async () =>
      (await service.listServers())
        .filter((server) => server.enrolled && server.core)
        .map((server) => ({ id: server.id, name: server.nickname })),
    inbox: appNotificationInbox({
      update: (change) => store.updateAppNotifications(change),
      changed: () => broadcastToWindows(IPC.appNotifications.onChanged),
    }),
    toast: (toast) => {
      showOsNotification(toast);
    },
    focused: () => getMainWindow()?.isFocused() ?? false,
  });
  void watcher.sync();
  // A locked vault holds every connection that needs a secret; opening it lets them carry on.
  onVaultUnlocked(() => service.links.wake('locked'));
  app.on('will-quit', () => {
    watcher?.stop();
    service.links.closeAll();
    pool.closeAll();
  });
  registerDeploySecurityIpc(service, guard);
  registerDeployHardeningIpc(service, guard);
  registerDeployServerBackupsIpc(service, guard);
  registerDeployDockerIpc(service, guard, registries);
  // Runova Mail (E161) is an app like those of the store, with a page of its own.
  registerMailIpc({ guard, service, stacks, docker: liveDeployService('docker'), releases });
  registerRecaptchaIpc();
  registerCloudflareIpc({
    call: (serverId, work) => service.links.call(serverId, work),
    roles: (serverId) => service.roles(serverId),
    onLinkConnection: (serverId, work) => service.onLinkConnection(serverId, work),
    serverName: async (serverId) =>
      (await service.listServers()).find((server) => server.id === serverId)?.nickname ?? serverId,
    // Only cores whose link is up are asked: opening the Access tab never logs in to a server.
    servers: async () =>
      Promise.all(
        (await service.listServers())
          .filter((server) => server.core)
          .map(async (server) => {
            const domain = await state.coreDomain(server.id);
            return {
              id: server.id,
              name: server.nickname,
              online: service.connection(server.id).state === 'online',
              coreDomain: domain?.enabled ? domain.domain : null,
            };
          }),
      ),
    probeSsh: async (serverId, route) => {
      const connection = await SshConnection.open(await routedServerEndpoint(serverId, route));
      try {
        return (await connection.exec('echo "$SSH_CONNECTION"')).stdout.trim();
      } finally {
        connection.close();
      }
    },
    resetSsh: (serverId) => {
      pool.reset(serverId);
      service.links.reset(serverId);
    },
    withCoreDomainHub: (serverId, work) => service.withCoreDomainHub(serverId, work),
    coreDomain,
    firewall,
    isDevHost: (serverId) => service.isDevHost(serverId),
  });
  registerDeployAssistantIpc(service, state, stacks, guard);
  registerDeployWordPressIpc({ guard });
  // FTP and SFTP sites (E23): Deploy on save starts here and stops at quit.
  registerDeployFilesIpc({ guard });
}

/** The Deploy AI and the logs center's journal (E09). Approvals are signed with the device key. */
function registerDeployAssistantIpc(
  service: DeployService,
  state: DeployState,
  stacks: DeployStacks,
  guard: (event: IpcMainInvokeEvent) => boolean,
): void {
  const roles = (id: string) => service.roles(id);
  const journals = new JournalSubscriptions({ links: service.links });
  const ownerOf = subscriptionOwners((ownerId) => journals.dropOwner(ownerId));
  registerDeployAssistantHandlers({
    ipc: ipcMain,
    assistant: new DeployAssistant({
      links: service.links,
      roles,
      approve: approvalSigner({ state, unseal: decryptSecret }),
      serverName: async (serverId) =>
        (await service.listServers()).find((server) => server.id === serverId)?.nickname ??
        serverId,
      project: async (projectId) =>
        (await store.getProjects()).find((project) => project.id === projectId) ?? null,
      docker: new DeployDocker({ links: service.links, roles }),
      stacks,
      send: (channel, payload) => sendToWindow(getMainWindow(), channel, payload),
    }),
    journals,
    guard,
    owner: (event) => ownerOf(event.sender),
  });
}

/** The Security area: users, devices, sessions, enrollment codes and the audit trail. */
function registerDeploySecurityIpc(
  service: DeployService,
  guard: (event: IpcMainInvokeEvent) => boolean,
): void {
  const security = new DeploySecurity({
    withHub: (serverId, work) => service.withHub(serverId, work),
    forgetTokens: (serverId) => service.forgetTokens(serverId),
    serverName: async (serverId) =>
      (await service.listServers()).find((server) => server.id === serverId)?.nickname ?? serverId,
    pickExportPath: async (format, suggestedName) => {
      const options = {
        title: 'Export the audit trail',
        defaultPath: suggestedName,
        filters: [
          format === 'csv'
            ? { name: 'CSV', extensions: ['csv'] }
            : { name: 'JSON', extensions: ['json'] },
        ],
      };
      const win = getMainWindow();
      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);
      return result.canceled ? null : (result.filePath ?? null);
    },
    writeFile: (path, content) => writeFile(path, content, 'utf-8'),
  });
  registerDeploySecurityHandlers({ ipc: ipcMain, security, service, guard });
}

/**
 * The Security center (E15): the checklist and its SSH fixes, which go over new SSH connections
 * of their own (pool.openSeparate), and backups, saved where the user picks.
 */
function registerDeployHardeningIpc(
  service: DeployService,
  guard: (event: IpcMainInvokeEvent) => boolean,
): void {
  const dialogOwner = () => getMainWindow();
  const backups = new DeployBackups({
    withHub: (serverId, work) => service.withHub(serverId, work),
    withCoreHttp: (serverId, work) => service.withCoreHttp(serverId, work),
    serverName: async (serverId) =>
      (await service.listServers()).find((server) => server.id === serverId)?.nickname ?? serverId,
    pickSavePath: async (suggestedName) => {
      const options = {
        title: 'Save the server backup',
        defaultPath: suggestedName,
        filters: [{ name: 'Runova server backup', extensions: [BACKUP_EXTENSION] }],
      };
      const win = dialogOwner();
      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);
      return result.canceled ? null : (result.filePath ?? null);
    },
    pickOpenPath: async () => {
      const options = {
        title: 'Restore a server backup',
        properties: ['openFile' as const],
        filters: [{ name: 'Runova server backup', extensions: [BACKUP_EXTENSION] }],
      };
      const win = dialogOwner();
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
  });
  registerDeployHardeningHandlers({
    ipc: ipcMain,
    hardening: new DeployHardening({
      links: service.links,
      service: {
        withFreshHub: (serverId, work, step) => service.withFreshHub(serverId, work, step),
        availableCoreVersion: () => service.availableCoreVersion(),
        loginMethod: (serverId) => service.loginMethod(serverId),
      },
      roles: (id) => service.roles(id),
      progress: (event) => sendToWindow(getMainWindow(), IPC.deployHardening.onSshProgress, event),
    }),
    backups,
    service,
    restoreProgress: (_event, serverId, progress) =>
      sendToWindow(getMainWindow(), IPC.deployHardening.onRestoreProgress, { serverId, progress }),
    guard,
  });
}

/**
 * A server's Backups section (E28): the core makes, uploads and prunes backups; this side signs in
 * to cloud drives, saves backups where the user picks and runs the restore wizard, which also
 * moves this computer's own records after a restore onto a new address.
 */
function registerDeployServerBackupsIpc(
  service: DeployService,
  guard: (event: IpcMainInvokeEvent) => boolean,
): void {
  const serverOf = async (serverId: string) =>
    (await service.listServers()).find((server) => server.id === serverId);
  const backups = new ServerBackups({
    links: { call: (serverId, work) => service.withHub(serverId, work) },
    roles: (id) => service.roles(id),
    withCoreHttp: (serverId, work) => service.withCoreHttp(serverId, work),
    serverName: async (serverId) => (await serverOf(serverId))?.nickname ?? serverId,
    pickSavePath: async (suggestedName) => {
      const options = {
        title: 'Save the server backup',
        defaultPath: suggestedName,
        filters: [{ name: 'Runova server backup', extensions: [BACKUP_EXTENSION] }],
      };
      const win = getMainWindow();
      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);
      return result.canceled ? null : (result.filePath ?? null);
    },
    pickOpenPath: async () => {
      const options = {
        title: 'Restore a server backup',
        properties: ['openFile' as const],
        filters: [{ name: 'Runova server backup', extensions: [BACKUP_EXTENSION] }],
      };
      const win = getMainWindow();
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    openExternal: (url) => shell.openExternal(url),
    fetch: (url, init) => net.fetch(url as string, init),
    runProgress: (event) =>
      sendToWindow(getMainWindow(), IPC.deployServerBackups.onRunProgress, event),
  });
  setLiveDeployServices({ backups });
  const restores = new ServerRestores({
    backups,
    restoreCore: (request, onProgress) => service.restore(request, onProgress),
    records: {
      sshServers: {
        list: () => store.getSshServers(),
        save: async (servers) => {
          const before = new Map((await store.getSshServers()).map((one) => [one.id, one.host]));
          await store.setSshServers(servers);
          // A server that moved connects to its new address from now on.
          for (const server of servers) {
            if (before.get(server.id) !== server.host) service.links.reset(server.id);
          }
        },
      },
      healthTargets: {
        mutate: (change) => mutateHealth((state) => change(state.targets)),
        changed: broadcastHealthChanged,
      },
      fileSites: { mutate: (change) => mutateFileSites((state) => change(state.sites)) },
      get wordpressSites() {
        const state = wordPressState();
        return state
          ? {
              list: () => state.sites(),
              update: (id: string, change: (site: StoredWpSite) => StoredWpSite) =>
                state.updateSite(id, change),
            }
          : null;
      },
    },
    serverHost: async (serverId) => (await serverOf(serverId))?.host ?? '',
    tempFolder: () => app.getPath('temp'),
    progress: (event) =>
      sendToWindow(getMainWindow(), IPC.deployServerBackups.onRestoreProgress, event),
  });
  registerDeployServerBackupsHandlers({ ipc: ipcMain, backups, restores, guard });
}

/** Docker on each server (E06): containers, their live stats, logs and consoles, and resources. */
function registerDeployDockerIpc(
  service: DeployService,
  guard: (event: IpcMainInvokeEvent) => boolean,
  registries: DeployRegistries,
): void {
  const links = new DockerLinks(service.links);
  const subscriptions = new DockerSubscriptions({ links });
  const ownerOf = subscriptionOwners((ownerId) => subscriptions.dropOwner(ownerId));
  const docker = new DeployDocker({
    links: service.links,
    roles: (id) => service.roles(id),
    // An image pull on the Containers screen signs in with this computer's sign-in too (E08).
    registryAuth: async (reference) =>
      (await registries.authsForRegistries([registryOfImage(reference)]))[0] ?? null,
    // The file manager's sessions on a removed container or volume end with it (E27).
    removed: closeDockerFileSessions,
  });
  setLiveDeployServices({ docker });
  registerDeployDockerHandlers({
    ipc: ipcMain,
    docker,
    subscriptions,
    guard,
    owner: (event) => ownerOf(event.sender),
  });
  // The Database section (E45) finds and reads database containers with the same calls.
  registerDatabaseIpc(docker, guard);
  app.on('will-quit', () => links.closeAll());
}

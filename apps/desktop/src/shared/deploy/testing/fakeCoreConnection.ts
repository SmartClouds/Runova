import type { IStreamResult, Subject } from '@microsoft/signalr';
import type {
  AcceptServerChangesRequest,
  AccountInfo,
  AlertInfo,
  AlertQuery,
  AlertStreamRequest,
  AttackQuery,
  AttackSettings,
  AutoBlockSettings,
  BlockAddressRequest,
  BlocklistSourceRequest,
  BlockSshAddressRequest,
  CertificateIssueRequest,
  CertificateRemoveRequest,
  CertificateUploadRequest,
  CheckBlocklistAddressRequest,
  CloudflareMeshJoin,
  CloudflareTunnelFirewallRequest,
  CloudflareTunnelOffRequest,
  CloudflareTunnelSetup,
  ConsoleInput,
  ConsoleOutput,
  ConsoleRequest,
  ContainerDetails,
  ContainerEnvVariable,
  ContainerLimitsRequest,
  ContainerList,
  ContainerLogBatch,
  ContainerLogLine,
  ContainerLogsRequest,
  ContainerNetworkRequest,
  ContainerProcessesQuery,
  ContainerRemoveRequest,
  ContainerStatsBatch,
  ContainerStatsRequest,
  ContainerSummary,
  CoreDomainRequest,
  CoreDomainStatus,
  CoreUpdateRequest,
  DirectTlsRequest,
  DnsCredentialRequest,
  DockerDiskUsage,
  DockerEvent,
  DockerEventsRequest,
  DockerInstallRequest,
  DockerPruneRequest,
  DockerPruneResult,
  DockerStatus,
  ErrorReportingRequest,
  ExecOutput,
  ExecRequest,
  ExpectSiteFilesRequest,
  FileChmodRequest,
  FileEntry,
  FileListing,
  FilePathRequest,
  FileRemoveRequest,
  FileRenameRequest,
  FileSessionInfo,
  FileTarget,
  FirewallChangeRequest,
  FirewallChangeSetQuery,
  IgnoreMalwareRequest,
  ImageInfo,
  ImagePullRequest,
  ImageRemoveRequest,
  JobInfo,
  JobLogLine,
  JobPage,
  JobQuery,
  JobStreamItem,
  JournalBatch,
  JournalRequest,
  KillProcessRequest,
  ManagedService,
  MetricsHistory,
  MetricsHistoryRequest,
  MetricsSample,
  MetricsStreamRequest,
  NetworkInfo,
  OriginCertificateInstall,
  OriginLockRequest,
  ProcessEvidenceQuery,
  QuarantineMalwareRequest,
  ReviewProcessEvidenceRequest,
  SaveBlocklistKeyRequest,
  SaveSshGuardSettingsRequest,
  SaveSshSignInSettingsRequest,
  ServerChangesQuery,
  SiteFilePreviewRequest,
  SiteLogBatch,
  SiteLogKind,
  SiteLogRequest,
  SiteSettings,
  SiteSnippets,
  SshSignInsQuery,
  StepUpRequest,
  StopProcessContainerRequest,
  StreamProxySettings,
  TelegramNotificationsRequest,
  TrafficDimensionRequest,
  TrafficLive,
  TrafficLiveRequest,
  TrafficReportRequest,
  TrafficSettings,
  TrapRequest,
  TunnelBreakGlassRequest,
  TunnelSshRequest,
  UndoServerChangeRequest,
  VolumeInfo,
} from '../protocol/generated/Runova.ServerCore.Contracts';
import type { ICoreHub } from '../protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import type { FakeCore } from './fakeCore';
import type { FakeConsoleSession } from './fakeDocker';
import { FakeFilesError } from './fakeFiles';
import type { FakeFirewall, FakeFirewallCaller } from './fakeFirewall';
import {
  bindingError,
  connectionClosedError,
  FakeStream,
  invocationError,
  streamError,
  unauthorizedError,
} from './fakeStream';

/**
 * One hub connection to a `FakeCore`, with the core's rules: Viewer reads, Operator jobs, step-up
 * for upgrading everything and rebooting, Admin for automatic updates, and the per-connection
 * stream limits (metrics 2, jobs 4, alerts 2, container stats 2, container logs 4, Docker events 2,
 * consoles 2, site logs 2, 8 in all). Calls the fake has no use for say so.
 */

const LIMITS = {
  metrics: 2,
  job: 4,
  alerts: 2,
  'container-stats': 2,
  'container-logs': 4,
  'docker-events': 2,
  console: 2,
  siteLog: 2,
  trafficLive: 2,
  exec: 2,
  journal: 2,
} as const;
const PER_CONNECTION = 8;
const OPERATORS = new Set(['owner', 'admin', 'operator']);
const ADMINS = new Set(['owner', 'admin']);
const VIEWERS = new Set(['owner', 'admin', 'operator', 'viewer']);
const OWNERS = new Set(['owner']);

export type FakeStreamKind = keyof typeof LIMITS;
type Kind = FakeStreamKind;

interface OpenStream {
  kind: Kind;
  stream: FakeStream<unknown>;
  /** For a job stream, the job it follows; for a site log, `siteId:kind`. */
  jobId?: string;
  /** For a log stream, the container whose log it follows (until the end, or for good). */
  containerId?: string;
  follow?: boolean;
  /** For a stats stream, the containers it asked for (every running one when left out). */
  containerIds?: string[];
}

export class FakeCoreConnection implements ICoreHub {
  closed = false;
  /** Every stream this connection was asked for, open or not, for tests to look at. */
  readonly requested: Array<{ kind: Kind; args: unknown[] }> = [];
  private readonly streams = new Set<OpenStream>();
  private readonly closeListeners: Array<(error?: Error) => void> = [];

  constructor(private readonly core: FakeCore) {}

  /** Streams open right now, by kind. */
  openStreams(kind?: Kind): number {
    return [...this.streams].filter((open) => kind === undefined || open.kind === kind).length;
  }

  onClose(listener: (error?: Error) => void): void {
    this.closeListeners.push(listener);
  }

  /** The connection goes away: its streams fail first, then it reports the close. */
  drop(error: Error = connectionClosedError()): void {
    if (this.closed) return;
    this.closed = true;
    for (const open of [...this.streams]) open.stream.fail(error);
    for (const listener of this.closeListeners) listener(error);
  }

  async stop(): Promise<void> {
    this.drop(connectionClosedError());
  }

  deliverSample(sample: MetricsSample): void {
    for (const open of this.of('metrics')) open.stream.push(sample);
  }

  deliverJobLine(jobId: string, line: JobLogLine): void {
    for (const open of this.of('job')) {
      if (open.jobId === jobId) open.stream.push({ lines: [line] } satisfies JobStreamItem);
    }
  }

  deliverJobEnd(jobId: string, job: JobInfo): void {
    for (const open of this.of('job')) {
      if (open.jobId !== jobId) continue;
      open.stream.push({ lines: [], job: { ...job } } satisfies JobStreamItem);
      open.stream.complete();
    }
  }

  deliverAlert(alert: AlertInfo): void {
    for (const open of this.of('alerts')) open.stream.push({ ...alert });
  }

  deliverSiteLog(siteId: string, kind: SiteLogKind, lines: string[], reset: boolean): void {
    for (const open of this.of('siteLog')) {
      if (open.jobId === `${siteId}:${kind}`) {
        open.stream.push({ lines: [...lines], reset } satisfies SiteLogBatch);
      }
    }
  }

  endAlertStreams(): void {
    for (const open of this.of('alerts')) open.stream.complete();
  }

  deliverContainerStats(batch: ContainerStatsBatch): void {
    for (const open of this.of('container-stats')) {
      const wanted = open.containerIds;
      const samples = wanted
        ? batch.samples.filter((sample) => wanted.includes(sample.containerId))
        : batch.samples;
      open.stream.push({ ...batch, samples });
    }
  }

  deliverContainerLog(containerId: string, line: ContainerLogLine): void {
    for (const open of this.of('container-logs')) {
      if (open.containerId === containerId && open.follow) {
        open.stream.push({ lines: [line] } satisfies ContainerLogBatch);
      }
    }
  }

  /** Ends every log stream of a container, as the engine does when it stops. */
  endContainerLogs(containerId: string): void {
    for (const open of this.of('container-logs')) {
      if (open.containerId === containerId) open.stream.complete();
    }
  }

  deliverDockerEvent(event: DockerEvent): void {
    for (const open of this.of('docker-events')) open.stream.push({ ...event });
  }

  /** Ends every stream of a kind from the core's side, as when it lost the engine. */
  endStreams(kind: Kind): void {
    for (const open of this.of(kind)) open.stream.complete();
  }

  // Account calls: only what the Overview's tests lean on.

  ping = async () => this.answer({ serverTimeUnixMs: this.core.now() });

  getAccount = async (): Promise<AccountInfo> =>
    this.answer({
      userId: 'u1',
      userName: this.core.userName,
      roles: [...this.core.roles],
      twoFactorEnabled: false,
      recoveryCodesLeft: 0,
      sessionId: 'session-1',
      deviceId: 'device-1',
      ...(this.core.stepUpUntil > this.core.now()
        ? { stepUpUntilUnixMs: this.core.stepUpUntil }
        : {}),
    });

  stepUp = async (request: StepUpRequest) => {
    this.assertOpen();
    if (request.password !== this.core.password) {
      throw invocationError('StepUp', 'That password is not right.');
    }
    this.core.stepUpUntil = this.core.now() + 10 * 60_000;
    return { stepUpUntilUnixMs: this.core.stepUpUntil };
  };

  signOut = async () => {
    this.assertOpen();
    queueMicrotask(() => this.drop());
  };

  listDevices = () => this.unused('ListDevices');
  revokeDevice = () => this.unused('RevokeDevice');
  listSessions = () => this.unused('ListSessions');
  revokeSession = () => this.unused('RevokeSession');
  revokeOtherSessions = () => this.unused('RevokeOtherSessions');
  beginTotpSetup = () => this.unused('BeginTotpSetup');
  confirmTotp = () => this.unused('ConfirmTotp');
  disableTotp = () => this.unused('DisableTotp');
  newRecoveryCodes = () => this.unused('NewRecoveryCodes');
  createEnrollmentCode = () => this.unused('CreateEnrollmentCode');
  listUsers = () => this.unused('ListUsers');
  createUser = () => this.unused('CreateUser');
  setUserRole = () => this.unused('SetUserRole');
  setUserDisabled = () => this.unused('SetUserDisabled');
  resetUserPassword = () => this.unused('ResetUserPassword');
  deleteUser = () => this.unused('DeleteUser');
  queryAudit = () => this.unused('QueryAudit');
  verifyAudit = () => this.unused('VerifyAudit');

  // The firewall (E13): every role reads it, Admins change it.

  getFirewallStatus = async () => this.firewall('GetFirewallStatus', false, (fw) => fw.status());
  getFirewallPresets = async () => this.firewall('GetFirewallPresets', false, (fw) => fw.presets());
  listFirewallChangeSets = async (query: FirewallChangeSetQuery) =>
    this.firewall('ListFirewallChangeSets', false, (fw) => fw.history(query.limit));
  getExposure = async () => this.firewall('GetExposure', false, (fw) => fw.exposure());
  previewFirewallChanges = async (request: FirewallChangeRequest) =>
    this.firewall('PreviewFirewallChanges', true, (fw) => fw.preview(request));
  applyFirewallChanges = async (request: FirewallChangeRequest) =>
    this.firewall('ApplyFirewallChanges', true, (fw, caller) => fw.apply(request, caller));
  confirmFirewallChanges = async (changeSetId: string) =>
    this.firewall('ConfirmFirewallChanges', true, (fw, caller) => fw.confirm(changeSetId, caller));
  revertFirewallChanges = async (changeSetId: string) =>
    this.firewall('RevertFirewallChanges', true, (fw) => fw.revert(changeSetId));

  // Direct TLS (E16): every role reads it, Owners change it, turning it on needs a step-up.

  getDirectTls = async () => {
    this.assertOpen();
    this.assertRole('GetDirectTls', VIEWERS);
    return this.answer({ ...this.core.directTls });
  };
  enableDirectTls = async (request: DirectTlsRequest) => {
    this.assertOpen();
    this.assertRole('EnableDirectTls', OWNERS);
    if (this.core.stepUpUntil <= this.core.now()) throw unauthorizedError('EnableDirectTls');
    if (!Number.isInteger(request.port) || request.port < 1024 || request.port > 65535) {
      throw invocationError('EnableDirectTls', 'Pick a port from 1024 up.');
    }
    this.core.directTls = {
      ...this.core.directTls,
      enabled: true,
      listening: true,
      port: request.port,
      sources: request.sources ?? [],
      changedAtUnixMs: this.core.now(),
      changedBy: this.core.userName,
    };
    return this.answer({ ...this.core.directTls });
  };
  disableDirectTls = async () => {
    this.assertOpen();
    this.assertRole('DisableDirectTls', OWNERS);
    this.core.directTls = {
      ...this.core.directTls,
      enabled: false,
      listening: false,
      changedAtUnixMs: this.core.now(),
      changedBy: this.core.userName,
    };
    return this.answer({ ...this.core.directTls });
  };

  // The core domain (E44): every role reads it, Owners change it, turning it on needs a step-up.

  /** As the core tells it: behind the tunnel the domain needs no certificate of its own. */
  private coreDomainNow(): CoreDomainStatus {
    const stored = this.core.coreDomain;
    const tunneled = stored.tunneled || this.core.tunnel.enabled;
    return {
      ...stored,
      tunneled,
      ready: stored.ready || (stored.enabled && stored.mode === 'cloudflare' && tunneled),
    };
  }

  /** With SSH closed the domain is the only way in, so the core will not give it up. */
  private keepWayIn(method: string): void {
    if (!this.core.coreDomain.enabled || this.core.tunnel.status().sshMode !== 'closed') return;
    throw invocationError(
      method,
      'SSH is closed, so the core domain is the only way in to this server. Open SSH first, or turn off secure access, then turn the domain off.',
    );
  }

  getCoreDomain = async () => {
    this.assertOpen();
    this.assertRole('GetCoreDomain', VIEWERS);
    return this.answer(this.coreDomainNow());
  };
  enableCoreDomain = async (request: CoreDomainRequest) => {
    this.assertOpen();
    this.assertRole('EnableCoreDomain', OWNERS);
    if (this.core.stepUpUntil <= this.core.now()) throw unauthorizedError('EnableCoreDomain');
    const status = this.core.coreDomain;
    if (!status.nginxInstalled) {
      throw invocationError(
        'EnableCoreDomain',
        'nginx is not installed on this server. Install it under Websites first, then come back here.',
      );
    }
    const domain = request.domain.trim().toLowerCase();
    if (!domain.includes('.') || domain.startsWith('*.')) {
      throw invocationError(
        'EnableCoreDomain',
        'The server core answers for one domain, not a wildcard.',
      );
    }
    const mode = request.mode ?? 'direct';
    if (mode === 'direct' && status.originLocked) {
      throw invocationError(
        'EnableCoreDomain',
        'The Cloudflare origin lock lets only Cloudflare reach ports 80 and 443, so the domain cannot point straight at the server. Choose Through Cloudflare, or turn the origin lock off under Firewall first.',
      );
    }
    const sameDomain = status.domain === domain;
    if (!sameDomain || status.mode !== mode) this.keepWayIn('EnableCoreDomain');
    this.core.coreDomain = {
      ...status,
      enabled: true,
      domain,
      sources: request.sources ?? [],
      mode,
      listening: true,
      siteApplied: true,
      certificate: sameDomain ? status.certificate : undefined,
      ready: sameDomain && status.certificate !== undefined,
      changedAtUnixMs: this.core.now(),
      changedBy: this.core.userName,
    };
    return this.answer(this.coreDomainNow());
  };
  disableCoreDomain = async () => {
    this.assertOpen();
    this.assertRole('DisableCoreDomain', OWNERS);
    this.keepWayIn('DisableCoreDomain');
    this.core.coreDomain = {
      ...this.core.coreDomain,
      enabled: false,
      listening: false,
      siteApplied: false,
      ready: false,
      certificate: undefined,
      changedAtUnixMs: this.core.now(),
      changedBy: this.core.userName,
    };
    return this.answer({ ...this.core.coreDomain });
  };

  // Error reporting (E29): Admins read and test it, Owners change it with a step-up.

  getErrorReporting = async () => {
    this.assertOpen();
    this.assertRole('GetErrorReporting', ADMINS);
    return this.answer({ ...this.core.errorReporting.status });
  };
  saveErrorReporting = async (request: ErrorReportingRequest) => {
    this.assertOpen();
    this.assertRole('SaveErrorReporting', OWNERS);
    if (this.core.stepUpUntil <= this.core.now()) throw unauthorizedError('SaveErrorReporting');
    return this.answer(this.core.errorReporting.save(request));
  };
  removeErrorReporting = async () => {
    this.assertOpen();
    this.assertRole('RemoveErrorReporting', OWNERS);
    if (this.core.stepUpUntil <= this.core.now()) throw unauthorizedError('RemoveErrorReporting');
    return this.answer(this.core.errorReporting.remove());
  };
  sendErrorReportingTest = async () => {
    this.assertOpen();
    this.assertRole('SendErrorReportingTest', ADMINS);
    return this.answer(this.core.errorReporting.test());
  };

  // Telegram notifications (E30): Admins read and test them, Owners change them with a step-up.

  getTelegramNotifications = async () => {
    this.assertOpen();
    this.assertRole('GetTelegramNotifications', ADMINS);
    return this.answer({ ...this.core.telegram.status });
  };
  saveTelegramNotifications = async (request: TelegramNotificationsRequest) => {
    this.assertOpen();
    this.assertRole('SaveTelegramNotifications', OWNERS);
    if (this.core.stepUpUntil <= this.core.now()) {
      throw unauthorizedError('SaveTelegramNotifications');
    }
    return this.answer(this.core.telegram.save(request));
  };
  removeTelegramNotifications = async () => {
    this.assertOpen();
    this.assertRole('RemoveTelegramNotifications', OWNERS);
    if (this.core.stepUpUntil <= this.core.now()) {
      throw unauthorizedError('RemoveTelegramNotifications');
    }
    return this.answer(this.core.telegram.remove());
  };
  sendTelegramNotificationTest = async () => {
    this.assertOpen();
    this.assertRole('SendTelegramNotificationTest', ADMINS);
    return this.answer(this.core.telegram.test());
  };

  // Website traffic (E109) and attacks (E110): every role reads, Admins change and block,
  // deleting statistics needs a step-up, and auto-block is an Owner's call with one.

  getTrafficStatus = async () => this.traffic('GetTrafficStatus', VIEWERS, (t) => t.status());
  getTrafficReport = async (request: TrafficReportRequest) =>
    this.traffic('GetTrafficReport', VIEWERS, (t) => t.report(request));
  getTrafficDimension = async (request: TrafficDimensionRequest) =>
    this.traffic('GetTrafficDimension', VIEWERS, (t) => t.dimension(request));
  streamTrafficLive = (request: TrafficLiveRequest): IStreamResult<TrafficLive> =>
    this.open<TrafficLive>('trafficLive', [request], (stream) => {
      if (this.core.trafficMissing) {
        stream.fail(streamError('Method does not exist.'));
        return;
      }
      if (!this.core.roles.some((role) => VIEWERS.has(role))) {
        stream.fail(unauthorizedError('StreamTrafficLive'));
        return;
      }
      stream.push(this.core.traffic.live(request.siteId));
    });
  saveTrafficSettings = async (settings: TrafficSettings) =>
    this.traffic('SaveTrafficSettings', ADMINS, (t) => t.saveSettings(settings));
  deleteTrafficData = async (siteId: string) =>
    this.traffic('DeleteTrafficData', ADMINS, (t) => t.deleteData(siteId ?? null), {
      stepUp: true,
    });
  listAttacks = async (query: AttackQuery) =>
    this.traffic('ListAttacks', VIEWERS, (t) => t.attacks(query));
  getAttack = async (id: number) => this.traffic('GetAttack', VIEWERS, (t) => t.attack(id));
  saveAttackSettings = async (settings: AttackSettings) =>
    this.traffic('SaveAttackSettings', ADMINS, (t) => t.saveAttackSettings(settings));
  saveAutoBlock = async (settings: AutoBlockSettings) =>
    this.traffic('SaveAutoBlock', OWNERS, (t) => t.saveAutoBlock(settings), { stepUp: true });
  listBlockedAddresses = async () =>
    this.traffic('ListBlockedAddresses', VIEWERS, (t) => t.blocked());
  blockAddress = async (request: BlockAddressRequest) =>
    this.traffic('BlockAddress', ADMINS, (t) => t.block(request));
  unblockAddress = async (blockId: number) =>
    this.traffic('UnblockAddress', ADMINS, (t) => t.unblock(blockId));
  forgiveAddress = async (blockId: number) =>
    this.traffic('ForgiveAddress', ADMINS, (t) => {
      this.assertForgive('ForgiveAddress');
      t.unblock(blockId, true);
    });
  // Trap paths (T035): every role reads and checks, Admins add and remove.
  listTraps = async (siteId: string) =>
    this.traffic('ListTraps', VIEWERS, (t) =>
      this.trapWork('ListTraps', () => t.listTraps(siteId)),
    );
  checkTrap = async (request: TrapRequest) =>
    this.traffic('CheckTrap', VIEWERS, (t) =>
      this.trapWork('CheckTrap', () => t.checkTrap(request)),
    );
  addTrap = async (request: TrapRequest) =>
    this.traffic('AddTrap', ADMINS, (t) => this.trapWork('AddTrap', () => t.addTrap(request)));
  addSuggestedTraps = async (siteId: string) =>
    this.traffic('AddSuggestedTraps', ADMINS, (t) =>
      this.trapWork('AddSuggestedTraps', () => t.addSuggestedTraps(siteId)),
    );
  removeTrap = async (siteId: string, trapId: number) =>
    this.traffic('RemoveTrap', ADMINS, (t) =>
      this.trapWork('RemoveTrap', () => t.removeTrap(siteId, trapId)),
    );

  // The SSH guard (T031): every role reads, Admins block, unblock and set it up, and auto-block
  // is an Owner's call with a step-up.

  getSshAttempts = async () => this.sshGuard('GetSshAttempts', VIEWERS, (g) => g.attempts());
  listSshBlocks = async () => this.sshGuard('ListSshBlocks', VIEWERS, (g) => g.blocks());
  blockSshAddress = async (request: BlockSshAddressRequest) =>
    this.sshGuard('BlockSshAddress', ADMINS, (g) => g.block(request));
  unblockSshAddress = async (blockId: number) =>
    this.sshGuard('UnblockSshAddress', ADMINS, (g) => g.unblock(blockId));
  forgiveSshAddress = async (blockId: number) =>
    this.sshGuard('ForgiveSshAddress', ADMINS, (g) => {
      this.assertForgive('ForgiveSshAddress');
      return g.unblock(blockId, true);
    });
  saveSshGuardSettings = async (request: SaveSshGuardSettingsRequest) =>
    this.sshGuard('SaveSshGuardSettings', ADMINS, (g) => g.saveSettings(request));
  saveSshAutoBlock = async (autoBlock: boolean) =>
    this.sshGuard('SaveSshAutoBlock', OWNERS, (g) => g.saveAutoBlock(autoBlock), { stepUp: true });
  // SSH sign-ins (T033): every role reads them; the settings are an Owner's call with a step-up.
  listSshSignIns = async (query: SshSignInsQuery) =>
    this.sshGuard('ListSshSignIns', VIEWERS, (g) => g.listSignIns(query));
  saveSshSignInSettings = async (request: SaveSshSignInSettingsRequest) =>
    this.sshGuard('SaveSshSignInSettings', OWNERS, (g) => g.saveSignInSettings(request), {
      stepUp: true,
    });

  // Files changed since the release (T032): every role reads, Operators check, Admins read a file
  // and mark paths as expected.

  getSiteFiles = async (siteId: string) =>
    this.siteFiles('GetSiteFiles', VIEWERS, (f) => f.status(siteId));
  checkSiteFiles = async (siteId: string) =>
    this.siteFiles('CheckSiteFiles', OPERATORS, (f) => f.check(siteId));
  previewSiteFile = async (request: SiteFilePreviewRequest) =>
    this.siteFiles('PreviewSiteFile', ADMINS, (f) => f.preview(request));
  expectSiteFiles = async (request: ExpectSiteFilesRequest) =>
    this.siteFiles('ExpectSiteFiles', ADMINS, (f) => f.expect(request));
  removeSiteFileExpectation = async (siteId: string, expectationId: number) =>
    this.siteFiles('RemoveSiteFileExpectation', ADMINS, (f) =>
      f.removeExpectation(siteId, expectationId),
    );

  // The malware scan (T036): every role reads (snippets for Admins), Operators scan, Admins
  // quarantine, restore and mark, Owners delete for good with a fresh step-up.

  getMalwareScan = async (siteId: string) =>
    this.malware('GetMalwareScan', VIEWERS, (m) =>
      m.status(
        siteId,
        this.core.roles.some((role) => ADMINS.has(role)),
      ),
    );
  scanSiteForMalware = async (siteId: string) =>
    this.malware('ScanSiteForMalware', OPERATORS, (m) => m.scan(siteId));
  quarantineMalware = async (request: QuarantineMalwareRequest) =>
    this.malware('QuarantineMalware', ADMINS, (m) => m.quarantine(request));
  restoreQuarantined = async (siteId: string, quarantineId: number) =>
    this.malware('RestoreQuarantined', ADMINS, (m) => m.restore(siteId, quarantineId));
  deleteQuarantined = async (siteId: string, quarantineId: number) =>
    this.malware('DeleteQuarantined', OWNERS, (m) => m.remove(siteId, quarantineId), {
      stepUp: true,
    });
  ignoreMalwareFinding = async (request: IgnoreMalwareRequest) =>
    this.malware('IgnoreMalwareFinding', ADMINS, (m) => m.ignore(request));
  removeMalwareIgnore = async (siteId: string, ignoreId: number) =>
    this.malware('RemoveMalwareIgnore', ADMINS, (m) => m.removeIgnore(siteId, ignoreId));

  // The Server changes card (T037): Admins read it and check now; "This was me" and Undo need a
  // fresh step-up as well.

  getServerChanges = async (query: ServerChangesQuery | null | undefined) =>
    this.serverChangesCall('GetServerChanges', (c) => c.report(query));
  checkServerChanges = async () => this.serverChangesCall('CheckServerChanges', (c) => c.check());
  acceptServerChanges = async (request: AcceptServerChangesRequest) =>
    this.serverChangesCall('AcceptServerChanges', (c) => c.accept(request), { stepUp: true });
  undoServerChange = async (request: UndoServerChangeRequest) =>
    this.serverChangesCall('UndoServerChange', (c) => c.undo(request), { stepUp: true });

  // Suspicious processes (T038): Admins only, and no step-up for Kill or Stop.

  getProcessEvidence = async (query: ProcessEvidenceQuery | null | undefined) =>
    this.processWatchCall('GetProcessEvidence', (w) => w.report(query));
  getContainerProcesses = async (query: ContainerProcessesQuery | null | undefined) =>
    this.processWatchCall('GetContainerProcesses', (w) => w.tree(query));
  killProcess = async (request: KillProcessRequest) =>
    this.processWatchCall('KillProcess', (w) => w.kill(request));
  stopProcessContainer = async (request: StopProcessContainerRequest) =>
    this.processWatchCall('StopProcessContainer', (w) => w.stop(request));
  reviewProcessEvidence = async (request: ReviewProcessEvidenceRequest) =>
    this.processWatchCall('ReviewProcessEvidence', (w) => w.review(request));

  // Shared blocklists (T039): Viewers read and check, Admins turn off and update, an Owner with a
  // step-up turns a source on and saves its key.

  listBlocklists = async () => this.blocklistCall('ListBlocklists', VIEWERS, (b) => b.info());
  checkBlocklistAddress = async (request: CheckBlocklistAddressRequest) =>
    this.blocklistCall('CheckBlocklistAddress', VIEWERS, (b) => b.check(request.address));
  enableBlocklist = async (request: BlocklistSourceRequest) =>
    this.blocklistCall('EnableBlocklist', OWNERS, (b) => b.enable(request.sourceId), true);
  disableBlocklist = async (request: BlocklistSourceRequest) =>
    this.blocklistCall('DisableBlocklist', ADMINS, (b) => b.disable(request.sourceId));
  saveBlocklistKey = async (request: SaveBlocklistKeyRequest) =>
    this.blocklistCall(
      'SaveBlocklistKey',
      OWNERS,
      (b) => b.saveKey(request.sourceId, request.key),
      true,
    );
  refreshBlocklists = async () =>
    this.blocklistCall('RefreshBlocklists', ADMINS, (b) => b.refresh());

  /** Pushes a live reading to every traffic stream for that site (or for every site). */
  deliverTrafficLive(live: TrafficLive): void {
    for (const open of this.of('trafficLive')) open.stream.push({ ...live });
  }

  // The core updating itself: an Owner with a step-up. The test says how the core answers.

  updateCore = async (request: CoreUpdateRequest) => {
    this.assertOpen();
    this.assertRole('UpdateCore', OWNERS);
    if (this.core.stepUpUntil <= this.core.now()) throw unauthorizedError('UpdateCore');
    this.core.coreUpdates.push(request);
    return this.answer(this.core.answerCoreUpdate(request));
  };

  // Websites and certificates: Viewers read, Admins change, Owners write snippets, and taking a
  // certificate off needs a step-up as well.

  getNginxStatus = async () => this.answer({ ...this.core.nginx.status });
  listSites = async () =>
    this.answer([...this.core.nginx.sites.values()].map((site) => ({ ...site })));
  listStreamProxies = async () =>
    this.answer([...this.core.nginx.streams.values()].map((proxy) => ({ ...proxy })));
  listCertificates = async () => this.answer(this.core.nginx.certificates());
  streamSiteLog = (request: SiteLogRequest): IStreamResult<SiteLogBatch> =>
    this.open<SiteLogBatch>(
      'siteLog',
      [request],
      (stream) => {
        if (!this.core.nginx.sites.has(request.siteId)) {
          stream.fail(streamError('There is no such site.'));
          return;
        }
        const lines = this.core.nginx.tail(request.siteId, request.kind, request.tailLines);
        stream.push({ lines, reset: false });
        if (!request.follow) stream.complete();
      },
      `${request.siteId}:${request.kind}`,
    );
  installNginx = async () => this.web('InstallNginx', ADMINS, (nginx) => nginx.install());
  // The firewall for requests (T041): every role reads, Admins install.
  getWafStatus = async () => this.answer(this.core.nginx.wafStatus());
  installWaf = async () => this.web('InstallWaf', ADMINS, (nginx) => nginx.installWaf());
  getWafFindings = async (siteId: string) => this.answer(this.core.nginx.findings(siteId));
  saveSite = async (settings: SiteSettings) =>
    this.web('SaveSite', ADMINS, (nginx) => nginx.saveSite(settings));
  deleteSite = async (siteId: string) =>
    this.web('DeleteSite', ADMINS, (nginx) => nginx.deleteSite(siteId));
  saveStreamProxy = async (settings: StreamProxySettings) =>
    this.web('SaveStreamProxy', ADMINS, (nginx) => nginx.saveStream(settings));
  deleteStreamProxy = async (proxyId: string) =>
    this.web('DeleteStreamProxy', ADMINS, (nginx) => nginx.deleteStream(proxyId));
  applyNginx = async () => this.web('ApplyNginx', ADMINS, (nginx) => nginx.apply());
  issueCertificate = async (request: CertificateIssueRequest) =>
    this.web('IssueCertificate', ADMINS, (nginx) => nginx.issue(request));
  renewCertificate = async (siteId: string) =>
    this.web('RenewCertificate', ADMINS, (nginx) => nginx.renew(siteId));
  uploadCertificate = async (request: CertificateUploadRequest) =>
    this.web('UploadCertificate', ADMINS, (nginx) => nginx.upload(request));
  removeCertificate = async (request: CertificateRemoveRequest) =>
    this.web('RemoveCertificate', ADMINS, (nginx) => nginx.removeCertificate(request), {
      stepUp: true,
    });
  setSiteSnippets = async (snippets: SiteSnippets) =>
    this.web('SetSiteSnippets', OWNERS, (nginx) => nginx.setSnippets(snippets));

  // Cloudflare (E14): every role reads the lock and the DNS token list; Admins change them. The
  // lock's firewall change is the fake firewall's own, so ConfirmFirewallChanges settles it.

  getOriginLock = async () =>
    this.firewall('GetOriginLock', false, () => this.core.cloudflare.status());
  previewOriginLock = async (request: OriginLockRequest) =>
    this.firewall('PreviewOriginLock', true, () => this.core.cloudflare.preview(request));
  applyOriginLock = async (request: OriginLockRequest) =>
    this.firewall('ApplyOriginLock', true, (_fw, caller) =>
      this.core.cloudflare.apply(request, caller),
    );
  refreshCloudflareRanges = async () =>
    this.firewall('RefreshCloudflareRanges', true, () => this.core.cloudflare.status());
  createOriginCertificateRequest = async (siteId: string) =>
    this.web('CreateOriginCertificateRequest', ADMINS, () =>
      this.core.cloudflare.createRequest(siteId),
    );
  installOriginCertificate = async (request: OriginCertificateInstall) =>
    this.web('InstallOriginCertificate', ADMINS, () => this.core.cloudflare.install(request));
  listDnsCredentials = async () =>
    this.web('ListDnsCredentials', VIEWERS, () => this.core.cloudflare.listCredentials());
  saveDnsCredential = async (request: DnsCredentialRequest) =>
    this.web('SaveDnsCredential', ADMINS, () =>
      this.core.cloudflare.saveCredential(request, this.core.userName),
    );
  removeDnsCredential = async (zone: string) =>
    this.web('RemoveDnsCredential', ADMINS, () => this.core.cloudflare.removeCredential(zone));

  // The Cloudflare Tunnel (E95): every role reads it, Admins change it; closing SSH and
  // break-glass are the Owner's. Its firewall steps are the fake firewall's change sets.

  getCloudflareTunnel = async () =>
    this.firewall('GetCloudflareTunnel', false, () => this.core.tunnel.status());
  startCloudflareTunnel = async (request: CloudflareTunnelSetup) =>
    this.firewall('StartCloudflareTunnel', true, () => {
      const { enabled, mode, domain } = this.core.coreDomain;
      if (enabled && mode === 'direct') {
        throw new Error(
          `The core domain ${domain} points straight at the server, and the tunnel closes the ports it needs. Under Security, Connection, switch it to Through Cloudflare or turn it off first.`,
        );
      }
      return this.core.tunnel.start(request);
    });
  previewCloudflareTunnelPorts = async (_request: CloudflareTunnelFirewallRequest) =>
    this.firewall('PreviewCloudflareTunnelPorts', true, () => this.core.tunnel.previewPorts());
  closeCloudflareTunnelPorts = async (request: CloudflareTunnelFirewallRequest) =>
    this.firewall('CloseCloudflareTunnelPorts', true, (_fw, caller) =>
      this.core.tunnel.closePorts(request, caller),
    );
  previewTunnelSsh = async (request: TunnelSshRequest) =>
    this.firewall('PreviewTunnelSsh', true, () => this.core.tunnel.previewSsh(request));
  applyTunnelSsh = async (request: TunnelSshRequest) => {
    if (request.mode === 'closed') this.assertRole('ApplyTunnelSsh', OWNERS);
    return this.firewall('ApplyTunnelSsh', true, (_fw, caller) =>
      this.core.tunnel.applySsh(request, caller),
    );
  };
  previewCloudflareTunnelOff = async (request: CloudflareTunnelOffRequest) =>
    this.firewall('PreviewCloudflareTunnelOff', true, () => this.core.tunnel.previewOff(request));
  turnOffCloudflareTunnel = async (request: CloudflareTunnelOffRequest) =>
    this.firewall('TurnOffCloudflareTunnel', true, (_fw, caller) =>
      this.core.tunnel.turnOff(request, caller),
    );
  setTunnelBreakGlass = async (request: TunnelBreakGlassRequest) =>
    this.web('SetTunnelBreakGlass', OWNERS, () => this.core.tunnel.setBreakGlass(request));
  joinCloudflareMesh = async (request: CloudflareMeshJoin) =>
    this.firewall('JoinCloudflareMesh', true, () => this.core.tunnel.joinMesh(request));
  // Logs center and Deploy AI (E09), Admins only; the rules are FakeAssistant's.

  getAssistantMode = async () => {
    this.assertOpen();
    this.assertRole('GetAssistantMode', ADMINS);
    return this.core.assistant.mode();
  };

  enableAutoRunDiagnostics = async () => {
    this.assertOpen();
    this.assertRole('EnableAutoRunDiagnostics', ADMINS);
    if (this.core.stepUpUntil <= this.core.now())
      throw unauthorizedError('EnableAutoRunDiagnostics');
    this.core.assistant.autoRun = true;
    return this.core.assistant.mode();
  };

  disableAutoRunDiagnostics = async () => {
    this.assertOpen();
    this.assertRole('DisableAutoRunDiagnostics', ADMINS);
    this.core.assistant.autoRun = false;
    return this.core.assistant.mode();
  };

  newExecApproval = async () => {
    this.assertOpen();
    this.assertRole('NewExecApproval', ADMINS);
    return this.core.assistant.issue();
  };

  streamExec = (request: ExecRequest): IStreamResult<ExecOutput> =>
    this.open<ExecOutput>('exec', [request], (stream) => {
      if (!this.core.roles.some((role) => ADMINS.has(role))) {
        stream.fail(unauthorizedError('StreamExec'));
        return;
      }
      const refused = this.core.assistant.admit(request);
      if (refused) {
        stream.fail(streamError(refused));
        return;
      }
      for (const item of this.core.assistant.output(request.command)) stream.push(item);
      stream.complete();
    });

  streamJournal = (request: JournalRequest): IStreamResult<JournalBatch> =>
    this.open<JournalBatch>('journal', [request], (stream) => {
      if (!this.core.roles.some((role) => ADMINS.has(role))) {
        stream.fail(unauthorizedError('StreamJournal'));
        return;
      }
      stream.push({ lines: this.core.assistant.journal.get(request.unit) ?? [] });
      if (!request.follow) stream.complete();
    });

  // Compose stacks (E07): the desktop does not call these through the fake yet.

  listStacks = () => this.unused('ListStacks');
  getStack = () => this.unused('GetStack');
  getStackRevisionFiles = () => this.unused('GetStackRevisionFiles');
  createStack = () => this.unused('CreateStack');
  acknowledgeStackRisks = () => this.unused('AcknowledgeStackRisks');
  deployStack = () => this.unused('DeployStack');
  rollbackStack = () => this.unused('RollbackStack');
  runStackAction = () => this.unused('RunStackAction');
  reviseStack = () => this.unused('ReviseStack');
  revealStackEnv = () => this.unused('RevealStackEnv');
  deleteStack = () => this.unused('DeleteStack');
  deleteStackWithVolumes = () => this.unused('DeleteStackWithVolumes');

  // Private registries (E08): the desktop's tests use their own hub doubles for these.

  deployStackWithRegistries = () => this.unused('DeployStackWithRegistries');
  rollbackStackWithRegistries = () => this.unused('RollbackStackWithRegistries');
  listRegistryCredentials = () => this.unused('ListRegistryCredentials');
  saveRegistryCredential = () => this.unused('SaveRegistryCredential');
  deleteRegistryCredential = () => this.unused('DeleteRegistryCredential');
  // GitHub Release images (E105): their tests use hub stubs of their own.
  listReleaseTokens = () => this.unused('ListReleaseTokens');
  saveReleaseToken = () => this.unused('SaveReleaseToken');
  deleteReleaseToken = () => this.unused('DeleteReleaseToken');
  checkReleaseAccess = () => this.unused('CheckReleaseAccess');

  // The Security center (E15): its tests use hub stubs of their own.

  getSecurityChecklist = () => this.unused('GetSecurityChecklist');
  previewSshHardening = () => this.unused('PreviewSshHardening');
  applySshHardening = () => this.unused('ApplySshHardening');
  confirmSshHardening = () => this.unused('ConfirmSshHardening');
  revertSshHardening = () => this.unused('RevertSshHardening');
  // The checklist's container items (T040) are tested with plain fakes in hardening.test.ts.
  ignoreChecklistItem = () => this.unused('IgnoreChecklistItem');
  removeChecklistIgnore = () => this.unused('RemoveChecklistIgnore');
  previewContainerPortFix = () => this.unused('PreviewContainerPortFix');
  applyContainerPortFix = () => this.unused('ApplyContainerPortFix');
  createBackup = () => this.unused('CreateBackup');
  deleteBackup = () => this.unused('DeleteBackup');
  // Server backups (E28) have tests of their own with plain fakes.
  getBackupSecret = () => this.unused('GetBackupSecret');
  setBackupSecret = () => this.unused('SetBackupSecret');
  listBackupDestinations = () => this.unused('ListBackupDestinations');
  saveBackupDestination = () => this.unused('SaveBackupDestination');
  deleteBackupDestination = () => this.unused('DeleteBackupDestination');
  testBackupDestination = () => this.unused('TestBackupDestination');
  listBackupPlans = () => this.unused('ListBackupPlans');
  saveBackupPlan = () => this.unused('SaveBackupPlan');
  deleteBackupPlan = () => this.unused('DeleteBackupPlan');
  previewBackupPlan = () => this.unused('PreviewBackupPlan');
  runBackupPlan = () => this.unused('RunBackupPlan');
  runBackupNow = () => this.unused('RunBackupNow');
  listBackupRuns = () => this.unused('ListBackupRuns');
  getBackupRun = () => this.unused('GetBackupRun');
  listStoredBackups = () => this.unused('ListStoredBackups');
  deleteStoredBackup = () => this.unused('DeleteStoredBackup');
  startTelegramLogin = () => this.unused('StartTelegramLogin');
  continueTelegramLogin = () => this.unused('ContinueTelegramLogin');
  fetchStoredBackup = () => this.unused('FetchStoredBackup');
  getBackupFetch = () => this.unused('GetBackupFetch');
  getPendingServerRestore = () => this.unused('GetPendingServerRestore');
  runServerRestore = () => this.unused('RunServerRestore');
  getServerRestoreStatus = () => this.unused('GetServerRestoreStatus');

  // Reading the server.

  getSystemInfo = async () => this.answer({ ...this.core.system });

  listServices = async () => this.answer(this.core.services.map((service) => ({ ...service })));

  getMetricsHistory = async (request: MetricsHistoryRequest): Promise<MetricsHistory> => {
    const samples = this.core.samples.filter(
      (sample) =>
        (request.fromUnixMs === undefined || sample.atUnixMs >= request.fromUnixMs) &&
        (request.toUnixMs === undefined || sample.atUnixMs < request.toUnixMs),
    );
    return this.answer({ resolution: request.resolution, intervalSeconds: 1, samples });
  };

  getUpdates = async () => this.answer({ ...this.core.updates });

  listJobs = async (query: JobQuery): Promise<JobPage> => {
    const jobs = [...this.core.jobs.values()]
      .map((job) => ({ ...job.info }))
      .filter((job) => !query.activeOnly || job.state === 'running')
      .filter(
        (job) =>
          query.beforeCreatedAtUnixMs === undefined ||
          job.createdAtUnixMs < query.beforeCreatedAtUnixMs,
      )
      .sort((a, b) => b.createdAtUnixMs - a.createdAtUnixMs);
    return this.answer({ jobs: jobs.slice(0, query.limit ?? 50) });
  };

  getJob = async (jobId: string): Promise<JobInfo> => {
    this.assertOpen();
    const job = this.core.jobs.get(jobId);
    if (!job) throw invocationError('GetJob', 'There is no such job.');
    return { ...job.info };
  };

  listAlerts = async (query: AlertQuery): Promise<AlertInfo[]> =>
    this.answer(
      [...this.core.alerts.values()]
        .filter((alert) => query.includeResolved || !alert.resolvedAtUnixMs)
        .sort((a, b) => b.revision - a.revision)
        .slice(0, query.limit ?? 100)
        .map((alert) => ({ ...alert })),
    );

  streamMetrics = (request: MetricsStreamRequest): IStreamResult<MetricsSample> =>
    this.open<MetricsSample>('metrics', [request], (stream) => {
      if (request.sinceUnixMs === undefined) return;
      const since = request.sinceUnixMs;
      for (const sample of this.core.samples) {
        if (sample.atUnixMs > since) stream.push(sample);
      }
    });

  streamJob = (jobId: string, afterSeq: number): IStreamResult<JobStreamItem> =>
    this.open<JobStreamItem>(
      'job',
      [jobId, afterSeq],
      (stream) => {
        const job = this.core.jobs.get(jobId);
        if (!job) {
          stream.fail(streamError('There is no such job.'));
          return;
        }
        // As the core does: the first item carries the job, the last one its final state.
        const lines = job.lines.filter((line) => line.seq > afterSeq);
        const finished = job.info.state !== 'running';
        if (lines.length > 0 || !finished) stream.push({ lines, job: { ...job.info } });
        if (finished) {
          stream.push({ lines: [], job: { ...job.info } });
          stream.complete();
        }
      },
      jobId,
    );

  streamAlerts = (request: AlertStreamRequest): IStreamResult<AlertInfo> =>
    this.open<AlertInfo>('alerts', [request], (stream) => {
      for (const alert of this.core.changesAfter(request.afterRevision)) stream.push({ ...alert });
    });

  // Changing the server: each starts a job and returns it.

  checkForUpdates = async () => this.job('CheckForUpdates', 'packagesRefresh', 'Check for updates');

  upgradeSecurityPackages = async () =>
    this.job('UpgradeSecurityPackages', 'packagesUpgradeSecurity', 'Install security updates');

  upgradeAllPackages = async () =>
    this.job('UpgradeAllPackages', 'packagesUpgrade', 'Upgrade all packages', { stepUp: true });

  rebootServer = async () => {
    const job = this.job('RebootServer', 'reboot', 'Reboot the server', {
      stepUp: true,
      cancellable: false,
    });
    this.core.rebootRequested = true;
    return job;
  };

  restartService = async (service: ManagedService) =>
    this.job(
      'RestartService',
      'serviceRestart',
      service === 'docker' ? 'Restart Docker' : 'Restart nginx',
      { resource: service },
    );

  setAutomaticSecurityUpdates = async (enabled: boolean) =>
    this.job(
      'SetAutomaticSecurityUpdates',
      'automaticUpdates',
      enabled ? 'Turn on automatic security updates' : 'Turn off automatic security updates',
      { admin: true },
    );

  cancelJob = async (jobId: string): Promise<void> => {
    this.assertOpen();
    this.assertRole('CancelJob', OPERATORS);
    const job = this.core.jobs.get(jobId);
    if (!job) throw invocationError('CancelJob', 'There is no such job.');
    if (job.info.state !== 'running') {
      throw invocationError('CancelJob', 'This job has already finished.');
    }
    if (!job.info.cancellable) {
      throw invocationError('CancelJob', 'This job cannot be stopped once it has started.');
    }
    this.core.finishJob(jobId, 'cancelled');
  };

  acknowledgeAlert = async (alertId: number): Promise<AlertInfo> => {
    this.assertOpen();
    this.assertRole('AcknowledgeAlert', OPERATORS);
    if (!this.core.alerts.has(alertId)) {
      throw invocationError('AcknowledgeAlert', 'There is no such alert.');
    }
    return this.core.acknowledge(alertId);
  };

  // Docker (E06): Viewer reads, Operator runs the lifecycle and pulls, Admin opens consoles,
  // removes volumes, prunes and installs, and revealing environment values takes a step-up too.

  getDockerStatus = async (): Promise<DockerStatus> =>
    this.answer({
      ...this.docker.status,
      conflictingPackages: [...this.docker.status.conflictingPackages],
    });

  listContainers = async (): Promise<ContainerList> => this.answer(this.docker.list());

  inspectContainer = async (containerId: string): Promise<ContainerDetails> =>
    this.docker.details(this.container('InspectContainer', containerId));

  revealContainerEnv = async (containerId: string): Promise<ContainerEnvVariable[]> => {
    this.assertOpen();
    this.assertRole('RevealContainerEnv', ADMINS);
    if (this.core.stepUpUntil <= this.core.now()) throw unauthorizedError('RevealContainerEnv');
    return this.docker.env(this.container('RevealContainerEnv', containerId));
  };

  startContainer = async (containerId: string) =>
    this.lifecycle('StartContainer', containerId, 'running', 'start');

  stopContainer = async (containerId: string, _timeoutSeconds?: number) =>
    this.lifecycle('StopContainer', containerId, 'exited', 'die');

  restartContainer = async (containerId: string, _timeoutSeconds?: number) =>
    this.lifecycle('RestartContainer', containerId, 'running', 'restart');

  pauseContainer = async (containerId: string) =>
    this.lifecycle('PauseContainer', containerId, 'paused', 'pause');

  unpauseContainer = async (containerId: string) =>
    this.lifecycle('UnpauseContainer', containerId, 'running', 'unpause');

  killContainer = async (containerId: string, _signal?: string) =>
    this.lifecycle('KillContainer', containerId, 'exited', 'kill');

  updateContainerLimits = async (request: ContainerLimitsRequest): Promise<ContainerDetails> => {
    this.assertOpen();
    this.assertRole('UpdateContainerLimits', OPERATORS);
    const container = this.container('UpdateContainerLimits', request.container);
    container.details.cpuLimit = request.cpus ?? this.docker.status.cpus ?? undefined;
    container.details.memoryLimitBytes =
      request.memoryMb === undefined || request.memoryMb === null
        ? (this.docker.status.memoryBytes ?? undefined)
        : request.memoryMb * 1024 * 1024;
    return this.docker.details(container);
  };

  removeContainer = async (request: ContainerRemoveRequest): Promise<void> => {
    this.assertOpen();
    this.assertRole('RemoveContainer', OPERATORS);
    if (request.removeVolumes && !this.core.roles.some((role) => ADMINS.has(role))) {
      throw invocationError(
        'RemoveContainer',
        'Removing a container with its volumes is for Admins.',
      );
    }
    this.container('RemoveContainer', request.containerId);
    try {
      this.docker.remove(request);
    } catch (error) {
      throw invocationError('RemoveContainer', (error as Error).message);
    }
  };

  listImages = async (): Promise<ImageInfo[]> =>
    this.answer(this.docker.images.map((image) => ({ ...image })));

  pullImage = async (request: ImagePullRequest): Promise<JobInfo> =>
    this.job('PullImage', 'imagePull', `Pull ${request.reference}`, {
      resource: request.reference,
    });

  removeImage = async (request: ImageRemoveRequest): Promise<void> => {
    this.assertOpen();
    this.assertRole('RemoveImage', OPERATORS);
    const image = this.docker.images.find(
      (one) => one.id === request.image || one.tags.includes(request.image),
    );
    if (!image) throw invocationError('RemoveImage', `No such image: ${request.image}`);
    if (image.containers > 0 && !request.force) {
      throw invocationError('RemoveImage', 'A container still uses this image.');
    }
    this.docker.images = this.docker.images.filter((one) => one !== image);
  };

  listVolumes = async (): Promise<VolumeInfo[]> =>
    this.answer(this.docker.volumes.map((volume) => ({ ...volume })));

  removeVolume = async (volume: string, _force: boolean): Promise<void> => {
    this.assertOpen();
    this.assertRole('RemoveVolume', ADMINS);
    if (!this.docker.volumes.some((one) => one.name === volume)) {
      throw invocationError('RemoveVolume', `No such volume: ${volume}`);
    }
    this.docker.volumes = this.docker.volumes.filter((one) => one.name !== volume);
  };

  listNetworks = async (): Promise<NetworkInfo[]> =>
    this.answer(this.docker.networks.map((network) => ({ ...network })));

  removeNetwork = async (network: string): Promise<void> => {
    this.assertOpen();
    this.assertRole('RemoveNetwork', OPERATORS);
    const found = this.docker.networks.find((one) => one.name === network || one.id === network);
    if (!found) throw invocationError('RemoveNetwork', `No such network: ${network}`);
    if (found.builtIn) throw invocationError('RemoveNetwork', `${found.name} is built in.`);
    this.docker.networks = this.docker.networks.filter((one) => one !== found);
  };

  connectContainerNetwork = async (request: ContainerNetworkRequest): Promise<void> =>
    this.networkChange('ConnectContainerNetwork', request, (network, id) =>
      this.docker.connect(network, id),
    );

  disconnectContainerNetwork = async (request: ContainerNetworkRequest): Promise<void> =>
    this.networkChange('DisconnectContainerNetwork', request, (network, id) =>
      this.docker.disconnect(network, id),
    );

  private networkChange(
    method: string,
    request: ContainerNetworkRequest,
    change: (network: string, containerId: string) => void,
  ): void {
    this.assertOpen();
    this.assertRole(method, OPERATORS);
    const id = this.container(method, request.containerId).summary.id;
    try {
      change(request.network, id);
    } catch (error) {
      throw invocationError(method, (error as Error).message);
    }
  }

  getDockerDiskUsage = async (): Promise<DockerDiskUsage> =>
    this.answer(structuredClone(this.docker.diskUsage));

  pruneDocker = async (request: DockerPruneRequest): Promise<DockerPruneResult> => {
    this.assertOpen();
    this.assertRole('PruneDocker', ADMINS);
    if (request.target === 'buildCache') {
      if (!this.docker.knowsBuildCache) throw bindingError('PruneDocker');
      const cache = this.docker.diskUsage.buildCache;
      this.docker.pruned.push({ ...request });
      this.docker.diskUsage.buildCache = { count: 0, active: 0, sizeBytes: 0, reclaimableBytes: 0 };
      return { removed: cache.count, reclaimedBytes: cache.sizeBytes };
    }
    this.docker.pruned.push({ ...request });
    return { removed: 2, reclaimedBytes: 124_000_000 };
  };

  installDocker = async (request: DockerInstallRequest): Promise<JobInfo> => {
    const job = this.job('InstallDocker', 'dockerInstall', 'Install Docker', {
      admin: true,
      resource: 'docker',
    });
    const conflicts = this.docker.status.conflictingPackages;
    if (conflicts.length > 0 && !request.removeConflictingPackages) {
      this.core.log(job.id, `Remove ${conflicts.join(', ')} first, or agree to it.`, 'err');
      return this.core.finishJob(job.id, 'failed', 1);
    }
    return job;
  };

  // Files (E27): Admins only, like the console, on the core's file trees (fakeFiles.ts).

  filesOpen = async (target: FileTarget): Promise<FileSessionInfo> =>
    this.files('FilesOpen', () => this.core.files.open(target));

  filesClose = async (sessionId: string): Promise<void> =>
    this.files('FilesClose', () => this.core.files.close(sessionId));

  filesList = async (request: FilePathRequest): Promise<FileListing> =>
    this.files('FilesList', () => this.core.files.list(request.sessionId, request.path));

  // The core answers null for nothing there; the generated type lost the `?`.
  filesStat = async (request: FilePathRequest): Promise<FileEntry> =>
    this.files(
      'FilesStat',
      () => this.core.files.stat(request.sessionId, request.path) as FileEntry,
    );

  filesRealpath = async (request: FilePathRequest): Promise<string> =>
    this.files('FilesRealpath', () => this.core.files.realpath(request.sessionId, request.path));

  filesMkdir = async (request: FilePathRequest): Promise<void> =>
    this.files('FilesMkdir', () => this.core.files.mkdir(request.sessionId, request.path));

  filesRename = async (request: FileRenameRequest): Promise<void> =>
    this.files('FilesRename', () =>
      this.core.files.rename(request.sessionId, request.from, request.to),
    );

  filesRemove = async (request: FileRemoveRequest): Promise<void> =>
    this.files('FilesRemove', () =>
      this.core.files.remove(request.sessionId, request.path, request.directory),
    );

  filesChmod = async (request: FileChmodRequest): Promise<void> =>
    this.files('FilesChmod', () =>
      this.core.files.chmod(request.sessionId, request.path, request.mode),
    );

  streamContainerStats = (request: ContainerStatsRequest): IStreamResult<ContainerStatsBatch> => {
    const ids = request.containerIds?.map((id) => this.docker.find(id)?.summary.id ?? id);
    return this.open<ContainerStatsBatch>(
      'container-stats',
      [request],
      (stream) => {
        if (!this.docker.status.running) {
          stream.fail(streamError('Docker is not running on this server.'));
        }
      },
      ids ? { containerIds: ids } : {},
    );
  };

  streamContainerLogs = (request: ContainerLogsRequest): IStreamResult<ContainerLogBatch> => {
    const container = this.docker.find(request.containerId);
    return this.open<ContainerLogBatch>(
      'container-logs',
      [request],
      (stream) => {
        if (!container) {
          stream.fail(streamError(`No such container: ${request.containerId}`));
          return;
        }
        const after = request.afterTimestamp;
        const since = request.sinceUnixMs;
        const lines = after
          ? container.logs.filter((line) => line.timestamp > after)
          : container.logs
              .filter((line) => since === undefined || line.atUnixMs >= since)
              .slice(-(request.tail ?? 200));
        if (lines.length > 0) stream.push({ lines });
        if (!request.follow || container.summary.state !== 'running') stream.complete();
      },
      { containerId: container?.summary.id ?? request.containerId, follow: request.follow },
    );
  };

  streamDockerEvents = (request: DockerEventsRequest): IStreamResult<DockerEvent> =>
    this.open<DockerEvent>('docker-events', [request], (stream) => {
      for (const event of this.docker.eventsAfter(request.afterCursor)) stream.push({ ...event });
    });

  /** A shell that echoes, answers each line with "ran <line>", and ends on "exit". */
  containerConsole = (
    request: ConsoleRequest,
    input: Subject<ConsoleInput>,
  ): IStreamResult<ConsoleOutput> => {
    const session: FakeConsoleSession = {
      containerId: request.containerId,
      typed: [],
      sizes: [{ columns: request.columns, rows: request.rows }],
      open: true,
    };
    let typing: { dispose(): void } | null = null;
    return this.open<ConsoleOutput>(
      'console',
      [request],
      (stream) => {
        if (!this.core.roles.some((role) => ADMINS.has(role))) {
          stream.fail(unauthorizedError('ContainerConsole'));
          return;
        }
        const container = this.docker.find(request.containerId);
        if (!container || container.summary.state !== 'running') {
          stream.fail(streamError(`Container ${request.containerId} is not running.`));
          return;
        }
        this.docker.consoles.push(session);
        const prompt = `root@${container.summary.name}:/# `;
        let line = '';
        stream.push({ data: prompt, ended: false });
        typing = input.subscribe({
          next: (item) => {
            if (item.columns && item.rows) {
              session.sizes.push({ columns: item.columns, rows: item.rows });
            }
            if (!item.data) return;
            session.typed.push(item.data);
            for (const character of item.data) {
              if (character !== '\r') {
                line += character;
                stream.push({ data: character, ended: false });
                continue;
              }
              const command = line.trim();
              line = '';
              if (command === 'exit') {
                stream.push({ data: '\r\nexit\r\n', ended: false });
                stream.push({ ended: true, exitCode: 0 });
                stream.complete();
                return;
              }
              const answer = command ? `ran ${command}\r\n` : '';
              stream.push({ data: `\r\n${answer}${prompt}`, ended: false });
            }
          },
          complete: () => undefined,
          error: () => undefined,
        });
      },
      {},
      () => {
        session.open = false;
        typing?.dispose();
      },
    );
  };

  private get docker() {
    return this.core.docker;
  }

  private container(method: string, idOrName: string) {
    this.assertOpen();
    const container = this.docker.find(idOrName);
    if (!container) throw invocationError(method, `No such container: ${idOrName}`);
    return container;
  }

  private lifecycle(
    method: string,
    containerId: string,
    state: ContainerSummary['state'],
    action: string,
  ): ContainerSummary {
    this.assertOpen();
    this.assertRole(method, OPERATORS);
    const id = this.container(method, containerId).summary.id;
    const summary = this.docker.setState(id, state, action);
    if (state !== 'running') {
      for (const connection of this.core.openConnections) connection.endContainerLogs(id);
    }
    return summary;
  }

  private job(
    method: string,
    kind: JobInfo['kind'],
    title: string,
    options: { stepUp?: boolean; admin?: boolean; cancellable?: boolean; resource?: string } = {},
  ): JobInfo {
    this.assertOpen();
    this.assertRole(method, options.admin ? ADMINS : OPERATORS);
    if (options.stepUp && this.core.stepUpUntil <= this.core.now()) {
      throw unauthorizedError(method);
    }
    try {
      return this.core.startJob(kind, title, options);
    } catch (error) {
      throw invocationError(method, (error as Error).message);
    }
  }

  private sshGuard<T>(
    method: string,
    allowed: ReadonlySet<string>,
    work: (guard: FakeCore['sshGuard']) => T,
    options: { stepUp?: boolean } = {},
  ): T {
    this.assertOpen();
    if (this.core.sshGuardMissing) {
      throw new Error(
        `Failed to invoke '${method}' due to an error on the server. HubException: Method does not exist.`,
      );
    }
    this.assertRole(method, allowed);
    if (options.stepUp && this.core.stepUpUntil <= this.core.now()) {
      throw unauthorizedError(method);
    }
    return structuredClone(work(this.core.sshGuard));
  }

  private malware<T>(
    method: string,
    allowed: ReadonlySet<string>,
    work: (malware: FakeCore['malware']) => T,
    options: { stepUp?: boolean } = {},
  ): T {
    this.assertOpen();
    if (this.core.malwareMissing) {
      throw new Error(
        `Failed to invoke '${method}' due to an error on the server. HubException: Method does not exist.`,
      );
    }
    this.assertRole(method, allowed);
    if (options.stepUp && this.core.stepUpUntil <= this.core.now()) {
      throw unauthorizedError(method);
    }
    try {
      return structuredClone(work(this.core.malware));
    } catch (error) {
      throw invocationError(method, (error as Error).message);
    }
  }

  private serverChangesCall<T>(
    method: string,
    work: (changes: FakeCore['serverChanges']) => T,
    options: { stepUp?: boolean } = {},
  ): T {
    this.assertOpen();
    if (this.core.serverChangesMissing) {
      throw new Error(
        `Failed to invoke '${method}' due to an error on the server. HubException: Method does not exist.`,
      );
    }
    this.assertRole(method, ADMINS);
    if (options.stepUp && this.core.stepUpUntil <= this.core.now()) {
      throw unauthorizedError(method);
    }
    try {
      return structuredClone(work(this.core.serverChanges));
    } catch (error) {
      throw invocationError(method, (error as Error).message);
    }
  }

  private blocklistCall<T>(
    method: string,
    allowed: ReadonlySet<string>,
    work: (lists: FakeCore['blocklists']) => T,
    stepUp = false,
  ): T {
    this.assertOpen();
    if (this.core.blocklistsMissing) {
      throw new Error(
        `Failed to invoke '${method}' due to an error on the server. HubException: Method does not exist.`,
      );
    }
    this.assertRole(method, allowed);
    if (stepUp && this.core.stepUpUntil <= this.core.now()) throw unauthorizedError(method);
    try {
      return structuredClone(work(this.core.blocklists));
    } catch (error) {
      throw invocationError(method, (error as Error).message);
    }
  }

  private processWatchCall<T>(method: string, work: (watch: FakeCore['processWatch']) => T): T {
    this.assertOpen();
    if (this.core.processWatchMissing) {
      throw new Error(
        `Failed to invoke '${method}' due to an error on the server. HubException: Method does not exist.`,
      );
    }
    this.assertRole(method, ADMINS);
    try {
      return structuredClone(work(this.core.processWatch));
    } catch (error) {
      throw invocationError(method, (error as Error).message);
    }
  }

  private siteFiles<T>(
    method: string,
    allowed: ReadonlySet<string>,
    work: (files: FakeCore['siteFiles']) => T,
  ): T {
    this.assertOpen();
    if (this.core.siteFilesMissing) {
      throw new Error(
        `Failed to invoke '${method}' due to an error on the server. HubException: Method does not exist.`,
      );
    }
    this.assertRole(method, allowed);
    try {
      return structuredClone(work(this.core.siteFiles));
    } catch (error) {
      throw invocationError(method, (error as Error).message);
    }
  }

  /** A core from before the ladder (T034) has no forgive. */
  /** A trap call as the core answers it: unknown before T035, and a refusal as a HubException. */
  private trapWork<T>(method: string, work: () => T): T {
    if (this.core.trapsMissing) {
      throw new Error(
        `Failed to invoke '${method}' due to an error on the server. HubException: Method does not exist.`,
      );
    }
    try {
      return work();
    } catch (error) {
      throw new Error(
        `Failed to invoke '${method}' due to an error on the server. HubException: ${(error as Error).message}`,
      );
    }
  }

  private assertForgive(method: string): void {
    if (this.core.forgiveMissing) {
      throw new Error(
        `Failed to invoke '${method}' due to an error on the server. HubException: Method does not exist.`,
      );
    }
  }

  private traffic<T>(
    method: string,
    allowed: ReadonlySet<string>,
    work: (traffic: FakeCore['traffic']) => T,
    options: { stepUp?: boolean } = {},
  ): T {
    this.assertOpen();
    if (this.core.trafficMissing) {
      throw new Error(
        `Failed to invoke '${method}' due to an error on the server. HubException: Method does not exist.`,
      );
    }
    this.assertRole(method, allowed);
    if (options.stepUp && this.core.stepUpUntil <= this.core.now()) {
      throw unauthorizedError(method);
    }
    try {
      return structuredClone(work(this.core.traffic));
    } catch (error) {
      throw invocationError(method, (error as Error).message);
    }
  }

  private firewall<T>(
    method: string,
    admin: boolean,
    work: (firewall: FakeFirewall, caller: FakeFirewallCaller) => T,
  ): T {
    this.assertOpen();
    this.assertRole(method, admin ? ADMINS : VIEWERS);
    try {
      return work(this.core.firewall, {
        connection: this,
        steppedUp: this.core.stepUpUntil > this.core.now(),
      });
    } catch (error) {
      throw invocationError(method, (error as Error).message);
    }
  }

  private web<T>(
    method: string,
    allowed: ReadonlySet<string>,
    work: (nginx: FakeCore['nginx']) => T,
    options: { stepUp?: boolean } = {},
  ): T {
    this.assertOpen();
    this.assertRole(method, allowed);
    if (options.stepUp && this.core.stepUpUntil <= this.core.now()) {
      throw unauthorizedError(method);
    }
    try {
      return work(this.core.nginx);
    } catch (error) {
      throw invocationError(method, (error as Error).message);
    }
  }

  private open<T>(
    kind: Kind,
    args: unknown[],
    replay: (stream: FakeStream<T>) => void,
    target?: string | Pick<OpenStream, 'containerId' | 'follow' | 'containerIds'>,
    stopped?: () => void,
  ): IStreamResult<T> {
    this.requested.push({ kind, args });
    const entry: OpenStream = {
      kind,
      stream: null as unknown as FakeStream<unknown>,
      ...(typeof target === 'string' ? { jobId: target } : target),
    };
    const stream = new FakeStream<T>(
      (started) => {
        if (this.closed) {
          started.fail(connectionClosedError());
          return;
        }
        if (this.openStreams(kind) >= LIMITS[kind]) {
          started.fail(
            streamError(
              `This connection already has ${LIMITS[kind]} ${kind} streams open. Close one before opening another.`,
            ),
          );
          return;
        }
        if (this.openStreams() >= PER_CONNECTION) {
          started.fail(streamError(`This connection already has ${PER_CONNECTION} streams open.`));
          return;
        }
        this.streams.add(entry);
        replay(started);
      },
      () => {
        this.streams.delete(entry);
        stopped?.();
      },
    );
    entry.stream = stream as FakeStream<unknown>;
    return stream;
  }

  private of(kind: Kind): OpenStream[] {
    return [...this.streams].filter((open) => open.kind === kind);
  }

  private answer<T>(value: T): T {
    this.assertOpen();
    return value;
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error("Cannot send data if the connection is not in the 'Connected' State.");
    }
  }

  private assertRole(method: string, allowed: ReadonlySet<string>): void {
    if (!this.core.roles.some((role) => allowed.has(role))) throw unauthorizedError(method);
  }

  /** A file call: refused for anyone but an Admin, the core's coded refusals as HubExceptions. */
  private files<T>(method: string, work: () => T): T {
    this.assertOpen();
    this.assertRole(method, ADMINS);
    try {
      return structuredClone(work());
    } catch (error) {
      if (error instanceof FakeFilesError) throw invocationError(method, error.message);
      throw error;
    }
  }

  private async unused(method: string): Promise<never> {
    throw invocationError(method, 'The fake core does not answer this call.');
  }
}

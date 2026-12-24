/**
 * Managing a computer from a phone (E71): calls and subscriptions over a secure link. Every method
 * a phone can reach is named in {@link MANAGE_METHODS} with its scope and risk, so nothing outside
 * this table is reachable, whatever a phone sends. `test-vectors/manage-v1.json` pins the wire
 * format for the Rust core.
 */

export const MANAGE_VERSION = 1;
export const MANAGE_CAPABILITY = 'manage/1';

export type ManageScope =
  | 'core'
  | 'terminal'
  | 'git'
  | 'vault'
  | 'deploy'
  | 'cloudflare'
  | 'ops'
  | 'studio'
  | 'control'
  | 'files'
  | 'tasks';

/** `read` changes nothing, `write` changes something, `danger` is hard to undo. */
export type ManageRisk = 'read' | 'write' | 'danger';

export interface ManageMethod {
  scope: ManageScope;
  risk: ManageRisk;
  /**
   * A read worth a line in the audit log anyway, because of what it shows, or with `false` a write
   * that is one part of something already in it.
   */
  audited?: boolean;
}

/** Scopes a person can switch per phone. `core` comes with being trusted. */
export const MANAGE_GRANTABLE_SCOPES: readonly ManageScope[] = [
  'terminal',
  'git',
  'vault',
  'deploy',
  'cloudflare',
  'ops',
  'studio',
  'control',
  'files',
  'tasks',
];

export const MANAGE_METHODS: Record<string, ManageMethod> = {
  // The plan and its tasks (E124): read and edit the plan pack, split work, redo and run it.
  'tasks.overview': { scope: 'tasks', risk: 'read' },
  'tasks.board': { scope: 'tasks', risk: 'read' },
  'tasks.detail': { scope: 'tasks', risk: 'read' },
  'tasks.items': { scope: 'tasks', risk: 'read' },
  'tasks.create': { scope: 'tasks', risk: 'write' },
  'tasks.update': { scope: 'tasks', risk: 'write' },
  'tasks.setStatus': { scope: 'tasks', risk: 'write' },
  'tasks.toggleAcceptance': { scope: 'tasks', risk: 'write' },
  'tasks.saveBody': { scope: 'tasks', risk: 'write' },
  'tasks.saveItem': { scope: 'tasks', risk: 'write' },
  'tasks.split': { scope: 'tasks', risk: 'write' },
  'tasks.cancelSplit': { scope: 'tasks', risk: 'write' },
  'tasks.applyProposal': { scope: 'tasks', risk: 'write' },
  'tasks.redo': { scope: 'tasks', risk: 'danger' },
  'tasks.start': { scope: 'tasks', risk: 'danger' },
  'tasks.pause': { scope: 'tasks', risk: 'write' },
  'tasks.resume': { scope: 'tasks', risk: 'danger' },
  // Teams of agents (E169): follow a run, act on it, look things up and start one.
  'teams.runs': { scope: 'tasks', risk: 'read' },
  'teams.run': { scope: 'tasks', risk: 'read' },
  'teams.task': { scope: 'tasks', risk: 'read' },
  'teams.log': { scope: 'tasks', risk: 'read' },
  'teams.people': { scope: 'tasks', risk: 'read' },
  'teams.setup': { scope: 'tasks', risk: 'read' },
  'teams.answer': { scope: 'tasks', risk: 'write' },
  'teams.message': { scope: 'tasks', risk: 'write' },
  'teams.rejectPlan': { scope: 'tasks', risk: 'write' },
  'teams.pause': { scope: 'tasks', risk: 'write' },
  'teams.skip': { scope: 'tasks', risk: 'write' },
  'teams.start': { scope: 'tasks', risk: 'danger' },
  'teams.approve': { scope: 'tasks', risk: 'danger' },
  'teams.resume': { scope: 'tasks', risk: 'danger' },
  'teams.retry': { scope: 'tasks', risk: 'danger' },
  'teams.stop': { scope: 'tasks', risk: 'danger' },
  'teams.land': { scope: 'tasks', risk: 'danger' },
  'projects.list': { scope: 'core', risk: 'read' },
  // Moving a project in or out of the archive, as the desktop's Projects page does.
  'projects.setArchived': { scope: 'core', risk: 'write' },
  'phone.forget': { scope: 'core', risk: 'write' },
  // A phone describing itself on every connection, so it isn't an action worth an audit row.
  'phone.setSealKey': { scope: 'core', risk: 'read' },
  'terminals.list': { scope: 'terminal', risk: 'read' },
  'terminals.follow': { scope: 'terminal', risk: 'read', audited: true },
  // The same conversation as a chat, read from the transcript the CLI writes.
  'terminals.chat': { scope: 'terminal', risk: 'read', audited: true },
  'terminals.write': { scope: 'terminal', risk: 'write' },
  // A file or picture next to what is typed: kept on the computer, and typed as its path.
  'terminals.attachOpen': { scope: 'terminal', risk: 'write' },
  'terminals.attachWrite': { scope: 'terminal', risk: 'write', audited: false },
  'terminals.processes': { scope: 'terminal', risk: 'read' },
  // Opening a new CLI in a project: what is installed, then the one picked.
  'clis.choices': { scope: 'terminal', risk: 'read' },
  'clis.start': { scope: 'terminal', risk: 'danger' },
  'git.state': { scope: 'git', risk: 'read' },
  'git.diff': { scope: 'git', risk: 'read' },
  'git.branches': { scope: 'git', risk: 'read' },
  'git.stashes': { scope: 'git', risk: 'read' },
  'git.stage': { scope: 'git', risk: 'write' },
  'git.unstage': { scope: 'git', risk: 'write' },
  'git.commit': { scope: 'git', risk: 'write' },
  'git.fetch': { scope: 'git', risk: 'write' },
  'git.pull': { scope: 'git', risk: 'write' },
  'git.push': { scope: 'git', risk: 'write' },
  'git.checkout': { scope: 'git', risk: 'write' },
  'git.createBranch': { scope: 'git', risk: 'write' },
  'git.tags': { scope: 'git', risk: 'read' },
  'git.suggestTag': { scope: 'git', risk: 'write' },
  'git.createTag': { scope: 'git', risk: 'danger' },
  'git.deleteTag': { scope: 'git', risk: 'danger' },
  'git.pr': { scope: 'git', risk: 'read' },
  'git.suggestPrText': { scope: 'git', risk: 'write' },
  'git.createPr': { scope: 'git', risk: 'danger' },
  'git.reviewPr': { scope: 'git', risk: 'write' },
  'git.prComment': { scope: 'git', risk: 'write' },
  'git.applyVersion': { scope: 'git', risk: 'danger' },
  'git.versionRun': { scope: 'git', risk: 'read' },
  'git.cancelVersion': { scope: 'git', risk: 'write' },
  'git.versionToggle': { scope: 'git', risk: 'danger' },
  'git.suggestCommitMessage': { scope: 'git', risk: 'write' },
  'git.suggestBranchName': { scope: 'git', risk: 'write' },
  'git.resolveWithAi': { scope: 'git', risk: 'danger' },
  'git.cancelAi': { scope: 'git', risk: 'write' },
  'git.stashPush': { scope: 'git', risk: 'write' },
  'git.stashPop': { scope: 'git', risk: 'write' },
  'git.resolve': { scope: 'git', risk: 'write' },
  'git.discard': { scope: 'git', risk: 'danger' },
  'git.deleteBranch': { scope: 'git', risk: 'danger' },
  'git.stashDrop': { scope: 'git', risk: 'danger' },
  'git.abort': { scope: 'git', risk: 'danger' },
  // E173: the Git tab's header and changes, as the desktop's panel has them.
  'git.sync': { scope: 'git', risk: 'write' },
  'git.undoDiscard': { scope: 'git', risk: 'write' },
  'git.stashApply': { scope: 'git', risk: 'write' },
  // E174: reviewing a diff line by line, and pictures.
  'git.imageDiff': { scope: 'git', risk: 'read' },
  'git.applyLines': { scope: 'git', risk: 'write' },
  'git.discardLines': { scope: 'git', risk: 'danger' },
  'git.history': { scope: 'git', risk: 'read' },
  'git.commitDetail': { scope: 'git', risk: 'read' },
  'git.commitDiff': { scope: 'git', risk: 'read' },
  'git.commitImageDiff': { scope: 'git', risk: 'read' },
  // E176: branches and worktrees, managed as fully as on the desktop.
  'git.renameBranch': { scope: 'git', risk: 'danger' },
  'git.setDefaultBranch': { scope: 'git', risk: 'danger' },
  'git.worktrees': { scope: 'git', risk: 'read' },
  'git.worktreeCreate': { scope: 'git', risk: 'write' },
  'git.worktreeRemovePreflight': { scope: 'git', risk: 'read' },
  'git.worktreeRemove': { scope: 'git', risk: 'danger' },
  'git.worktreeMergePreflight': { scope: 'git', risk: 'read' },
  'git.worktreeMerge': { scope: 'git', risk: 'danger' },
  'git.worktreeMergeBaseIn': { scope: 'git', risk: 'write' },
  'git.worktreePrune': { scope: 'git', risk: 'write' },
  // E177: a pull request's threads answered, and the request readied and merged.
  'git.prReply': { scope: 'git', risk: 'write' },
  'git.prResolveThread': { scope: 'git', risk: 'write' },
  'git.prMarkReady': { scope: 'git', risk: 'danger' },
  'git.prMerge': { scope: 'git', risk: 'danger' },
  'git.prCleanup': { scope: 'git', risk: 'write' },
  'status.system': { scope: 'core', risk: 'read' },
  'status.usage': { scope: 'core', risk: 'read' },
  'status.bar': { scope: 'core', risk: 'read' },
  // E179: the dashboard the phone opens on, live numbers and the slower facts apart.
  'dashboard.live': { scope: 'core', risk: 'read' },
  'dashboard.info': { scope: 'core', risk: 'read' },
  'vault.status': { scope: 'vault', risk: 'read' },
  'vault.unlock': { scope: 'vault', risk: 'write' },
  'vault.lock': { scope: 'vault', risk: 'write' },
  'vault.list': { scope: 'vault', risk: 'read', audited: true },
  'vault.reveal': { scope: 'vault', risk: 'danger' },
  'vault.save': { scope: 'vault', risk: 'write' },
  'vault.remove': { scope: 'vault', risk: 'danger' },
  'deploy.servers': { scope: 'deploy', risk: 'read' },
  'deploy.overview': { scope: 'deploy', risk: 'read' },
  'deploy.containerLogs': { scope: 'deploy', risk: 'read' },
  'deploy.containerAction': { scope: 'deploy', risk: 'danger' },
  'deploy.stackAction': { scope: 'deploy', risk: 'danger' },
  'deploy.stackRedeploy': { scope: 'deploy', risk: 'danger' },
  // Website traffic and attacks (E111). Blocking makes nginx refuse an address on every site.
  // Auto-block and deleting statistics take a step-up, so they stay on the computer.
  'deploy.traffic': { scope: 'deploy', risk: 'read' },
  'deploy.trafficDimension': { scope: 'deploy', risk: 'read' },
  'deploy.trafficStatus': { scope: 'deploy', risk: 'read' },
  'deploy.trafficSaveSettings': { scope: 'deploy', risk: 'write' },
  'deploy.trafficAttacks': { scope: 'deploy', risk: 'read' },
  'deploy.trafficAttack': { scope: 'deploy', risk: 'read' },
  'deploy.trafficBlocked': { scope: 'deploy', risk: 'read' },
  'deploy.trafficBlock': { scope: 'deploy', risk: 'danger' },
  'deploy.trafficUnblock': { scope: 'deploy', risk: 'danger' },
  // Wrong SSH passwords and blocks at the firewall (T031). Its settings and auto-block (an Owner's,
  // with a step-up) stay on the computer.
  'deploy.sshAttempts': { scope: 'deploy', risk: 'read' },
  'deploy.sshBlock': { scope: 'deploy', risk: 'danger' },
  'deploy.sshUnblock': { scope: 'deploy', risk: 'danger' },
  // Suspicious processes in containers (T038), read only. An Admin's, since command lines can hold
  // secrets. Kill, Stop and Mark reviewed stay on the computer.
  'deploy.processEvidence': { scope: 'deploy', risk: 'read' },
  // Cloudflare (E98 to E101): the desktop's own Cloudflare service and saved tokens.
  'cloudflare.status': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.checkToken': { scope: 'cloudflare', risk: 'read' },
  // A token is full control of a Cloudflare account, so saving one is worth its own audit row.
  'cloudflare.saveToken': { scope: 'cloudflare', risk: 'danger', audited: true },
  'cloudflare.removeToken': { scope: 'cloudflare', risk: 'danger' },
  'cloudflare.zones': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.accounts': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.createZone': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.checkActivation': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.records': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.createRecord': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.updateRecord': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.deleteRecord': { scope: 'cloudflare', risk: 'danger' },
  'cloudflare.zoneSettings': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.changeSetting': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.botSettings': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.changeBotSetting': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.servers': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.planPointDomain': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.pointDomain': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.purgeCache': { scope: 'cloudflare', risk: 'danger' },
  'cloudflare.customRules': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.createCustomRule': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.setCustomRuleEnabled': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.deleteCustomRule': { scope: 'cloudflare', risk: 'danger' },
  'cloudflare.accessRules': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.createAccessRule': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.deleteAccessRule': { scope: 'cloudflare', risk: 'danger' },
  'cloudflare.emailGatePlan': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.emailGatePrepare': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.emailGateSave': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.emailGateRemove': { scope: 'cloudflare', risk: 'danger' },
  'cloudflare.emailGateLetThrough': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.emailGateProxy': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.ipLimits': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.saveIpLimit': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.publicAddress': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.turnstileWidgets': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.createTurnstileWidget': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.updateTurnstileWidget': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.deleteTurnstileWidget': { scope: 'cloudflare', risk: 'danger' },
  // A widget's secret only goes to a phone when it asks after its own biometric check.
  'cloudflare.turnstileSecret': { scope: 'cloudflare', risk: 'danger', audited: true },
  'cloudflare.rotateTurnstileSecret': { scope: 'cloudflare', risk: 'danger' },
  'cloudflare.dnsTokens': { scope: 'cloudflare', risk: 'read' },
  // A pasted DNS token passes through the phone, so it is worth its own audit row.
  'cloudflare.provisionDnsToken': { scope: 'cloudflare', risk: 'write', audited: true },
  'cloudflare.removeDnsToken': { scope: 'cloudflare', risk: 'danger' },
  // A server's Cloudflare-only origin (E102). Changing the firewall is hard to undo from afar.
  'cloudflare.origin': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.originLockPreview': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.originLockApply': { scope: 'cloudflare', risk: 'danger' },
  'cloudflare.tunnelPlan': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.tunnelSetUp': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.tunnelRoute': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.tunnelClosePorts': { scope: 'cloudflare', risk: 'danger' },
  'cloudflare.tunnelPreviewSsh': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.tunnelProbeSsh': { scope: 'cloudflare', risk: 'read' },
  // Closing SSH takes the account's password on the core, so it is audited.
  'cloudflare.tunnelApplySsh': { scope: 'cloudflare', risk: 'danger', audited: true },
  'cloudflare.tunnelPreviewOff': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.tunnelTurnOff': { scope: 'cloudflare', risk: 'danger' },
  'cloudflare.tunnelCleanUp': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.tunnelJoinMesh': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.tunnelBreakGlass': { scope: 'cloudflare', risk: 'danger' },
  // Secure access (E187): the computer's own run, started and followed from a phone.
  'cloudflare.secureAccess': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.secureAccessName': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.secureAccessCheck': { scope: 'cloudflare', risk: 'read' },
  'cloudflare.secureAccessStart': { scope: 'cloudflare', risk: 'danger' },
  'cloudflare.secureAccessRetry': { scope: 'cloudflare', risk: 'danger' },
  'cloudflare.secureAccessOff': { scope: 'cloudflare', risk: 'danger' },
  'cloudflare.firewallKeep': { scope: 'cloudflare', risk: 'write' },
  'cloudflare.firewallRevert': { scope: 'cloudflare', risk: 'danger' },
  'monitoring.list': { scope: 'ops', risk: 'read' },
  'monitoring.detail': { scope: 'ops', risk: 'read' },
  'monitoring.check': { scope: 'ops', risk: 'write' },
  'monitoring.pause': { scope: 'ops', risk: 'write' },
  'pipelines.status': { scope: 'ops', risk: 'read' },
  'pipelines.overview': { scope: 'ops', risk: 'read' },
  'pipelines.run': { scope: 'ops', risk: 'read' },
  'pipelines.jobLog': { scope: 'ops', risk: 'read' },
  'pipelines.dispatch': { scope: 'ops', risk: 'danger' },
  'pipelines.cancel': { scope: 'ops', risk: 'danger' },
  'errors.list': { scope: 'ops', risk: 'read' },
  'errors.show': { scope: 'ops', risk: 'read' },
  'errors.setStatus': { scope: 'ops', risk: 'write' },
  'autofix.list': { scope: 'ops', risk: 'read' },
  'autofix.start': { scope: 'ops', risk: 'danger' },
  'autofix.stop': { scope: 'ops', risk: 'write' },
  'autofix.retry': { scope: 'ops', risk: 'danger' },
  'autofix.commitNow': { scope: 'ops', risk: 'danger' },
  'autofix.dismiss': { scope: 'ops', risk: 'write' },
  'agents.fixRun': { scope: 'terminal', risk: 'danger' },
  'prompts.options': { scope: 'terminal', risk: 'read' },
  'prompts.generate': { scope: 'terminal', risk: 'write' },
  'prompts.cancel': { scope: 'terminal', risk: 'write' },
  'prompts.templates': { scope: 'terminal', risk: 'read' },
  'prompts.saveTemplate': { scope: 'terminal', risk: 'write' },
  'prompts.deleteTemplate': { scope: 'terminal', risk: 'write' },
  'prompts.history': { scope: 'terminal', risk: 'read' },
  'prompts.scheduled': { scope: 'terminal', risk: 'read' },
  'prompts.schedule': { scope: 'terminal', risk: 'danger' },
  'prompts.cancelScheduled': { scope: 'terminal', risk: 'write' },
  'agents.runPrompt': { scope: 'terminal', risk: 'danger' },
  'studio.options': { scope: 'studio', risk: 'read' },
  'studio.voiceEngines': { scope: 'studio', risk: 'read' },
  'studio.voices': { scope: 'studio', risk: 'read' },
  'studio.voiceEstimate': { scope: 'studio', risk: 'read' },
  'studio.speak': { scope: 'studio', risk: 'danger' },
  'studio.cancelSpeak': { scope: 'studio', risk: 'write' },
  'studio.captionScene': { scope: 'studio', risk: 'write' },
  'studio.timeline': { scope: 'studio', risk: 'read' },
  'studio.media': { scope: 'studio', risk: 'read' },
  'studio.clipEdit': { scope: 'studio', risk: 'write' },
  'studio.addMusic': { scope: 'studio', risk: 'write' },
  'studio.trackSet': { scope: 'studio', risk: 'write' },
  'studio.downloadOpen': { scope: 'studio', risk: 'read', audited: true },
  'studio.downloadRead': { scope: 'studio', risk: 'read' },
  'studio.downloadClose': { scope: 'studio', risk: 'read' },
  'studio.list': { scope: 'studio', risk: 'read' },
  'studio.video': { scope: 'studio', risk: 'read' },
  'studio.leave': { scope: 'studio', risk: 'read' },
  'studio.thumbnail': { scope: 'studio', risk: 'read' },
  'studio.renderEstimate': { scope: 'studio', risk: 'read' },
  'studio.create': { scope: 'studio', risk: 'write' },
  'studio.ask': { scope: 'studio', risk: 'write' },
  'studio.applyProposal': { scope: 'studio', risk: 'write' },
  'studio.discardProposal': { scope: 'studio', risk: 'write' },
  'studio.undo': { scope: 'studio', risk: 'write' },
  'studio.updateScene': { scope: 'studio', risk: 'write' },
  'studio.animate': { scope: 'studio', risk: 'write' },
  'studio.animateAll': { scope: 'studio', risk: 'write' },
  'studio.cancelRun': { scope: 'studio', risk: 'write' },
  'studio.render': { scope: 'studio', risk: 'write' },
  'studio.cancelRender': { scope: 'studio', risk: 'write' },
};

/** The choices a new video offers. */
export interface ManageStudioOptions {
  languages: { code: string; name: string; native: string }[];
  styles: { id: string; name: string; summary: string; colors: string[] }[];
}

export interface ManageStudioRender {
  id: string;
  fileName: string;
  status: string;
  phase: 'capture' | 'encode' | null;
  done: number;
  total: number;
  durationSeconds: number;
  /** The file is there, on the computer. A phone never learns where. */
  finished: boolean;
  error: string | null;
}

export interface ManageStudioVideo {
  id: string;
  title: string;
  pinned: boolean;
  missing: boolean;
  openedAgoMs: number;
  render: ManageStudioRender | null;
}

export interface ManageStudioScene {
  id: string;
  title: string;
  narration: string;
  /** Flicks, as the video stores it. */
  flicks: number;
  /** The key of its picture, or null until the scene is animated. */
  thumbnail: string | null;
  voiced: boolean;
}

export interface ManageStudioRun {
  id: string;
  stage: string;
  status: string;
  cliName: string | null;
  instruction: string;
  elapsedMs: number;
  repairs: number;
  lines: string[];
  error: string | null;
}

export interface ManageStudioChange {
  title: string;
  fields: { label: string; before: string; after: string }[];
}

export interface ManageStudioVideoDetail {
  id: string;
  title: string;
  aspect: string;
  quality: string;
  resolution: string;
  fps: number;
  canUndo: boolean;
  undoLabel: string | null;
  scenes: ManageStudioScene[];
  run: ManageStudioRun | null;
  failedRun: ManageStudioRun | null;
  proposal: { generationId: string; summary: string; changes: ManageStudioChange[] } | null;
  renders: ManageStudioRender[];
  language: string;
  narration: {
    id: string;
    status: string;
    done: number;
    total: number;
    error: string | null;
  } | null;
  animatingAll: boolean;
  stopped: string | null;
}

/** A project as a phone shows it: no paths, prompts or environment. */
export interface ManageProject {
  id: string;
  name: string;
  /** Empty when the project has none. */
  description: string;
  tags: string[];
  /** The project's agent, as `claude-code` or `generic`, and its name to show. */
  agentType: string;
  agentLabel: string;
  pinned: boolean;
  archived: boolean;
  /** The project's own icon shrunk to a small PNG data URL, or null to draw the folder glyph. */
  icon: string | null;
  iconBgColor: string | null;
  iconColor: string | null;
  hasRepository: boolean;
}

/** A running terminal or CLI. */
export interface ManageTerminal {
  sessionId: string;
  title: string;
  projectId: string | null;
  cliId: string | null;
  /** What its agent is doing, when an agent runs in it. */
  status: ManageAgentStatus | null;
  createdAt: number;
  /** Its conversation can be shown as a chat (`terminals.chat`). */
  chat: boolean;
}

export type ManageAgentStatus = 'idle' | 'working' | 'needs-input' | 'done' | 'exited';

/** One part of a conversation with a CLI. `key` stays the same when a later event changes it. */
export interface ManageChatItem {
  key: string;
  kind: 'user' | 'assistant' | 'thinking' | 'tool' | 'notice';
  /** Markdown for a reply. Empty for a tool. */
  text: string;
  /** Pictures sent with a message. */
  images?: number;
  /** For a notice. */
  tone?: 'info' | 'warning' | 'error';
  tool?: {
    kind: 'shell' | 'read' | 'edit' | 'search' | 'web' | 'task' | 'plan' | 'other';
    title: string;
    detail: string | null;
    status: 'running' | 'ok' | 'error';
    output: string | null;
    edit: { before: string; after: string } | null;
  };
}

/**
 * What `terminals.chat` sends: the conversation first, then what is new or has changed. A slow link
 * keeps only the latest event of a stream, so `seq` counts up by one and a phone that misses one
 * follows again.
 */
export interface ManageChatEvent {
  seq: number;
  /** Forget what came before and start from these items. */
  reset: boolean;
  /** The CLI has not written anything down yet. */
  waiting: boolean;
  status: ManageAgentStatus | null;
  /** The conversation is longer than what was sent. */
  earlier: boolean;
  items: ManageChatItem[];
}

export interface ManageAttachOpened {
  attachId: string;
}

export interface ManageAttachWritten {
  /** Bytes that have arrived so far. */
  received: number;
  /** What to type for the file, its path quoted for the terminal's shell, once all of it is here. */
  text: string | null;
}

export interface ManageTerminalProcess {
  name: string;
  cpuPercent: number;
  memBytes: number;
}

export interface ManageGitDiffLine {
  /** `marker` is a conflict marker line, only in the conflict side's view of a file. */
  kind: 'hunk' | 'ctx' | 'add' | 'del' | 'marker';
  text: string;
  /** The line's number in the old version, for a line that is in it. */
  oldLine?: number;
  /** The line's number in the new version, for a line that is in it. */
  newLine?: number;
}

/** Worked out on the computer, so a phone never has to hold two versions of a file. */
export interface ManageGitDiff {
  path: string;
  binary: boolean;
  tooLarge: boolean;
  lines: ManageGitDiffLine[];
  /**
   * The blob ids of both versions. git.applyLines and git.discardLines take them back, so a line
   * action never lands on a file that changed since the diff was read. Left out when whitespace
   * is hidden, since the lines on show then are not all the lines that changed.
   */
  originalId?: string;
  modifiedId?: string;
}

/** One side of a changed picture, as a data URL. */
export interface ManageGitImageSide {
  dataUrl: string;
  bytes: number;
}

export interface ManageGitImageDiff {
  path: string;
  original: ManageGitImageSide | null;
  modified: ManageGitImageSide | null;
  /** A side is past what a phone is sent; neither side comes along. */
  tooLarge: boolean;
}

export interface ManageGitCommit {
  hash: string;
  shortHash: string;
  author: string;
  /** ISO-8601. */
  date: string;
  subject: string;
  parents: string[];
  tags: string[];
}

export interface ManageGitDayCount {
  /** Local calendar day, YYYY-MM-DD. */
  date: string;
  count: number;
}

/** One page of a branch's history, newest first. */
export interface ManageGitHistory {
  branch: string;
  commits: ManageGitCommit[];
  /** More commits follow this page. */
  more: boolean;
  /** Commits a day over the last 12 weeks. Only on the first page. */
  activity: ManageGitDayCount[];
}

export interface ManageGitCommitFile {
  path: string;
  origPath?: string;
  /** M, A, D, R, C or T, as git gives it. */
  status: string;
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface ManageGitCommitDetail extends ManageGitCommit {
  email: string;
  /** The message after its first line. */
  body: string;
  files: ManageGitCommitFile[];
  /** The commit touched more files than a phone is sent. */
  truncated: boolean;
}

export interface ManageGitBranch {
  name: string;
  current: boolean;
  local: boolean;
  /** The fields below are missing from desktops older than E176. On the primary remote too. */
  remote?: boolean;
  /** The branch the project counts as its main one. */
  default?: boolean;
  /** What it tracks, as `origin/main`. Missing when it tracks nothing. */
  upstream?: string;
  /** Commits it has that its upstream does not, and the other way round. */
  ahead?: number;
  behind?: number;
  /** Its upstream was deleted on the remote. */
  gone?: boolean;
  /** The folder name of another worktree that has it checked out, never the whole path. */
  worktree?: string;
}

/** A linked worktree of the project. Only the name of its folder crosses, never where it is. */
export interface ManageGitWorktree {
  id: string;
  folder: string;
  /** Null while detached. */
  branch: string | null;
  /** What it was branched from, and where Merge sends it back to. */
  base: string | null;
  /** The folder is gone, so git will forget it on the next prune. */
  missing: boolean;
  locked: boolean;
  /** Missing when the folder could not be read. */
  changes?: number;
  ahead?: number;
  behind?: number;
  merged?: boolean;
  /** Commits on no remote yet. Null when the branch has no upstream. */
  unpushed?: number | null;
}

/** What removing a worktree would throw away. */
export interface ManageGitWorktreeRemoval {
  branch: string | null;
  base: string | null;
  missing: boolean;
  changes: number;
  ahead: number;
  unpushed: number | null;
  merged: boolean;
}

/** Why a worktree cannot be merged into its base yet, or nothing when it can. */
export type ManageGitMergeCheck =
  | { ok: true }
  | {
      ok: false;
      blocker: 'worktree-dirty' | 'main-dirty' | 'main-not-on-base' | 'nothing-to-merge';
      /** Changed files in the way, for the two dirty blockers. */
      changes?: number;
      /** The branch the main checkout is on, for main-not-on-base. */
      current?: string | null;
    };

/** One check run on a pull request, sorted into how it went. */
export interface ManageGitPrCheck {
  name: string;
  state: 'passed' | 'failed' | 'running' | 'other';
  url: string | null;
}

export interface ManageGitPrComment {
  author: string;
  body: string;
  /** ISO time it was written. */
  at: string;
}

/** A review thread on a line of a file, or on the file as a whole. */
export interface ManageGitPrThread {
  id: string;
  path: string;
  line: number | null;
  resolved: boolean;
  outdated: boolean;
  comments: ManageGitPrComment[];
}

/** What came of each step of a merge: the merge itself, then the cleanup after it. */
export interface ManageGitPrMergeResult {
  ok: boolean;
  merged: boolean;
  message: string;
  steps: { step: 'merge' | 'checkout' | 'pull' | 'delete'; ok: boolean; message: string }[];
}

/** A merge either went through or was backed out because these files clashed. */
export interface ManageGitMergeResult {
  ok: boolean;
  message: string;
  conflicts: string[];
}

export interface ManageGitStash {
  ref: string;
  message: string;
  /** The stash's own commit, whose files are the tracked changes. Missing from older desktops. */
  hash?: string;
  /** The commit holding the stash's untracked files, when it has any. */
  untrackedHash?: string;
}

export interface ManageSystemStats {
  cpuModel: string;
  cpuCoreCount: number;
  cpuPercent: number;
  memPercent: number;
  memUsedBytes: number;
  memTotalBytes: number;
  netRxBytesPerSec: number;
  netTxBytesPerSec: number;
}

/** What the dashboard redraws every few seconds: the shared sample the desktop's dashboard draws. */
export interface ManageDashboardLive {
  cpuPercent: number;
  cpuCorePercents: number[];
  cpuTempC: number | null;
  memPercent: number;
  memUsedBytes: number;
  memTotalBytes: number;
  netRxBytesPerSec: number;
  netTxBytesPerSec: number;
  gpus: {
    label: string;
    percent: number;
    memUsedBytes: number;
    memTotalBytes: number;
    tempC: number | null;
  }[];
  disks: {
    label: string;
    readBytesPerSec: number;
    writeBytesPerSec: number;
    tempC: number | null;
  }[];
  pings: { host: string; alive: boolean; latencyMs: number | null }[];
}

export interface ManageDashboardTokens {
  todayTokens: number;
  weekTokens: number;
  monthTokens: number;
  /** Null when no provider that answered can price its calls. */
  todayUsd: number | null;
  weekUsd: number | null;
  monthUsd: number | null;
  /** Tokens a day, oldest first, today last. */
  series: number[];
  /** The providers that answered, most used this week first. */
  providers: {
    providerId: string;
    name: string;
    /** `#rrggbb`, the colour the desktop gives the provider. */
    accentColor: string;
    todayTokens: number;
    weekTokens: number;
    monthTokens: number;
    todayUsd: number | null;
  }[];
}

/** The slower facts on the dashboard: which computer, where it is on the network, and AI use. */
export interface ManageDashboardInfo {
  computer: {
    hostname: string;
    platform: string;
    osName: string;
    osVersion: string;
    arch: string;
    uptimeSeconds: number;
    cpuModel: string;
    cpuCoreCount: number;
    memTotalBytes: number;
  };
  network: {
    /** IPv4 addresses with their adapter's name, private ranges first. */
    addresses: { name: string; address: string }[];
    /** Null when the lookup failed or the computer is offline. */
    publicIp: string | null;
    country: string | null;
    countryCode: string | null;
  };
  tokens: ManageDashboardTokens;
  agents: { working: number; waiting: number };
  /** Each coding CLI's plan limits (E180). Absent from a computer on an earlier Runova. */
  limits?: ManageDashboardLimit[];
}

/** One limit of a CLI's plan, as the dashboard draws it (E180). */
export interface ManageDashboardLimitWindow {
  label: string;
  /** 0 to 100 used. Null when the limit is not known, so only what was used can show. */
  percent: number | null;
  /** Measured on the computer, since a phone's clock may disagree with it. */
  resetInMs: number | null;
  /** How much of the limit went, when it is counted: requests against a daily quota, or tokens. */
  used: number | null;
  /** The quota the percent was worked out against, when it is a count. */
  limit: number | null;
  unit: 'requests' | 'tokens' | null;
}

/** A coding CLI's plan limits and what it spent, for the phone's dashboard (E180). */
export interface ManageDashboardLimit {
  providerId: string;
  name: string;
  accentColor: string;
  plan: string | null;
  /**
   * ok: the account's own numbers. estimate: worked out on the computer. stale: the last numbers
   * the account gave. unavailable: none could be read.
   */
  state: 'ok' | 'estimate' | 'stale' | 'unavailable';
  /** What to say about the numbers: why they are not current, or what an estimate assumed. */
  problem: string | null;
  todayTokens: number;
  weekTokens: number;
  windows: ManageDashboardLimitWindow[];
}

export interface ManageUsageLimit {
  providerId: string;
  name: string;
  plan: string | null;
  state: 'ok' | 'estimate' | 'stale' | 'unavailable';
  problem: string | null;
  /** `resetInMs` is measured on the computer, since a phone's clock may disagree with it. */
  windows: { label: string; percent: number; resetInMs: number | null }[];
}

export interface ManageProviderUsage {
  providerId: string;
  name: string;
  status: 'ok' | 'connect' | 'error';
  error: string | null;
  todayUsd: number | null;
  weekUsd: number | null;
  monthUsd: number | null;
  series: number[];
}

export interface ManageUsage {
  limits: ManageUsageLimit[];
  providers: ManageProviderUsage[];
}

/** An entry as a phone lists it: which secrets exist, never what they are. */
export interface ManageVaultEntry {
  id: string;
  type: string;
  title: string;
  username: string;
  service: string;
  host: string;
  favorite: boolean;
  hasPassword: boolean;
  hasTotp: boolean;
  hasSecret: boolean;
  hasNotes: boolean;
  fields: { id: string; label: string; concealed: boolean; hasValue: boolean }[];
}

export interface ManageDeployServer {
  id: string;
  name: string;
  host: string;
  state: string;
  problem: string | null;
}

export interface ManageDeployOverview {
  reachable: boolean;
  version: string | null;
  containers: {
    id: string;
    name: string;
    image: string;
    state: string;
    status: string;
    health: string | null;
  }[];
  stacks: {
    id: string;
    name: string;
    status: string;
    running: number;
    total: number;
    canRedeploy: boolean;
  }[];
  problems: {
    id: string;
    severity: 'critical' | 'warning';
    title: string;
    detail: string;
    /** A suspicious process (T038): the row opens `deploy.processEvidence` for the server. */
    evidence: boolean;
  }[];
  lastBackup: { state: string; planName: string | null; error: string | null } | null;
}

export interface ManageDeployLogLine {
  text: string;
  error: boolean;
}

export interface ManageLocalMonitor {
  id: string;
  name: string;
  state: string;
  paused: boolean;
  latencyMs: number | null;
  uptime24h: number | null;
  headline: string | null;
  /** Response times of the last checks, oldest first. Kept for phones older than `checks`. */
  samples: number[];
  /** Where it is checked, with no credentials or query: `https://api.example.com/health`. */
  address?: string | null;
  serverLabel?: string | null;
  version?: string | null;
  intervalSec?: number;
  /** Measured on the computer, so a phone with a wrong clock still says the right thing. */
  checkedAgoMs?: number | null;
  /** Null while it is paused, locked or not scheduled. */
  nextInMs?: number | null;
  servicesTotal?: number;
  servicesFailing?: number;
  /** The last checks, oldest first: each one's state as well as its response time. */
  checks?: { state: string; latencyMs: number | null }[];
}

/** One local monitor in detail, for the phone's monitor screen. */
export interface ManageLocalMonitorDetail {
  httpStatus: number | null;
  services: { key: string; status: string; reading: string | null; message: string | null }[];
  /** Newest first. */
  incidents: { state: string; summary: string; openedAgoMs: number; lastedMs: number | null }[];
  /** The last 24 hours, one point per hour, oldest first. */
  latency: { p50: number | null; p95: number | null }[];
}

export interface ManagePipelineRun {
  id: number;
  title: string;
  branch: string;
  number: number;
  status: string;
  conclusion: string | null;
}

export interface ManagePipelineStatus {
  problem: string | null;
  /** The host the project is on, for its words. Null for neither. */
  host: 'github' | 'gitlab' | null;
  workflows: {
    id: number;
    name: string;
    canDispatch: boolean;
    run: ManagePipelineRun | null;
    inputs: {
      name: string;
      description: string;
      required: boolean;
      type: string;
      default: string;
      options: string[];
    }[];
  }[];
}

/**
 * Each GitHub or GitLab project's latest run of every workflow, for the phone's overview and
 * project badges.
 */
export interface ManagePipelineOverview {
  problem: string | null;
  projects: {
    projectId: string;
    projectName: string;
    host: 'github' | 'gitlab';
    /** Why this one project's runs could not be read, while the others could. */
    problem: string | null;
    /** Newest first. */
    runs: (ManagePipelineRun & { workflowName: string })[];
  }[];
}

export interface ManageJobLog {
  truncated: boolean;
  lines: { text: string; error: boolean }[];
}

/** One tracked issue. Times are measured on the computer, since a phone's clock may disagree. */
export interface ManageErrorIssue {
  connectionId: string;
  id: string;
  shortId: string;
  title: string;
  culprit: string;
  level: 'fatal' | 'error' | 'warning' | 'info' | 'debug';
  status: 'unresolved' | 'resolved' | 'ignored';
  count: number;
  userCount: number;
  isNew: boolean;
  projectId: string;
  remoteProject: string;
  lastSeenAgoMs: number | null;
}

export interface ManageErrorList {
  /** False when no Sentry project is linked on this computer, so an empty list means nothing. */
  linked: boolean;
  issues: ManageErrorIssue[];
  truncated: boolean;
  /** Connections this computer could not read just now, in their own words. */
  problems: { label: string; message: string; locked: boolean }[];
}

/** An issue up close. Never the source code around a frame or the breadcrumb trail. */
export interface ManageErrorDetail {
  issue: ManageErrorIssue;
  canChange: boolean;
  event: {
    message: string | null;
    environment: string | null;
    release: string | null;
    request: string | null;
    exceptions: {
      type: string;
      value: string;
      handled: boolean | null;
      frames: { file: string; function: string | null; line: number | null }[];
    }[];
    tags: { key: string; value: string }[];
  } | null;
}

/** The desktop's status bar, as far as this computer can answer. */
export interface ManageStatusBar {
  agents: { working: number; waiting: number; finished: number; idle: number };
  terminals: number;
  relays: { running: number; paused: number; scheduled: number; needsYou: number };
  transfers: number;
  /** Null while no Runova account is signed in on this computer. */
  sync: {
    needsSignIn: boolean;
    conflicts: number;
    phase: string;
    keysNeeded: number;
  } | null;
  /** Null when the GitHub CLI is not installed. */
  github: { login: string | null; signedIn: boolean; checkFailed: boolean } | null;
  /**
   * The GitLab servers connected on the computer, by host. Null when there are none. `attention`
   * counts tokens that failed, ran out or are about to.
   */
  gitlab: { hosts: string[]; locked: boolean; attention: number } | null;
  /** Null when Docker is not available. */
  docker: { running: number; total: number } | null;
  /** Null when no Android SDK is found. */
  android: { running: number; booting: number } | null;
  keepAwake: { mode: string; awake: boolean; busy: string[] };
  /** False when no window is open, so runs and plans can't be known. */
  windowOpen: boolean;
  runs: ManageBarRun[];
  plans: ManageBarPlan[];
}

export interface ManageBarRun {
  id: string;
  title: string;
  state: 'starting' | 'running' | 'idle' | 'paused';
  cpuPercent: number | null;
  memBytes: number | null;
  urls: string[];
  device: string | null;
}

export interface ManageBarPlan {
  key: string;
  kind: 'split' | 'revise' | 'catch-up';
  projectName: string;
  /** `questions`: the planner asked before planning and waits for the user's answers. */
  status: 'running' | 'done' | 'failed' | 'questions';
  elapsedMs: number;
  error: string | null;
}

export type ManageErrorCode = 'unknown-method' | 'forbidden' | 'bad-params' | 'busy' | 'failed';

export type ManageMessage =
  | { t: 'manage-ready'; v: number; deviceName: string; scopes: ManageScope[] }
  | { t: 'rpc-call'; id: number; m: string; p?: unknown }
  | { t: 'rpc-result'; id: number; ok: true; v?: unknown }
  | { t: 'rpc-result'; id: number; ok: false; code: ManageErrorCode; message: string }
  | { t: 'rpc-sub'; id: number; m: string; p?: unknown }
  | { t: 'rpc-unsub'; id: number }
  | { t: 'rpc-event'; id: number; v: unknown }
  | { t: 'rpc-end'; id: number; code?: ManageErrorCode; message?: string };

const isId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** The message, or null for anything that is not exactly one of the shapes above. */
export function parseManageMessage(text: string): ManageMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const message = value as Record<string, unknown>;
  switch (message.t) {
    case 'manage-ready':
      return isId(message.v) &&
        typeof message.deviceName === 'string' &&
        Array.isArray(message.scopes)
        ? (message as unknown as ManageMessage)
        : null;
    case 'rpc-call':
    case 'rpc-sub':
      return isId(message.id) && isText(message.m) ? (message as unknown as ManageMessage) : null;
    case 'rpc-unsub':
      return isId(message.id) ? (message as unknown as ManageMessage) : null;
    case 'rpc-result':
      if (!isId(message.id)) return null;
      if (message.ok === true) return message as unknown as ManageMessage;
      return message.ok === false && isText(message.code) && typeof message.message === 'string'
        ? (message as unknown as ManageMessage)
        : null;
    case 'rpc-event':
      return isId(message.id) && 'v' in message ? (message as unknown as ManageMessage) : null;
    case 'rpc-end':
      return isId(message.id) ? (message as unknown as ManageMessage) : null;
    default:
      return null;
  }
}

export function encodeManageMessage(message: ManageMessage): string {
  return JSON.stringify(message);
}

const STREAM_KIND = 1;
const STREAM_HEADER = 5;

/** A subscription's raw bytes, such as terminal output: `[kind u8][subscription u32 BE][bytes]`. */
export function encodeManageStream(subscription: number, payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(STREAM_HEADER + payload.length);
  frame[0] = STREAM_KIND;
  new DataView(frame.buffer).setUint32(1, subscription, false);
  frame.set(payload, STREAM_HEADER);
  return frame;
}

export function decodeManageStream(
  frame: Uint8Array,
): { subscription: number; payload: Uint8Array } | null {
  if (frame.length < STREAM_HEADER || frame[0] !== STREAM_KIND) return null;
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  return { subscription: view.getUint32(1, false), payload: frame.subarray(STREAM_HEADER) };
}

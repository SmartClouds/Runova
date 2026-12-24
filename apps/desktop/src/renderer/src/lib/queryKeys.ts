import type { NewsListQuery } from '@shared/newsTypes';

export const queryKeys = {
  /** The Runova account on this computer (E48). */
  accountStatus: ['account', 'status'] as const,
  boards: ['account', 'boards'] as const,
  accountProfile: ['account', 'profile'] as const,
  accountSessions: ['account', 'sessions'] as const,
  accountQrSignIn: (id: number) => ['account', 'qr-sign-in', id] as const,
  accountActivities: (page: number) => ['account', 'activities', page] as const,
  syncOverview: ['sync', 'overview'] as const,
  encryption: ['account', 'encryption'] as const,
  syncConflicts: ['sync', 'conflicts'] as const,
  syncShareable: ['sync', 'shareable'] as const,
  syncUsage: (scopeId: number) => ['sync', 'usage', scopeId] as const,
  teams: ['teams'] as const,
  teamMembers: (teamId: number) => ['teams', teamId, 'members'] as const,
  teamInvitations: (teamId: number) => ['teams', teamId, 'invitations'] as const,
  myInvitations: ['teams', 'my-invitations'] as const,
  /** A project file open in an editor tab. */
  workspaceFile: (path: string) => ['workspace-file', path] as const,
  /** An image file open in a viewer tab. Nested under its file key, so a rename clears both. */
  workspaceImage: (path: string) => ['workspace-file', path, 'image'] as const,
  /** Prefix of every explorer listing for a project, so one invalidate refreshes the whole tree. */
  workspaceExplorer: (projectId: string) => ['workspace-explorer', projectId] as const,
  workspaceExplorerDir: (projectId: string, dir: string) =>
    ['workspace-explorer', projectId, dir] as const,
  workspaceExplorerIgnored: (projectId: string, dir: string) =>
    ['workspace-explorer', projectId, dir, 'ignored'] as const,
  /** Every file in the project, for the explorer's search box. */
  workspaceExplorerFiles: (projectId: string) =>
    ['workspace-explorer', projectId, 'files'] as const,
  /**
   * The project's declarations, for the search dialog's type and member filters. Under the
   * explorer prefix, so a change on disk that refreshes the tree checks these too.
   */
  workspaceSymbols: (projectId: string) => ['workspace-explorer', projectId, 'symbols'] as const,
  cliStatus: ['cli-status'] as const,
  projects: ['projects'] as const,
  /** Every API Client collection's outline, for the sidebar. */
  apiCollections: ['api-collections'] as const,
  /** One collection in full, nested under the list so one invalidate refreshes both. */
  apiCollection: (id: string) => ['api-collections', id] as const,
  project: (id: string) => ['projects', id] as const,
  /** AI access (E46): the tools agents get, the CLIs connected outside Runova, what agents did. */
  aiAccessTools: ['ai-access', 'tools'] as const,
  aiAccessExternal: ['ai-access', 'external'] as const,
  aiAccessActivity: ['ai-access', 'activity'] as const,
  activity: ['activity'] as const,
  repositories: ['skill-repositories'] as const,
  /** Prefix of every repositoryIndex key, for invalidating them all at once. */
  repositoryIndexes: ['skill-repository-index'] as const,
  repositoryIndex: (id: string) => ['skill-repository-index', id] as const,
  localSkillFolderPreviews: ['local-skill-folder-preview'] as const,
  localSkillFolderPreview: (path: string) => ['local-skill-folder-preview', path] as const,
  installedSkills: (projectId: string | null) => ['installed-skills', projectId] as const,
  /** Prefix of every skill-audit key, so one invalidate refreshes the history and the per-skill lists. */
  skillAudits: ['skill-audits'] as const,
  skillAuditsFor: (skillId: string) => ['skill-audits', skillId] as const,
  skillAuditsLatest: ['skill-audits-latest'] as const,
  skillFavorites: ['skill-favorites'] as const,
  skillUsage: ['skill-usage'] as const,
  usedSkillInspection: (skill: string) => ['used-skill-inspection', skill] as const,
  auditSourcePreview: (input: string) => ['audit-source-preview', input] as const,
  onDiskSkills: (projectId: string) => ['on-disk-skills', projectId] as const,
  skillUpdates: (projectId: string | null) => ['skill-updates', projectId] as const,
  mcpRepositories: ['mcp-repositories'] as const,
  mcpRepositoryIndex: (id: string) => ['mcp-repository-index', id] as const,
  installedMcpServers: (projectId: string) => ['installed-mcp-servers', projectId] as const,
  runProposalsEnabled: (projectId: string) => ['run-proposals-enabled', projectId] as const,
  codeqlStatus: ['codeql-status'] as const,
  securityActive: (projectId: string) => ['security', projectId, 'active'] as const,
  securityPreflight: (projectId: string) => ['security', projectId, 'preflight'] as const,
  securityLatest: (projectId: string) => ['security', projectId, 'latest'] as const,
  securityHistory: (projectId: string) => ['security', projectId, 'history'] as const,
  securityConfig: (projectId: string) => ['security', projectId, 'config'] as const,
  aiAuditStatus: (projectId: string) => ['security', projectId, 'ai-audit', 'status'] as const,
  aiAuditRuns: (projectId: string) => ['security', projectId, 'ai-audit', 'runs'] as const,
  aiAuditRun: (projectId: string, runName: string) =>
    ['security', projectId, 'ai-audit', 'run', runName] as const,
  toolsStatus: ['tools-status'] as const,
  /** Dev Tools > Dev Setup: the machine (OS, package managers), then one probe per item. */
  devSetupEnvironment: ['dev-setup', 'environment'] as const,
  /** Prefix of every devSetupItem key, so one invalidate re-checks the whole checklist. */
  devSetupItems: ['dev-setup', 'item'] as const,
  devSetupItem: (id: string) => ['dev-setup', 'item', id] as const,
  /** Prefix of every update check, so one invalidate asks again (main answers from memory). */
  devSetupUpdates: ['dev-setup', 'updates'] as const,
  /** One source's check. The round goes up when the person presses Check again, which forces it. */
  devSetupUpdatesFor: (source: string, ids: readonly string[], round: number) =>
    ['dev-setup', 'updates', source, ids.join(','), round] as const,
  /** One tool's check, asked by the project Packages tab. Under the prefix so Dev Setup refreshes it. */
  devSetupUpdateOne: (id: string) => ['dev-setup', 'updates', 'one', id] as const,
  /** An update handed to a terminal, looked at every few seconds until it lands. */
  devSetupUpdateWait: (id: string) => ['dev-setup', 'update-wait', id] as const,
  /** What the nav badge reads: remembered results only, never a probe. */
  devSetupPeek: ['dev-setup', 'peek'] as const,
  templates: ['prompt-templates'] as const,
  settings: ['settings'] as const,
  petCustomImages: ['pet-custom-images'] as const,
  petSnooze: ['pet-snooze'] as const,
  usageList: ['usage-list'] as const,
  appVersion: ['app-version'] as const,
  promptHistory: ['prompt-history'] as const,
  promptHistorySearch: (query: string) => ['prompt-history', query] as const,
  // Nested under the same root so invalidating `promptHistory` refreshes it too.
  projectPromptHistory: (projectId: string) => ['prompt-history', 'project', projectId] as const,
  ipGeo: ['ip-geo'] as const,
  /** This machine's LAN addresses, asked for while the status bar's network panel is open. */
  localAddresses: ['local-addresses'] as const,
  topResourceApps: (resource: string) => ['top-resource-apps', resource] as const,
  cliUpdateCheck: (cliId: string, version: string | null) =>
    ['cli-update-check', cliId, version] as const,
  toolUpdateCheck: (toolId: string, version: string | null) =>
    ['tool-update-check', toolId, version] as const,
  projectDrafts: (projectId: string) => ['project-drafts', projectId] as const,
  blueprint: (projectId: string) => ['blueprint', projectId] as const,
  // Nested under the blueprint root so one invalidation after a save refreshes
  // the record and its history together.
  blueprintRevisions: (projectId: string, stepId: string | null) =>
    ['blueprint', projectId, 'revisions', stepId ?? 'final-prompt'] as const,
  blueprintAgentFile: (projectId: string) => ['blueprint', projectId, 'agent-file'] as const,
  blueprintPresets: ['blueprint-presets'] as const,
  scheduledTasks: (projectId: string) => ['scheduled-tasks', projectId] as const,
  /** Prefix of every project's task list, for changes made by the scheduler in main. */
  scheduledTasksAll: ['scheduled-tasks'] as const,
  claudeHooks: (projectId: string) => ['claude-hooks', projectId] as const,
  gitStatus: (projectId: string) => ['git-status', projectId] as const,
  /** A project's git worktrees, with each one's live status. */
  worktrees: (projectId: string) => ['worktrees', projectId] as const,
  /** What the New worktree dialog starts from: branches, copy patterns, setup command. */
  worktreeDefaults: (projectId: string) => ['worktrees', projectId, 'defaults'] as const,
  /** The workspace changes panel's state, pushed live by the working tree watcher. */
  gitWorkspaceState: (projectId: string) => ['git-workspace-state', projectId] as const,
  agentHistory: (projectId: string) => ['agent-history', projectId] as const,
  agentSessionUsage: (provider: string, id: string) =>
    ['agent-session-usage', provider, id] as const,
  /** What a project's conversations used over the last `days`, or all of it for null. */
  projectUsage: (projectId: string, days: number | null) =>
    ['project-usage', projectId, days] as const,
  /** The workspace Pull request tab: the current branch and its PR, checks and review. */
  pullRequest: (projectId: string) => ['pull-request', projectId] as const,
  gitFileDiff: (projectId: string, side: string, path: string) =>
    ['git-file-diff', projectId, side, path] as const,
  /** Both sides of a changed image. Under the diff prefix, so the watcher refreshes it too. */
  gitFileImage: (projectId: string, side: string, path: string) =>
    ['git-file-diff', projectId, side, path, 'image'] as const,
  /** Prefix of every diff of a project, to refresh open diffs after the tree changed. */
  gitFileDiffs: (projectId: string) => ['git-file-diff', projectId] as const,
  gitFiles: (projectId: string) => ['git-files', projectId] as const,
  gitTags: (projectId: string) => ['git-tags', projectId] as const,
  /** Tag state for one tag series. Nested so invalidating gitTags refreshes it too. */
  gitTagsForPrefix: (projectId: string, prefix: string) =>
    ['git-tags', projectId, 'prefix', prefix] as const,
  gitBranchHistory: (projectId: string, branch: string) =>
    ['git-branch-history', projectId, branch] as const,
  /** Prefix of a project's branch histories, for invalidating every branch at once. */
  gitBranchHistories: (projectId: string) => ['git-branch-history', projectId] as const,
  /** A project's `git stash list`, newest first. */
  gitStashList: (projectId: string) => ['git-stash-list', projectId] as const,
  githubAccount: ['github-account'] as const,
  githubAvatar: (login: string) => ['github-avatar', login] as const,
  githubActivity: ['github-activity'] as const,
  githubNotifications: ['github-notifications'] as const,
  /** The connected GitLab servers (E137). */
  gitlabConnections: ['gitlab-connections'] as const,
  gitlabNamespaces: (connectionId: string) =>
    ['gitlab-connections', connectionId, 'namespaces'] as const,
  /** Where an address someone is typing leads, once main has asked an unknown host. */
  forgeAddress: (address: string) => ['forge-address', address] as const,
  /** The host of a project's remote, for words and marks before slower reads land. */
  projectHost: (projectId: string) => ['forge-project-host', projectId] as const,
  /** The To-Do list of one GitLab server, which every project on it shares. */
  gitlabTodos: (baseUrl: string) => ['forge-notifications', baseUrl] as const,
  githubActionsActivity: ['github-actions-activity'] as const,
  /** Prefix of everything the source control panel's GitHub view reads for one project. */
  githubHub: (projectId: string) => ['github-hub', projectId] as const,
  githubOverview: (projectId: string) => ['github-hub', projectId, 'overview'] as const,
  githubPrList: (projectId: string, state: string, search: string) =>
    ['github-hub', projectId, 'pull-requests', state, search] as const,
  githubIssues: (projectId: string, state: string, search: string) =>
    ['github-hub', projectId, 'issues', state, search] as const,
  /** Prefix of a project's issue lists, for refreshing every state and search after a change. */
  githubIssuesAll: (projectId: string) => ['github-hub', projectId, 'issues'] as const,
  githubReleases: (projectId: string) => ['github-hub', projectId, 'releases'] as const,
  githubReviewRequests: (projectId: string, scope: string, filter: string, search: string) =>
    ['github-hub', projectId, 'reviews', scope, filter, search] as const,
  githubReviewRequestsAll: (projectId: string) => ['github-hub', projectId, 'reviews'] as const,
  githubReviewPr: (projectId: string, repo: string, number: number) =>
    ['github-hub', projectId, 'review-pr', repo.toLowerCase(), number] as const,
  githubRelease: (projectId: string, tagName: string) =>
    ['github-hub', projectId, 'release', tagName] as const,
  /** Self-hosted runners behind the projects' repos, for the Pipelines page. */
  githubRunners: ['github-runners'] as const,
  /** CPU, memory and disk of a runner's machine: `local`, or `ssh:<server id>`. */
  runnerMachineStats: (machine: string) => ['runner-machine-stats', machine] as const,
  /** GitHub Actions spend of the user and their orgs for one billing month. */
  githubSpend: (year: number, month: number) => ['github-spend', year, month] as const,
  /** What a new runner gets from this computer and the projects (E103). */
  runnerInstallDefaults: ['runner-install-defaults'] as const,
  /** Annotations one finished Actions run left behind. */
  runAnnotations: (repo: string, runId: number, attempt?: number) =>
    ['run-annotations', repo, runId, attempt] as const,
  runFailure: (repo: string, runId: number, attempt?: number) =>
    ['pipeline-run-error', repo, runId, attempt] as const,
  /** Every run's details, for refreshing whichever one is on screen. */
  runDetailsAll: ['run-details'] as const,
  /** `live` is part of the key so a run that just finished is read once more, not left half done. */
  runDetails: (repo: string, runId: number, attempt: number, live: boolean) =>
    ['run-details', repo, runId, attempt, live] as const,
  /** How long a pipeline's runs, jobs and steps usually take, without the run on screen. */
  runEstimates: (repo: string, workflowId: number, excludeRunId: number) =>
    ['run-estimates', repo, workflowId, excludeRunId] as const,
  /** Every job log, for the Pipelines refresh. */
  jobLogAll: ['job-log'] as const,
  /** One finished job's log, split by step. */
  jobLog: (repo: string, jobId: number) => ['job-log', repo, jobId] as const,
  pipelineStatus: (projectId: string) => ['pipeline-status', projectId] as const,
  /** Every CI auto-fix session, kept current by main's pushes. */
  autoFixSessions: ['ci-auto-fix-sessions'] as const,
  /** Test frameworks and tests found in a project, for the workspace Tests panel. */
  testsDiscovery: (projectId: string) => ['tests-discovery', projectId] as const,
  /** Branches and tags of a repo, for picking what a manual workflow run should build. */
  pipelineRefs: (repo: string) => ['pipeline-refs', repo] as const,
  appNotifications: ['app-notifications'] as const,
  appNotificationUnread: ['app-notifications-unread'] as const,
  /** What the server's daily checks found in each project (E51). */
  dependencyAlerts: ['dependency-alerts'] as const,
  dependencyAlertSettings: ['dependency-alerts', 'settings'] as const,
  telegramLink: ['dependency-alerts', 'telegram'] as const,
  packages: (projectId: string) => ['packages', projectId] as const,
  skillsShSearch: (query: string) => ['skills-sh-search', query] as const,
  skillsShDetail: (id: string) => ['skills-sh-detail', id] as const,
  uiProPrerequisites: ['ui-ux-pro-max-prerequisites'] as const,
  uiProUpdate: ['ui-ux-pro-max-update'] as const,
  remoteSavedServers: ['remote-saved-servers'] as const,
  remotePairedDevices: ['remote-paired-devices'] as const,
  sshServers: ['ssh-servers'] as const,
  /** A terminal's AI task history, refetched as the running task reports progress. */
  sshAgentHistory: (sessionId: string) => ['ssh-agent-history', sessionId] as const,
  sshServerAgentHistory: (serverId: string) => ['ssh-server-agent-history', serverId] as const,
  /** A Remote Desktop session's AI task history, refetched as the running task reports progress. */
  rdpAgentHistory: (sessionId: string) => ['rdp-agent-history', sessionId] as const,
  /** The agent CLI conversations stored on a saved server. */
  sshConversations: (serverId: string) => ['ssh-conversations', serverId] as const,
  sshVaultStatus: ['ssh-vault-status'] as const,
  rdpServers: ['rdp-servers'] as const,
  projectEnvironments: (projectId: string) => ['project-environments', projectId] as const,
  envFileHistory: (fileId: string) => ['env-file-history', fileId] as const,
  /** Local LanguageTool install and server state, for Settings and the Tools card. */
  grammarLocalStatus: ['grammar-local-status'] as const,
  /** Which proxy the app is going through, and what this machine itself is set to. */
  proxyStatus: ['proxy-status'] as const,
  androidSdk: ['android-sdk'] as const,
  androidSnapshot: ['android-snapshot'] as const,
  androidSystemImages: ['android-system-images'] as const,
  androidAvailableImages: ['android-available-images'] as const,
  androidDeviceProfiles: ['android-device-profiles'] as const,
  androidAvdConfig: (name: string) => ['android-avd-config', name] as const,
  dockerAvailability: ['docker-availability'] as const,
  dockerList: ['docker-list'] as const,
  dockerListForProject: (projectId: string) => ['docker-list', 'project', projectId] as const,
  dockerImages: ['docker-images'] as const,
  /** The Docker page's Hub view: whether a Docker Hub sign-in is saved, then what it can see. */
  dockerHubStatus: ['docker-hub', 'status'] as const,
  dockerHubRepositories: ['docker-hub', 'repositories'] as const,
  dockerHubTags: (namespace: string, name: string) =>
    ['docker-hub', 'tags', namespace, name] as const,
  /** The Dashboard's Docker and emulator usage chart and idle list, read from the main process. */
  resourceActivity: ['resource-activity'] as const,
  /** Every news query, so a change pushed from main reloads the card, View all and the sheet. */
  news: ['news'] as const,
  /** Every page of news, which marking an item read changes. */
  newsLists: ['news', 'list'] as const,
  /** One page of news under the card's filters. */
  newsList: (query: NewsListQuery) => ['news', 'list', query] as const,
  /** One item with its body, for the detail sheet. */
  newsItem: (slug: string) => ['news', 'item', slug] as const,
  /** Saved servers with the server core each one runs, for the Deploy rail. */
  deployServers: ['deploy', 'servers'] as const,
  /** A core's live health, shared by its rail entry and its health card. */
  deployHealth: (serverId: string) => ['deploy', 'health', serverId] as const,
  /** The install wizard's read-only look at a server. */
  deployPreflight: (serverId: string) => ['deploy', 'preflight', serverId] as const,
  /** The core release this build installs, which the health card offers as an update. */
  deployCoreRelease: ['deploy', 'coreRelease'] as const,
  /** Whether this computer is signed in to a server's core, or what it needs first. */
  deployAccess: (serverId: string) => ['deploy', 'access', serverId] as const,
  /** Database containers on a server, or on this computer for 'local' (E45). */
  databaseDiscovery: (scope: string) => ['database', 'discovery', scope] as const,
  databaseConnections: () => ['database', 'connections'] as const,
  /** Everything read through one open connection, so a disconnect can drop it all. */
  databaseSession: (sessionId: string) => ['database', 'session', sessionId] as const,
  databaseObjects: (sessionId: string, parent: string) =>
    ['database', 'session', sessionId, 'objects', parent] as const,
  databaseRows: (sessionId: string, table: string, page: string) =>
    ['database', 'session', sessionId, 'rows', table, page] as const,
  databaseTable: (sessionId: string, table: string) =>
    ['database', 'session', sessionId, 'table', table] as const,
  /** The tables and foreign keys of one database or schema, for the diagram. */
  databaseDiagram: (sessionId: string, scope: string) =>
    ['database', 'session', sessionId, 'diagram', scope] as const,
  /** Index fragmentation and free space. Rescanning refetches it. */
  databaseHealth: (sessionId: string, scope: string, scan: string) =>
    ['database', 'session', sessionId, 'health', scope, scan] as const,
  /** Prefix of a core's Security area: users, devices, sessions, the audit trail and the step-up. */
  deploySecurity: (serverId: string) => ['deploy', 'security', serverId] as const,
  deployUsers: (serverId: string) => ['deploy', 'security', serverId, 'users'] as const,
  deployDevices: (serverId: string) => ['deploy', 'security', serverId, 'devices'] as const,
  deploySessions: (serverId: string) => ['deploy', 'security', serverId, 'sessions'] as const,
  deployAudit: (serverId: string, filter: object) =>
    ['deploy', 'security', serverId, 'audit', filter] as const,
  /** Until when the core takes sensitive changes without asking for the password again. */
  deployStepUp: (serverId: string) => ['deploy', 'security', serverId, 'step-up'] as const,
  /** The Security center's checklist (E15). */
  deployChecklist: (serverId: string) => ['deploy', 'security', serverId, 'checklist'] as const,
  /** A server's lasting connection to its core, kept current by its change events. */
  deployConnection: (serverId: string) => ['deploy', 'connection', serverId] as const,
  /** Prefix of a server's Overview reads, fetched again when its connection comes back. */
  deployOverview: (serverId: string) => ['deploy', 'overview', serverId] as const,
  deploySystemInfo: (serverId: string) => ['deploy', 'overview', serverId, 'info'] as const,
  deployServices: (serverId: string) => ['deploy', 'overview', serverId, 'services'] as const,
  deployUpdates: (serverId: string) => ['deploy', 'overview', serverId, 'updates'] as const,
  deployActiveJobs: (serverId: string) => ['deploy', 'overview', serverId, 'jobs'] as const,
  deployMetricsHistory: (serverId: string, range: string) =>
    ['deploy', 'overview', serverId, 'metrics', range] as const,
  /** Prefix of a server's Docker reads (E06), fetched again on engine events and reconnects. */
  deployDocker: (serverId: string) => ['deploy', 'docker', serverId] as const,
  deployDockerStatus: (serverId: string) => ['deploy', 'docker', serverId, 'status'] as const,
  deployContainers: (serverId: string) => ['deploy', 'docker', serverId, 'containers'] as const,
  deployContainer: (serverId: string, containerId: string) =>
    ['deploy', 'docker', serverId, 'container', containerId] as const,
  /** Prefix of every container read in full on a server. */
  deployContainerDetails: (serverId: string) =>
    ['deploy', 'docker', serverId, 'container'] as const,
  deployImages: (serverId: string) => ['deploy', 'docker', serverId, 'images'] as const,
  deployVolumes: (serverId: string) => ['deploy', 'docker', serverId, 'volumes'] as const,
  deployNetworks: (serverId: string) => ['deploy', 'docker', serverId, 'networks'] as const,
  deployDiskUsage: (serverId: string) => ['deploy', 'docker', serverId, 'disk'] as const,
  /** Prefix of a server's Websites section: nginx, sites, stream proxies and certificates. */
  deployWeb: (serverId: string) => ['deploy', 'web', serverId] as const,
  deployNginx: (serverId: string) => ['deploy', 'web', serverId, 'nginx'] as const,
  deploySites: (serverId: string) => ['deploy', 'web', serverId, 'sites'] as const,
  deployStreams: (serverId: string) => ['deploy', 'web', serverId, 'streams'] as const,
  /** The firewall for requests (T041): installed or not, and what it found on each site. */
  deployWaf: (serverId: string) => ['deploy', 'web', serverId, 'waf'] as const,
  deployWafFindings: (serverId: string, siteId: string) =>
    ['deploy', 'web', serverId, 'waf', siteId] as const,
  /** Everything the Firewall section reads (E13), dropped at once after a change. */
  deployFirewall: (serverId: string) => ['deploy', 'firewall', serverId] as const,
  deployDirectTls: (serverId: string) => ['deploy', 'directTls', serverId] as const,
  deployCoreDomain: (serverId: string) => ['deploy', 'coreDomain', serverId] as const,
  /** How a server's core reports its warnings and errors to Sentry (E29); never the DSN. */
  deployErrorReporting: (serverId: string) => ['deploy', 'errorReporting', serverId] as const,
  deployTelegram: (serverId: string) => ['deploy', 'telegram', serverId] as const,
  /** Website traffic and attacks (E109, E110); every key starts with deployTraffic(serverId). */
  deployTraffic: (serverId: string) => ['deploy', 'traffic', serverId] as const,
  deployTrafficStatus: (serverId: string) => ['deploy', 'traffic', serverId, 'status'] as const,
  deployTrafficReport: (serverId: string, view: Record<string, unknown>) =>
    ['deploy', 'traffic', serverId, 'report', view] as const,
  deployTrafficDimension: (serverId: string, view: Record<string, unknown>) =>
    ['deploy', 'traffic', serverId, 'dimension', view] as const,
  deployTrafficAttacks: (serverId: string, siteId: string | null) =>
    ['deploy', 'traffic', serverId, 'attacks', siteId ?? '*'] as const,
  deployTrafficBlocked: (serverId: string) => ['deploy', 'traffic', serverId, 'blocked'] as const,
  deployTrafficAttack: (serverId: string, id: number) =>
    ['deploy', 'traffic', serverId, 'attack', id] as const,
  deployTrafficGeolocation: (serverId: string) =>
    ['deploy', 'traffic', serverId, 'geolocation'] as const,
  /** A site's trap paths (T035), and one path checked as the dialog types it. */
  deployTrafficTraps: (serverId: string, siteId: string) =>
    ['deploy', 'traffic', serverId, 'traps', siteId] as const,
  deployTrafficTrapCheck: (serverId: string, siteId: string, path: string, prefix: boolean) =>
    ['deploy', 'traffic', serverId, 'traps', siteId, 'check', path, prefix] as const,
  /** Files changed on a website since its release (T032). */
  deploySiteFiles: (serverId: string, siteId: string) =>
    ['deploy', 'siteFiles', serverId, siteId] as const,
  deployMalwareScan: (serverId: string, siteId: string) =>
    ['deploy', 'malwareScan', serverId, siteId] as const,
  /** The Server changes card (T037), one entry per filter. */
  deployServerChanges: (serverId: string, kind?: string, all?: boolean) =>
    ['deploy', 'serverChanges', serverId, kind ?? 'all-kinds', all ? 'all' : 'waiting'] as const,
  /** Prefix of every Server changes entry of a server. */
  deployServerChangesAll: (serverId: string) => ['deploy', 'serverChanges', serverId] as const,
  /** Suspicious processes (T038): the evidence list, open only or every status. */
  deployProcessEvidence: (serverId: string, all?: boolean) =>
    ['deploy', 'processWatch', serverId, 'evidence', all ? 'all' : 'open'] as const,
  /** One piece of evidence with its snapshot. */
  deployProcessEvidenceItem: (serverId: string, id: number) =>
    ['deploy', 'processWatch', serverId, 'evidence', 'item', id] as const,
  /** A container's live process tree. */
  deployContainerProcesses: (serverId: string, container: string) =>
    ['deploy', 'processWatch', serverId, 'tree', container] as const,
  /** Prefix of every process watch entry of a server. */
  deployProcessWatchAll: (serverId: string) => ['deploy', 'processWatch', serverId] as const,
  /** Shared blocklists (T039): the sources and how each stands. */
  deployBlocklists: (serverId: string) => ['deploy', 'blocklists', serverId] as const,
  /** The SSH guard (T031); every key starts with deploySshGuard(serverId). */
  deploySshGuard: (serverId: string) => ['deploy', 'sshGuard', serverId] as const,
  deploySshAttempts: (serverId: string) => ['deploy', 'sshGuard', serverId, 'attempts'] as const,
  deploySshBlocks: (serverId: string) => ['deploy', 'sshGuard', serverId, 'blocks'] as const,
  /** SSH sign-ins (T033): the newest, and one address's. */
  deploySshSignIns: (serverId: string) => ['deploy', 'sshGuard', serverId, 'signIns'] as const,
  deploySshSignInsFrom: (serverId: string, address: string) =>
    ['deploy', 'sshGuard', serverId, 'signIns', address] as const,
  /** Prefix of a server's Backups section (E28): the secret, destinations, plans and runs. */
  deployServerBackups: (serverId: string) => ['deploy', 'serverBackups', serverId] as const,
  deployBackupSecret: (serverId: string) =>
    ['deploy', 'serverBackups', serverId, 'secret'] as const,
  deployBackupDestinations: (serverId: string) =>
    ['deploy', 'serverBackups', serverId, 'destinations'] as const,
  deployBackupPlans: (serverId: string) => ['deploy', 'serverBackups', serverId, 'plans'] as const,
  deployBackupRuns: (serverId: string) => ['deploy', 'serverBackups', serverId, 'runs'] as const,
  deployStoredBackups: (serverId: string, destinationId: string) =>
    ['deploy', 'serverBackups', serverId, 'stored', destinationId] as const,
  deployPendingRestore: (serverId: string) =>
    ['deploy', 'serverBackups', serverId, 'pendingRestore'] as const,
  deployFirewallStatus: (serverId: string) => ['deploy', 'firewall', serverId, 'status'] as const,
  deployFirewallPresets: (serverId: string) => ['deploy', 'firewall', serverId, 'presets'] as const,
  deployFirewallHistory: (serverId: string) => ['deploy', 'firewall', serverId, 'history'] as const,
  deployFirewallExposure: (serverId: string) =>
    ['deploy', 'firewall', serverId, 'exposure'] as const,
  /** Prefix of a server's Apps (compose stacks). */
  // Logs center, problems feed and Deploy AI (E09).
  deployAssistantMode: (serverId: string) => ['deploy', 'assistant', serverId, 'mode'] as const,
  /** The Deploy AI's past chats on a server, newest first. */
  deployAssistantChats: (serverId: string) => ['deploy', 'assistant', serverId, 'chats'] as const,
  deployCertificates: (serverId: string) => ['deploy', 'web', serverId, 'certificates'] as const,
  deployAlertsList: (serverId: string) => ['deploy', 'overview', serverId, 'alerts-list'] as const,
  deployApps: (serverId: string) => ['deploy', 'apps', serverId] as const,
  /** The newest releases of the App Store's images, read on this computer for every server. */
  deployAppStoreReleases: () => ['deploy', 'app-store-releases'] as const,
  deployAppsList: (serverId: string) => ['deploy', 'apps', serverId, 'list'] as const,
  deployApp: (serverId: string, stackId: string) =>
    ['deploy', 'apps', serverId, 'app', stackId] as const,
  deployAppFiles: (serverId: string, stackId: string, revision: number) =>
    ['deploy', 'apps', serverId, 'app', stackId, 'files', revision] as const,
  /** The compose files the New App wizard found in a project. */
  deployComposeFiles: (projectId: string) => ['deploy', 'compose-files', projectId] as const,
  /** The wizard's look at a compose file with an environment and its exposure choices. */
  deployAppPreview: (input: object) => ['deploy', 'app-preview', input] as const,
  /** GitHub releases with image assets, of a typed repository or a project's remote (E105). */
  deployReleases: (projectId: string, repository: string) =>
    ['deploy', 'releases', projectId, repository] as const,
  /** How a server reads a repository's releases on its own (E105). */
  deployReleaseAccess: (serverId: string, repository: string) =>
    ['deploy', 'release-access', serverId, repository] as const,
  /** Private registries (E08): everything below is dropped at once after a change. */
  deployRegistries: ['deploy', 'registries'] as const,
  /** The registry sign-ins kept on this computer (never their secrets). */
  deployRegistryLocal: ['deploy', 'registries', 'local'] as const,
  /** The credentials a server stores, write-only. */
  deployRegistryServer: (serverId: string) => ['deploy', 'registries', 'server', serverId] as const,
  /** Which sign-in goes with an app's deploys, per registry it pulls from. */
  deployRegistryPlan: (input: object) => ['deploy', 'registries', 'plan', input] as const,
  /**
   * WordPress sites connected through the Runova Connector (E19 to E21). Under `deploy`, so
   * unlocking the Servers vault refreshes them with everything else.
   */
  deployWordPressSites: ['deploy', 'wordpress', 'sites'] as const,
  /** Prefix of everything read from one site. */
  deployWordPressSite: (siteId: string) => ['deploy', 'wordpress', 'site', siteId] as const,
  deployWordPressSiteInfo: (siteId: string) =>
    ['deploy', 'wordpress', 'site', siteId, 'info'] as const,
  deployWordPressItems: (siteId: string) =>
    ['deploy', 'wordpress', 'site', siteId, 'items'] as const,
  deployWordPressHistory: (siteId: string) =>
    ['deploy', 'wordpress', 'site', siteId, 'history'] as const,
  deployWordPressAudit: (siteId: string, filter: object) =>
    ['deploy', 'wordpress', 'site', siteId, 'audit', filter] as const,
  /**
   * FTP and SFTP sites (E23). Under `deploy`, so unlocking the Servers vault refreshes them with
   * everything else.
   */
  deployFilesSites: ['deploy', 'files', 'sites'] as const,
  /** Prefix of everything read for one site. */
  deployFilesSite: (siteId: string) => ['deploy', 'files', 'site', siteId] as const,
  /** The live list of pending changes, kept fresh by `deployFiles.onChanges`. */
  deployFilesChanges: (siteId: string) => ['deploy', 'files', 'site', siteId, 'changes'] as const,
  deployFilesHistory: (siteId: string) => ['deploy', 'files', 'site', siteId, 'history'] as const,
  /** One folder of a server, while picking the remote folder. */
  deployFilesBrowse: (target: string, path: string | null) =>
    ['deploy', 'files', 'browse', target, path] as const,
  /** How far a WordPress project's folder has moved from its last sync. */
  projectWordPressChanges: (projectId: string) =>
    ['deploy', 'wordpress', 'project', projectId, 'changes'] as const,
  /** The theme and plugin folders found in a WordPress project's wp-content. */
  projectWordPressLocalItems: (projectId: string) =>
    ['deploy', 'wordpress', 'project', projectId, 'localItems'] as const,
  /** A site file for the diff view in a WordPress project. */
  projectWordPressRemoteFile: (projectId: string, itemKey: string, path: string) =>
    ['deploy', 'wordpress', 'project', projectId, 'remote-file', itemKey, path] as const,
  /** Whether a Cloudflare token is saved, and what its last check found. */
  /** The mail servers this computer is connected to (E161). What is on them has a cache of its own. */
  mailServers: ['mail', 'servers'] as const,
  mailCanInstall: ['mail', 'canInstall'] as const,
  cloudflareStatus: ['cloudflare', 'status'] as const,
  /** Prefix of everything read with the Cloudflare token, dropped when the token changes. */
  cloudflareData: ['cloudflare', 'data'] as const,
  cloudflareZones: ['cloudflare', 'data', 'zones'] as const,
  cloudflareAccountZones: (accountId: string) =>
    ['cloudflare', 'data', 'zones', accountId] as const,
  /** The Cloudflare accounts one connected account's token can add a domain to. */
  cloudflareAccountChoices: (accountId: string) =>
    ['cloudflare', 'data', 'accountChoices', accountId] as const,
  cloudflareRecords: (zoneId: string) => ['cloudflare', 'data', 'records', zoneId] as const,
  cloudflareSettings: (zoneId: string) => ['cloudflare', 'data', 'settings', zoneId] as const,
  cloudflareBots: (zoneId: string) => ['cloudflare', 'data', 'bots', zoneId] as const,
  cloudflareCustomRules: (zoneId: string) => ['cloudflare', 'data', 'customRules', zoneId] as const,
  cloudflareAccessRules: (zoneId: string) => ['cloudflare', 'data', 'accessRules', zoneId] as const,
  /** Turnstile widgets live in the Cloudflare account, so zones of one account share the list. */
  cloudflareTurnstile: (cloudflareAccountId: string) =>
    ['cloudflare', 'data', 'turnstile', cloudflareAccountId] as const,
  /** Apart from the list, so refreshing the list never reads a secret again. */
  cloudflareTurnstileSecret: (cloudflareAccountId: string, sitekey: string) =>
    ['cloudflare', 'data', 'turnstileSecret', cloudflareAccountId, sitekey] as const,
  /** The Google sign-ins of the reCAPTCHA page (E40), never their tokens. */
  recaptchaStatus: ['recaptcha', 'status'] as const,
  /** Prefix of everything read with a Google sign-in, dropped when the sign-ins change. */
  recaptchaData: ['recaptcha', 'data'] as const,
  recaptchaProjects: (accountId: string) => ['recaptcha', 'data', accountId, 'projects'] as const,
  recaptchaKeys: (accountId: string, projectId: string) =>
    ['recaptcha', 'data', accountId, projectId, 'keys'] as const,
  recaptchaUsage: (accountId: string, projectId: string) =>
    ['recaptcha', 'data', accountId, projectId, 'usage'] as const,
  recaptchaSecret: (accountId: string, projectId: string, keyId: string) =>
    ['recaptcha', 'data', accountId, projectId, 'secret', keyId] as const,
  /** A server's Cloudflare origin lock, as its core reports it (E14). */
  cloudflareOriginLock: (serverId: string) =>
    ['deploy', 'cloudflare', serverId, 'origin-lock'] as const,
  /** The Cloudflare Tunnel on a server (E95). */
  cloudflareTunnel: (serverId: string) => ['deploy', 'cloudflare', serverId, 'tunnel'] as const,
  /** How secure access stands on a server, and what turning it on would do (E186). */
  secureAccess: (serverId: string) => ['deploy', 'cloudflare', serverId, 'secure-access'] as const,
  /** The run that turns secure access on or off, going on or the last one. */
  secureAccessRun: (serverId: string) =>
    ['deploy', 'cloudflare', serverId, 'secure-access-run'] as const,
  /** Whether a name in a zone is free for the server. */
  secureAccessName: (serverId: string, zoneId: string, label: string) =>
    ['deploy', 'cloudflare', serverId, 'secure-access-name', zoneId, label] as const,
  /** The email code gate on each name of a zone (E96). */
  cloudflareEmailGate: (zoneId: string) => ['cloudflare', 'emailGate', zoneId] as const,
  /** The zones a server holds a DNS token for (never the tokens). */
  cloudflareDnsTokens: (serverId: string) =>
    ['deploy', 'cloudflare', serverId, 'dns-tokens'] as const,
  /** Every running shell with its process tree's CPU and memory, for the Running CLIs modal. */
  terminalUsage: ['terminal-usage'] as const,
  /** Usage and listening ports of the project runs' terminals, for the status bar. */
  terminalRunStatus: (sessionIds: readonly string[]) =>
    ['terminal-run-status', ...sessionIds] as const,
  vaultStatus: ['vault', 'status'] as const,
  /** Prefix of everything decrypted from the vault, removed as a whole when it locks. */
  vaultData: ['vault', 'data'] as const,
  vaultEntries: ['vault', 'data', 'entries'] as const,
  vaultEntry: (id: string) => ['vault', 'data', 'entry', id] as const,
  vaultCategories: ['vault', 'data', 'categories'] as const,
  /** Prefix of everything the Health page reads (E22). */
  health: ['health'] as const,
  /** Every target with no project, one project's otherwise. The bare key is the prefix of both. */
  healthList: (projectId?: string) =>
    projectId ? (['health', 'list', projectId] as const) : (['health', 'list'] as const),
  /** One target's detail panel: last report, incidents and samples. */
  healthTarget: (id: string) => ['health', 'target', id] as const,
  /** Where a monitor may run (E56), for a saved monitor or a draft's project and address. */
  healthCloudPlan: (key: string) => ['health', 'cloudPlan', key] as const,
  /** Monitors Runova Cloud checks that have no entry on this computer. */
  healthCloudMissing: (projectId?: string) =>
    ['health', 'cloudMissing', projectId ?? 'all'] as const,
  /** Relay (E26): a project's task board, one task's details, and its relays. */
  relayBoard: (projectId: string) => ['relay', 'board', projectId] as const,
  relayTask: (projectId: string, taskId: string) => ['relay', 'task', projectId, taskId] as const,
  relayRuns: (projectId: string) => ['relay', 'runs', projectId] as const,
  /** E122: PLAN.md and the records, the workarounds that can go, and a task's journal. */
  relayPlanPack: (projectId: string) => ['relay', 'planPack', projectId] as const,
  relayRevisits: (projectId: string) => ['relay', 'revisits', projectId] as const,
  relayJournal: (projectId: string, taskId: string) =>
    ['relay', 'journal', projectId, taskId] as const,
  /** The orchestrator (E150): live runs, the teams, what a project chose, and the log. */
  orchestrator: ['orchestrator'] as const,
  orchestratorRuns: ['orchestrator', 'runs'] as const,
  orchestratorHistory: ['orchestrator', 'history'] as const,
  orchestratorTeams: ['orchestrator', 'teams'] as const,
  orchestratorSettings: (projectId: string) => ['orchestrator', 'settings', projectId] as const,
  orchestratorPreparation: (projectId: string) => ['orchestrator', 'prepare', projectId] as const,
  orchestratorLog: (runId: string) => ['orchestrator', 'log', runId] as const,
  orchestratorFeed: (runId: string) => ['orchestrator', 'feed', runId] as const,
  orchestratorPeople: (projectId: string | null) => ['orchestrator', 'people', projectId] as const,
  orchestratorSearch: (query: object) => ['orchestrator', 'search', query] as const,
  orchestratorTask: (projectId: string, taskId: string) =>
    ['orchestrator', 'task', projectId, taskId] as const,
  /** Prefix of everything the Errors tab reads (E24). */
  errorTracking: ['error-tracking'] as const,
  errorConnections: ['error-tracking', 'connections'] as const,
  /** Every link with no project, one project's otherwise. */
  errorLinks: (projectId?: string) =>
    projectId
      ? (['error-tracking', 'links', projectId] as const)
      : (['error-tracking', 'links'] as const),
  errorRemoteProjects: (connectionId: string) =>
    ['error-tracking', 'remote-projects', connectionId] as const,
  /** The teams a new Sentry project can go under, and one provider project's client keys. */
  errorTeams: (connectionId: string) => ['error-tracking', 'teams', connectionId] as const,
  errorProjectKeys: (connectionId: string, remoteSlug: string) =>
    ['error-tracking', 'keys', connectionId, remoteSlug] as const,
  errorEnvironments: (projectId?: string) =>
    ['error-tracking', 'environments', projectId ?? 'all'] as const,
  /** The issue list; the query object is part of the key. */
  errorIssues: (query: unknown) => ['error-tracking', 'issues', query] as const,
  errorIssue: (connectionId: string, issueId: string) =>
    ['error-tracking', 'issue', connectionId, issueId] as const,
};

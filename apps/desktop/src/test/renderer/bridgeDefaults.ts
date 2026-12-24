/**
 * What the fake bridge answers for the calls pages make in the background (the sidebar, status
 * bar and settings cards all fetch on mount), so a test that only stubs what it is about still
 * renders those parts the way a fresh install would. Without these the calls resolve to
 * undefined, React Query rejects that, and every render logs "Query data cannot be undefined".
 *
 * Each answer is the "nothing here yet" state: no projects, no tools found, nothing installed.
 * A test's own answers replace these.
 */

import { DEFAULT_SETTINGS } from '@shared/defaultSettings';
import { EMPTY_FILE_SEND_STATE } from '@shared/fileSend';

type RunovaApi = Window['runova'];

/** What calling a dotted path on the real bridge resolves to. */
type Answer<T, P extends string> = P extends `${infer Head}.${infer Rest}`
  ? Head extends keyof T
    ? Answer<T[Head], Rest>
    : never
  : P extends keyof T
    ? T[P] extends (...args: never[]) => infer R
      ? Awaited<R>
      : never
    : never;

/**
 * The bridge hands back a non-object answer as a plain property (that is how `platform` works),
 * so anything that is not an object has to be written as the call itself.
 */
type Default<A> = [A] extends [object] ? A : () => Promise<A>;

/** Checks every path against the real bridge, so a renamed call or a changed shape fails tsc. */
function defaults<M>(
  map: { [P in keyof M]: P extends string ? Default<Answer<RunovaApi, P>> : never },
) {
  return map as Record<string, unknown>;
}

/** A fresh copy per bridge, so one test changing an answer cannot reach the next. */
export function bridgeDefaults(): Record<string, unknown> {
  const androidSdk = {
    status: 'missing',
    root: null,
    source: null,
    checked: [],
    tools: { adb: false, emulator: false, avdmanager: false, sdkmanager: false },
    adbVersion: null,
  } as const;
  const noGithubCli = { ok: false, cliAvailable: false, authenticated: false } as const;

  return defaults({
    'settings.get': structuredClone(DEFAULT_SETTINGS),
    'app.getVersion': async () => '0.0.0',
    'account.status': { state: 'signed-out', deviceId: 'test-device' },
    'account.encryption': { entitled: false, planName: 'Free', items: [] },
    'rdp.listServers': [],
    'fileSend.getState': structuredClone(EMPTY_FILE_SEND_STATE),
    'deploy.listServers': [],
    'orchestrator.runs': [],
    'orchestrator.tabs': [],
    'orchestrator.history': [],
    'orchestrator.teams': [],
    'security.getConfig': {},
    'docker.list': [],
    'aiAccess.listTools': [],
    'aiAccess.activity': [],
    'devSetup.environment': { os: 'win32', arch: 'x64', packageManagers: ['winget'] },
    'devSetup.detect': { state: 'absent' },
    'studioPictures.windows': [],
    'studioPictures.view': {
      app: {
        project: null,
        runCommandId: null,
        url: null,
        status: 'stopped',
        startedByStudio: false,
        error: null,
        output: [],
      },
      job: null,
      engine: 'openai',
      engineReady: false,
      engineLabel: null,
      folder: '',
    },
    'appNotifications.list': [],
    'appNotifications.unreadCount': async () => 0,
    'dependencyAlerts.summary': {
      signedIn: false,
      enabled: false,
      projectsWithAlerts: 0,
      total: 0,
      byProject: {},
    },
    'projects.list': [],
    'projectDrafts.listByProject': [],
    'scheduledTasks.listByProject': [],
    'worktrees.list': [],
    'git.stashList': [],
    'git.githubAccount': { cliAvailable: false, authenticated: false, login: null, owners: [] },
    'git.githubAvatar': async () => null,
    'cli.detectAll': [],
    'tools.detectAll': [],
    'ssh.listServers': [],
    'ssh.vaultStatus': { hasPasskey: false, unlocked: false },
    'remote.listSavedServers': [],
    'remote.listPairedDevices': [],
    'skills.listRepositories': [],
    'skills.checkForUpdates': [],
    'mcp.listRepositories': [],
    'skills.listInstalled': [],
    'skills.listOnDiskSkills': [],
    'skills.listFavorites': [],
    'skills.latestAuditPerSkill': [],
    'mcp.listInstalled': [],
    'blueprints.listPresets': [],
    'security.latest': async () => null,
    'security.codeqlStatus': {
      installed: false,
      path: null,
      version: null,
      onPath: false,
      installDir: '',
      progress: null,
    },
    'usage.list': [],
    'promptHistory.list': [],
    'pipelines.runners': { ok: true, runners: [], waiting: [], hiddenOrgs: [] },
    'pipelines.githubSpend': { ...noGithubCli, error: 'GitHub CLI (gh) is not installed.' },
    'pipelines.dashboardActivity': {
      ...noGithubCli,
      days: [],
      runs: [],
      weekPassed: 0,
      weekFailed: 0,
      runningCount: 0,
      repoCount: 0,
    },
    'git.githubActivity': { ...noGithubCli, login: null, yearCount: 0, days: [] },
    'gitlab.list': [],
    'gitlab.whereIs': { kind: 'none' },
    'gitlab.projectHost': { forge: null },
    'gitlab.onChanged': () => () => undefined,
    'github.notifications': { ...noGithubCli, notifications: [] },
    'git.githubNotifications': { ...noGithubCli, notifications: [] },
    'github.overview': { ...noGithubCli, onGithub: true },
    'github.pullRequests': { ...noGithubCli, onGithub: true },
    'github.issues': { ...noGithubCli, onGithub: true },
    'github.releases': { ...noGithubCli, onGithub: true },
    'github.release': { ...noGithubCli, onGithub: true },
    'github.createIssue': { ok: false, error: 'GitHub CLI (gh) is not installed.' },
    'github.setIssueState': { ok: false, error: 'GitHub CLI (gh) is not installed.' },
    'android.sdk': { ...androidSdk, checked: [] },
    'android.refresh': {
      sdk: { ...androidSdk, checked: [] },
      emulators: [],
      physical: [],
      broken: [],
    },
    'android.availableSystemImages': { images: [], error: null },
    'grammar.check': { issues: [], language: '', source: 'online', truncatedAt: null },
    'grammar.localStatus': {
      toolsDir: '',
      installPath: null,
      version: null,
      javaVersion: null,
      javaMajor: null,
      serverState: 'stopped',
      port: 8081,
      error: null,
    },
    'help.status': { chunks: 0, embedded: 0, backend: 'js', embedder: null },
    'help.embeddingModels': [],
    'ai.listOllamaModels': [],
    'proxy.status': { mode: 'direct', effectiveServer: null, systemServer: null },
    'vault.status': {
      state: 'uninitialized',
      retryAfterMs: 0,
      autoLockMinutes: 15,
      clipboardClearSeconds: 30,
    },
    'vault.listCategories': [],
    'pet.getSnooze': { until: null },
    'pet.customDataUrls': {},
    'deploy.coreRelease': async () => null,
    // The App Store with only the releases it shipped with, as when the registries are not read.
    'deployAppStore.releases': { data: null, checkedAtUnixMs: null, error: null },
    'studio.settings': {
      defaultRoot: '',
      defaultRootIsCustom: false,
      standaloneRoot: '',
      cacheDir: '',
      cacheCapGb: 10,
      autoResumeRenders: true,
      hwEncode: false,
      pictureEngine: 'openai',
      pictureQuality: 'medium',
      captureScale: 2,
    },
    'studio.checkRoot': { ok: true, resolved: '', problems: [] },
    'studioRender.jobs': [],
    'studioAi.generations': [],
    'studioAudio.engines': [],
    'studioAi.recipes': [],
    'studio.list': [],
    'studioRender.tools': {
      ffmpeg: { found: false, version: null },
      ffprobe: { found: false },
      codecs: { h264: 'ffmpeg not found', h265: 'ffmpeg not found', vp9: 'ffmpeg not found' },
    },
    'docker.availability': async () => false,
    'resourceActivity.snapshot': {
      generatedAt: 0,
      watchingSince: 0,
      idleMinutes: 20,
      docker: 'unavailable',
      emulators: 'unavailable',
      resources: [],
      history: [],
    },
    'news.list': { items: [], page: 1, totalPages: 1, total: 0, stale: false, checkedAt: null },
    'fs.listDirectory': [],
    'projects.listClaudeHooks': [],
    'environments.list': [],
    'security.activeScan': async () => null,
    'security.history': [],
    'security.preflight': [],
    'securityAudit.status': {
      installed: false,
      locations: [],
      node: { found: true, version: 'v22.20.0', meetsMinimum: true },
      runsRoot: '/home/test/security-audit-skill/project',
      runsRootIsDefault: true,
      runsRootInsideProject: false,
    },
    'securityAudit.listRuns': [],
    'securityAudit.pickRunsRoot': async () => null,
    'pipelines.runAnnotations': {
      ok: true,
      annotations: [],
      counts: { failure: 0, warning: 0, notice: 0 },
    },
    'pipelines.jobLog': { ok: true, steps: [] },
    // No earlier passing runs, so the pipeline views show no estimates unless a test gives some.
    'pipelines.runEstimates': { ok: true, estimates: { runs: 0, run: null, jobs: {} } },
    'ciAutoFix.list': [],
    'deploySystem.services': [],
    'deployRegistry.plan': { sendSignIns: false, entries: [] },
    'cloudflare.botSettings': {
      aiBots: 'disabled',
      aiLabyrinth: false,
      preferenceSync: false,
      fightMode: false,
    },
    'cloudflareServer.dnsTokens': [],
    'cloudflareServer.originLock': {
      enabled: false,
      authenticatedOriginPulls: false,
      state: 'off',
      ports: [],
      missingRules: [],
      openRules: [],
      staleRules: [],
      warnings: [],
    },
    'cloudflareEmailGate.find': async () => null,
    'secureAccess.plan': {
      state: 'off',
      cloudflare: 'no-account',
      zones: [],
      suggestedLabel: '',
      sshWay: 'closed',
      risks: [],
      canCloseSsh: true,
      problem: null,
      now: null,
      run: null,
    },
    'secureAccess.status': async () => null,
    'cloudflareTunnel.status': {
      watchesCoreDomain: true,
      enabled: false,
      state: 'off',
      sshMode: 'open',
      webPorts: [80, 443],
      sshPorts: [22],
      openRules: [],
      warnings: [],
      connections: 0,
      cloudflaredInstalled: false,
      breakGlassEnabled: false,
      breakGlassDelayMinutes: 30,
      breakGlassOpen: false,
    },
  });
}

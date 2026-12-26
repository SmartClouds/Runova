export const IPC = {
  app: {
    getVersion: 'app:getVersion',
    checkForUpdates: 'app:checkForUpdates',
    downloadUpdate: 'app:downloadUpdate',
    pauseDownload: 'app:pauseDownload',
    quitAndInstall: 'app:quitAndInstall',
    onUpdateStatus: 'app:onUpdateStatus',
    relaunch: 'app:relaunch',
    /** main -> the app window: show this route (a deep link from the pet or a tray click). */
    onNavigate: 'app:navigate',
    /** The renderer collecting a route that arrived while the window was still loading. */
    pendingNavigate: 'app:pendingNavigate',
    /** The app window reporting the page it is on, so the next launch can open there. */
    setLastRoute: 'app:setLastRoute',
    /** main -> the app window: sessions are still open, ask before closing the app. */
    onConfirmQuit: 'app:confirmQuit',
    /** The renderer's answer to onConfirmQuit. */
    answerQuit: 'app:answerQuit',
    /** The app window saying its first page has loaded, so the splash can hand over. */
    rendererReady: 'app:rendererReady',
  },
  backup: {
    export: 'backup:export',
    open: 'backup:open',
    restore: 'backup:restore',
  },
  blueprints: {
    get: 'blueprints:get',
    updateSection: 'blueprints:updateSection',
    setFinalPrompt: 'blueprints:setFinalPrompt',
    setDocsFolder: 'blueprints:setDocsFolder',
    setConfirmBeforeWriting: 'blueprints:setConfirmBeforeWriting',
    // (projectId, { enabled, budgetTokens }) -> ProjectBlueprint: the Relay task split (E26)
    setRelay: 'blueprints:setRelay',
    pickAttachments: 'blueprints:pickAttachments',
    addAttachment: 'blueprints:addAttachment',
    renameAttachment: 'blueprints:renameAttachment',
    removeAttachment: 'blueprints:removeAttachment',
    attachmentPath: 'blueprints:attachmentPath',
    listRevisions: 'blueprints:listRevisions',
    agentFileTarget: 'blueprints:agentFileTarget',
    syncAgentFile: 'blueprints:syncAgentFile',
    listPresets: 'blueprints:listPresets',
    savePreset: 'blueprints:savePreset',
    deletePreset: 'blueprints:deletePreset',
  },
  cli: {
    detectAll: 'cli:detectAll',
    getInstallCommand: 'cli:getInstallCommand',
    checkForUpdate: 'cli:checkForUpdate',
    getUpdateCommand: 'cli:getUpdateCommand',
    getReinstallCommand: 'cli:getReinstallCommand',
    checkCommandPrerequisite: 'cli:checkCommandPrerequisite',
  },
  terminal: {
    create: 'terminal:create',
    write: 'terminal:write',
    resize: 'terminal:resize',
    kill: 'terminal:kill',
    usage: 'terminal:usage',
    runStatus: 'terminal:runStatus',
    pause: 'terminal:pause',
    resume: 'terminal:resume',
    onData: 'terminal:onData',
    onExit: 'terminal:onExit',
    onPauseChange: 'terminal:onPauseChange',
  },
  ssh: {
    listServers: 'ssh:listServers',
    saveServer: 'ssh:saveServer',
    removeServer: 'ssh:removeServer',
    reorderServers: 'ssh:reorderServers',
    pickPrivateKeyFile: 'ssh:pickPrivateKeyFile',
    vaultStatus: 'ssh:vaultStatus',
    unlockVault: 'ssh:unlockVault',
    setPasskey: 'ssh:setPasskey',
    create: 'ssh:create',
    write: 'ssh:write',
    resize: 'ssh:resize',
    kill: 'ssh:kill',
    // (serverId) -> SshHostKeyStatus: the stored key and the one the server presents now
    hostKeyStatus: 'ssh:hostKeyStatus',
    // (serverId, fingerprint): trusts the presented key, provided it is still that fingerprint
    trustHostKey: 'ssh:trustHostKey',
    // (serverId) -> SshConversationsResult: every supported CLI conversation on the server
    conversations: 'ssh:conversations',
    // (sessionId) -> boolean: types the server's saved login password into the shell
    typePassword: 'ssh:typePassword',
    onData: 'ssh:onData',
    onExit: 'ssh:onExit',
    // SshPasswordPromptPayload: the output now ends (or no longer ends) on a password prompt
    onPasswordPrompt: 'ssh:onPasswordPrompt',
  },
  /**
   * The SFTP file manager for saved SSH servers (E25). Types are in shared/sftpTypes.ts and the
   * renderer side is `SftpBridge`. Failures carry `[files:code]` or `[ssh:code]` tags.
   */
  sftp: {
    // (serverId) -> SftpSessionInfo; the same window and server get the session they already have
    open: 'sftp:open',
    // (sessionId) -> void; cancels its transfers and releases its connections
    close: 'sftp:close',
    // (sessionId, path: absolute, `~` or relative to home) -> SftpListing<SftpRemoteEntry>
    list: 'sftp:list',
    // (sessionId, path) -> SftpRemoteEntry | null
    stat: 'sftp:stat',
    // (sessionId, parentDir, name) -> string, the new folder's path
    mkdir: 'sftp:mkdir',
    // (sessionId, path, newName) -> string, the new path
    rename: 'sftp:rename',
    // (sessionId, paths) -> { batchId }; recursive, links are removed and never followed
    remove: 'sftp:remove',
    // (sessionId, SftpChmodInput) -> { batchId }
    chmod: 'sftp:chmod',
    // (sessionId, SftpUploadInput) -> { batchId }
    upload: 'sftp:upload',
    // (sessionId, SftpDownloadInput) -> { batchId }; localDir must be a folder the local pane listed
    download: 'sftp:download',
    // (sessionId, conflictId, SftpConflictDecision) -> void
    resolveConflict: 'sftp:resolveConflict',
    // (sessionId, SftpTarget?) -> void; no target means everything
    cancel: 'sftp:cancel',
    // (sessionId, SftpTarget?) -> void; failed and cancelled items go back in the queue
    retry: 'sftp:retry',
    // (sessionId) -> void; drops the batches that are over
    clearFinished: 'sftp:clearFinished',
    // (sessionId) -> SftpQueueSnapshot, for a page that comes back after a reload
    queue: 'sftp:queue',
    // (sessionId, path) -> SftpTextFile
    readText: 'sftp:readText',
    // (sessionId, SftpWriteTextInput) -> SftpRemoteEntry
    writeText: 'sftp:writeText',
    // () -> SftpLocalPlace[]
    localPlaces: 'sftp:localPlaces',
    // (path) -> SftpListing<SftpLocalEntry>; the folder becomes one the local pane may write to
    localList: 'sftp:localList',
    // (parentDir, name) -> string, the new folder's path
    localMkdir: 'sftp:localMkdir',
    // (path, newName) -> string, the new path
    localRename: 'sftp:localRename',
    // (paths, { permanent }) -> void; to the Trash unless permanent
    localDelete: 'sftp:localDelete',
    /** main -> the owner window: SftpQueueSnapshot, coalesced to about one per 100 ms. */
    onQueue: 'sftp:onQueue',
    /** main -> the owner window: SftpBatchFinished, so the pane it changed can refresh. */
    onBatchFinished: 'sftp:onBatchFinished',
    /** main -> the owner window: SftpSessionClosed. */
    onSessionClosed: 'sftp:onSessionClosed',
    /** main -> the main window: SftpSessionInfo of a session handed to it by a closing pop-out. */
    onSessionAdopted: 'sftp:onSessionAdopted',
    // The file manager in a window of its own. One window per session; the pop-out is another
    // view of the same session, not a second one.
    // (sessionId) -> void; main window only. Opens the session's window, or focuses it when open
    popOut: 'sftp:popOut',
    // (SftpWindowAction) -> void; from the pop-out itself, acts on the sender's window only.
    // One channel with an action, unlike rdpWindow's one per control: the pop-out has no full
    // screen, so three near-empty handlers would buy nothing.
    windowControl: 'sftp:windowControl',
    // () -> SftpWindowState; the sender's pop-out, for the title bar's Maximize or Restore glyph
    windowState: 'sftp:windowState',
    /** main -> the pop-out: SftpWindowState, whenever it is maximized or restored. */
    onWindowState: 'sftp:onWindowState',
    // () -> void; from the pop-out. Main focuses the main window, sends it to the server's page
    // through focusMainWindow(`/ssh-files/<serverId>`) (the app.onNavigate route AppShell
    // follows), then closes the pop-out. No sftp event of its own is needed for that.
    backToMain: 'sftp:backToMain',
  },
  environments: {
    list: 'environments:list',
    save: 'environments:save',
    remove: 'environments:remove',
    reorder: 'environments:reorder',
    saveFile: 'environments:saveFile',
    removeFile: 'environments:removeFile',
    readFile: 'environments:readFile',
    copyFile: 'environments:copyFile',
    fileHistory: 'environments:fileHistory',
    readFileVersion: 'environments:readFileVersion',
    restoreFileVersion: 'environments:restoreFileVersion',
    saveCredential: 'environments:saveCredential',
    removeCredential: 'environments:removeCredential',
    revealCredential: 'environments:revealCredential',
    copyCredentialSecret: 'environments:copyCredentialSecret',
    scanFolder: 'environments:scanFolder',
    importFromFolder: 'environments:importFromFolder',
    writeToFolder: 'environments:writeToFolder',
    // (projectId) -> string | null; a file picked inside the project folder, relative to it
    pickLinkFile: 'environments:pickLinkFile',
    // (environmentId, fileId, path) -> EnvLinkPreview; what linking that file would do
    inspectLinkFile: 'environments:inspectLinkFile',
    // (LinkEnvFileInput) -> ProjectEnvironment; the saved copy takes the file's contents and follows it
    linkFile: 'environments:linkFile',
    // (environmentId, fileId) -> ProjectEnvironment
    unlinkFile: 'environments:unlinkFile',
    // (environmentId) -> AddOtherFilesResult | null; picks files with a dialog, null when cancelled
    addOtherFiles: 'environments:addOtherFiles',
    // (environmentId, paths) -> AddOtherFilesResult; files dropped on the tab
    addOtherFilePaths: 'environments:addOtherFilePaths',
    // (environmentId, fileId) -> ProjectEnvironment | null; new contents from a dialog
    replaceOtherFile: 'environments:replaceOtherFile',
    // (environmentId, fileId) -> OtherFileCopyResult | null; writes a copy where a dialog says
    saveOtherFileCopy: 'environments:saveOtherFileCopy',
    removeOtherFile: 'environments:removeOtherFile',
    /** main -> renderer: { projectId }, after a linked file changed a project's environments. */
    onChanged: 'environments:onChanged',
  },
  vault: {
    status: 'vault:status',
    create: 'vault:create',
    unlock: 'vault:unlock',
    lock: 'vault:lock',
    changePassword: 'vault:changePassword',
    reset: 'vault:reset',
    list: 'vault:list',
    getForEdit: 'vault:getForEdit',
    reveal: 'vault:reveal',
    copy: 'vault:copy',
    otpCode: 'vault:otpCode',
    copyOtpCode: 'vault:copyOtpCode',
    otpNext: 'vault:otpNext',
    save: 'vault:save',
    remove: 'vault:remove',
    patch: 'vault:patch',
    duplicate: 'vault:duplicate',
    touch: 'vault:touch',
    importOpen: 'vault:importOpen',
    importPreview: 'vault:importPreview',
    importCommit: 'vault:importCommit',
    importCancel: 'vault:importCancel',
    exportCsv: 'vault:exportCsv',
    fetchIcon: 'vault:fetchIcon',
    listCategories: 'vault:listCategories',
    saveCategory: 'vault:saveCategory',
    deleteCategory: 'vault:deleteCategory',
    reorderCategories: 'vault:reorderCategories',
    moveEntries: 'vault:moveEntries',
    openLogin: 'vault:openLogin',
    fillGuest: 'vault:fillGuest',
    // main -> renderer
    onStateChanged: 'vault:onStateChanged',
    onEntriesChanged: 'vault:onEntriesChanged',
    onClipboardSettled: 'vault:onClipboardSettled',
    onLoginFilled: 'vault:onLoginFilled',
  },
  rdp: {
    listServers: 'rdp:listServers',
    saveServer: 'rdp:saveServer',
    removeServer: 'rdp:removeServer',
    reorderServers: 'rdp:reorderServers',
    openSession: 'rdp:openSession',
    getTicket: 'rdp:getTicket',
    respondCertificate: 'rdp:respondCertificate',
    checkCertificate: 'rdp:checkCertificate',
    trustCertificate: 'rdp:trustCertificate',
    forgetCertificate: 'rdp:forgetCertificate',
    readClipboardFiles: 'rdp:readClipboardFiles',
    readClipboardFile: 'rdp:readClipboardFile',
    beginDownload: 'rdp:beginDownload',
    prepareDownloadEntry: 'rdp:prepareDownloadEntry',
    writeDownloadChunk: 'rdp:writeDownloadChunk',
    finishDownloadFile: 'rdp:finishDownloadFile',
    openDownloadFolder: 'rdp:openDownloadFolder',
    beginStaging: 'rdp:beginStaging',
    finishStaging: 'rdp:finishStaging',
    getLinkStats: 'rdp:getLinkStats',
    onCertificatePrompt: 'rdp:onCertificatePrompt',
    onProxyError: 'rdp:onProxyError',
  },
  rdpWindow: {
    minimize: 'rdpWindow:minimize',
    maximizeToggle: 'rdpWindow:maximizeToggle',
    fullscreenToggle: 'rdpWindow:fullscreenToggle',
    close: 'rdpWindow:close',
    getState: 'rdpWindow:getState',
    onStateChange: 'rdpWindow:onStateChange',
  },
  sshAgent: {
    start: 'sshAgent:start',
    approveCommand: 'sshAgent:approveCommand',
    skipCommand: 'sshAgent:skipCommand',
    answerNeedsInput: 'sshAgent:answerNeedsInput',
    sendMessage: 'sshAgent:sendMessage',
    answerPassword: 'sshAgent:answerPassword',
    stop: 'sshAgent:stop',
    continue: 'sshAgent:continue',
    history: 'sshAgent:history',
    serverHistory: 'sshAgent:serverHistory',
    clearServerHistory: 'sshAgent:clearServerHistory',
    notifyWaiting: 'sshAgent:notifyWaiting',
    /** (InstallRunnerInput) -> void: the AI installs a self-hosted runner in a new tab (E103). */
    installRunner: 'sshAgent:installRunner',
    // main -> renderer: the task's status changed (thinking, proposed a command, running it, ...)
    onProgress: 'sshAgent:onProgress',
  },
  rdpAgent: {
    start: 'rdpAgent:start',
    approveAction: 'rdpAgent:approveAction',
    skipAction: 'rdpAgent:skipAction',
    answerNeedsInput: 'rdpAgent:answerNeedsInput',
    sendMessage: 'rdpAgent:sendMessage',
    stop: 'rdpAgent:stop',
    continue: 'rdpAgent:continue',
    history: 'rdpAgent:history',
    notifyWaiting: 'rdpAgent:notifyWaiting',
    // Remote Desktop window -> main: the answer to an onRequest (a screenshot, or input applied)
    respond: 'rdpAgent:respond',
    // main -> Remote Desktop window: capture the screen, or apply mouse and keyboard input
    onRequest: 'rdpAgent:onRequest',
    // main -> Remote Desktop window: the task's status changed (thinking, proposed an action, ...)
    onProgress: 'rdpAgent:onProgress',
  },
  /** AI access (E46): Runova's own MCP server for AI agents, its approvals and its activity. */
  aiAccess: {
    listTools: 'aiAccess:listTools',
    pendingApprovals: 'aiAccess:pendingApprovals',
    decide: 'aiAccess:decide',
    activity: 'aiAccess:activity',
    clearActivity: 'aiAccess:clearActivity',
    externalStatus: 'aiAccess:externalStatus',
    connectExternal: 'aiAccess:connectExternal',
    disconnectExternal: 'aiAccess:disconnectExternal',
    configSnippet: 'aiAccess:configSnippet',
    launchArgs: 'aiAccess:launchArgs',
    /** Main tells every window the approvals waiting on the user changed. */
    onApprovalsChanged: 'aiAccess:onApprovalsChanged',
    /** Main tells every window an agent call was recorded. */
    onActivity: 'aiAccess:onActivity',
    /** Main tells every window an agent changed something, so the screens showing it refetch. */
    onDataChanged: 'aiAccess:onDataChanged',
  },
  runProposals: {
    list: 'runProposals:list',
    decide: 'runProposals:decide',
    getEnabled: 'runProposals:getEnabled',
    setEnabled: 'runProposals:setEnabled',
    startGuided: 'runProposals:startGuided',
    /** Main tells every window the pending run command suggestions changed. */
    onChanged: 'runProposals:onChanged',
  },
  projects: {
    list: 'projects:list',
    create: 'projects:create',
    update: 'projects:update',
    delete: 'projects:delete',
    reorder: 'projects:reorder',
    setPinned: 'projects:setPinned',
    setArchived: 'projects:setArchived',
    bootstrap: 'projects:bootstrap',
    bootstrapPlan: 'projects:bootstrapPlan',
    pickFolder: 'projects:pickFolder',
    pickIcon: 'projects:pickIcon',
    normalizeIcon: 'projects:normalizeIcon',
    fetchFavicon: 'projects:fetchFavicon',
    updateNotifications: 'projects:updateNotifications',
    listClaudeHooks: 'projects:listClaudeHooks',
    updateClaudeHook: 'projects:updateClaudeHook',
    deleteClaudeHook: 'projects:deleteClaudeHook',
  },
  notifications: {
    sendTest: 'notifications:sendTest',
    /** Shows a message on the desktop companion, the way the pet hook does. */
    sendPetTest: 'notifications:sendPetTest',
    detectChatId: 'notifications:detectChatId',
    onConfirmationForwarded: 'notifications:onConfirmationForwarded',
  },
  skills: {
    listRepositories: 'skills:listRepositories',
    addRepository: 'skills:addRepository',
    removeRepository: 'skills:removeRepository',
    refreshRepository: 'skills:refreshRepository',
    getRepositoryIndex: 'skills:getRepositoryIndex',
    pickLocalRepository: 'skills:pickLocalRepository',
    previewLocalRepository: 'skills:previewLocalRepository',
    install: 'skills:install',
    remove: 'skills:remove',
    listInstalled: 'skills:listInstalled',
    checkForUpdates: 'skills:checkForUpdates',
    searchSkillsSh: 'skills:searchSkillsSh',
    getSkillsShDetail: 'skills:getSkillsShDetail',
    recordSkillsShInstall: 'skills:recordSkillsShInstall',
    checkUiProPrerequisites: 'skills:checkUiProPrerequisites',
    checkUiProUpdate: 'skills:checkUiProUpdate',
    recordUiProInstall: 'skills:recordUiProInstall',
    // Favorites
    listFavorites: 'skills:listFavorites',
    addFavorite: 'skills:addFavorite',
    removeFavorite: 'skills:removeFavorite',
    // Usage
    /** Aggregated Skill invocations read out of the local agent session transcripts. */
    getUsage: 'skills:getUsage',
    /** Same, after throwing away the incremental scan cache and re-reading every transcript. */
    rescanUsage: 'skills:rescanUsage',
    /** Where a used skill's files live, and which projects already have a copy. */
    inspectUsedSkill: 'skills:inspectUsedSkill',
    /** Copies a used skill's folder into other projects' skills dirs. */
    addUsedSkillToProjects: 'skills:addUsedSkillToProjects',
    // Security audit
    runAudit: 'skills:runAudit',
    cancelAudit: 'skills:cancelAudit',
    /** Reports what a pasted folder path or GitHub address holds, before anything is scanned. */
    previewAuditSource: 'skills:previewAuditSource',
    /** Skills sitting in a scope's agent dirs, whether or not Runova installed them. */
    listOnDiskSkills: 'skills:listOnDiskSkills',
    listAudits: 'skills:listAudits',
    latestAuditPerSkill: 'skills:latestAuditPerSkill',
    getAudit: 'skills:getAudit',
    removeAudit: 'skills:removeAudit',
    clearAudits: 'skills:clearAudits',
    // main -> renderer events
    /** A watched local-folder repository changed on disk; payload is the repository id. */
    onRepositoryChanged: 'skills:onRepositoryChanged',
  },
  mcp: {
    listRepositories: 'mcp:listRepositories',
    addRepository: 'mcp:addRepository',
    removeRepository: 'mcp:removeRepository',
    refreshRepository: 'mcp:refreshRepository',
    getRepositoryIndex: 'mcp:getRepositoryIndex',
    pickLocalRepository: 'mcp:pickLocalRepository',
    install: 'mcp:install',
    remove: 'mcp:remove',
    listInstalled: 'mcp:listInstalled',
  },
  fs: {
    readFile: 'fs:readFile',
    readImage: 'fs:readImage',
    writeFile: 'fs:writeFile',
    listDirectory: 'fs:listDirectory',
    writeScratchFile: 'fs:writeScratchFile',
    saveFileAs: 'fs:saveFileAs',
    watchFile: 'fs:watchFile',
    unwatchFile: 'fs:unwatchFile',
    allowDroppedFiles: 'fs:allowDroppedFiles',
    onFileChanged: 'fs:onFileChanged',
  },
  explorer: {
    createFile: 'explorer:createFile',
    createFolder: 'explorer:createFolder',
    rename: 'explorer:rename',
    delete: 'explorer:delete',
    copy: 'explorer:copy',
    move: 'explorer:move',
    pasteExternal: 'explorer:pasteExternal',
    osClipboardPaths: 'explorer:osClipboardPaths',
    revealInOs: 'explorer:revealInOs',
    addToGitignore: 'explorer:addToGitignore',
    untrack: 'explorer:untrack',
    ignoredPaths: 'explorer:ignoredPaths',
    listFiles: 'explorer:listFiles',
  },
  workspaceSearch: {
    text: 'workspaceSearch:text',
    cancel: 'workspaceSearch:cancel',
    symbols: 'workspaceSearch:symbols',
    onTextResults: 'workspaceSearch:textResults',
  },
  settings: {
    get: 'settings:get',
    update: 'settings:update',
  },
  templates: {
    list: 'templates:list',
    save: 'templates:save',
    delete: 'templates:delete',
  },
  activity: {
    list: 'activity:list',
  },
  system: {
    sample: 'system:sample',
    topApps: 'system:topApps',
    killProcess: 'system:killProcess',
  },
  ipGeo: {
    lookup: 'ipGeo:lookup',
  },
  shell: {
    openExternal: 'shell:openExternal',
    openPath: 'shell:openPath',
    openInEditor: 'shell:openInEditor',
  },
  promptHistory: {
    list: 'promptHistory:list',
    search: 'promptHistory:search',
    add: 'promptHistory:add',
    remove: 'promptHistory:remove',
    setTags: 'promptHistory:setTags',
    setProject: 'promptHistory:setProject',
  },
  translate: {
    text: 'translate:text',
    cancel: 'translate:cancel',
  },
  speech: {
    transcribe: 'speech:transcribe',
    cancel: 'speech:cancel',
    getModelState: 'speech:getModelState',
    // main -> renderer: first-run model download progress
    onModelProgress: 'speech:onModelProgress',
  },
  ai: {
    ask: 'ai:ask',
    cancel: 'ai:cancel',
    listOllamaModels: 'ai:listOllamaModels',
    testOllama: 'ai:testOllama',
    listGeminiModels: 'ai:listGeminiModels',
    assessRun: 'ai:assessRun',
    cancelAssessRun: 'ai:cancelAssessRun',
    askCli: 'ai:askCli',
    cancelAskCli: 'ai:cancelAskCli',
  },
  help: {
    ask: 'help:ask',
    cancel: 'help:cancel',
    status: 'help:status',
    reindex: 'help:reindex',
    cancelReindex: 'help:cancelReindex',
    embeddingModels: 'help:embeddingModels',
    onIndexProgress: 'help:onIndexProgress',
  },
  projectDrafts: {
    listByProject: 'projectDrafts:listByProject',
    create: 'projectDrafts:create',
    updateStatus: 'projectDrafts:updateStatus',
    update: 'projectDrafts:update',
    promoteToScheduled: 'projectDrafts:promoteToScheduled',
    remove: 'projectDrafts:remove',
  },
  promptBuildWidget: {
    listWidgets: 'promptBuildWidget:listWidgets',
    getWidget: 'promptBuildWidget:getWidget',
    openWidget: 'promptBuildWidget:openWidget',
    closeWidget: 'promptBuildWidget:closeWidget',
  },
  scheduledTasks: {
    list: 'scheduledTasks:list',
    listByProject: 'scheduledTasks:listByProject',
    createMany: 'scheduledTasks:createMany',
    updateStatus: 'scheduledTasks:updateStatus',
    update: 'scheduledTasks:update',
    markRan: 'scheduledTasks:markRan',
    remove: 'scheduledTasks:remove',
    // main -> renderer: an automatic task is due, open it in a terminal
    onDue: 'scheduledTasks:due',
    // main -> renderer: tasks changed outside the renderer (fired or missed)
    onChanged: 'scheduledTasks:changed',
  },
  spellcheck: {
    // main -> renderer: an editable field was right-clicked, open the writing menu
    onShowMenu: 'spellcheck:showMenu',
    addToDictionary: 'spellcheck:addToDictionary',
    // Cut, copy, paste or select all in the field that has focus. Main runs it on the calling
    // window, so it works on every input type, number and email boxes included.
    runEditCommand: 'spellcheck:runEditCommand',
  },
  splash: {
    // main -> splash window: what startup is busy with right now
    onStatus: 'splash:status',
    // main -> splash window: the app window is up, fade out
    onClose: 'splash:close',
  },
  grammar: {
    check: 'grammar:check',
    /** Where the local LanguageTool lives, whether Java is there, and what the server is doing. */
    localStatus: 'grammar:localStatus',
    startLocal: 'grammar:startLocal',
    stopLocal: 'grammar:stopLocal',
    /** Opens the tools folder in the OS file manager, creating it first if needed. */
    openToolsFolder: 'grammar:openToolsFolder',
    // main -> renderer: the local server changed state (starting, up, failed)
    onLocalStatus: 'grammar:onLocalStatus',
  },
  proxy: {
    /** Where requests are going right now, plus what this machine itself is set to. */
    status: 'proxy:status',
    /** Sends one probe request through a candidate server without saving it. */
    test: 'proxy:test',
  },
  window: {
    minimize: 'window:minimize',
    maximizeToggle: 'window:maximizeToggle',
    close: 'window:close',
    isMaximized: 'window:isMaximized',
    onMaximizedChange: 'window:onMaximizedChange',
    /** Whether the main window is the active window, so the glass chrome can follow it. */
    isFocused: 'window:isFocused',
    onFocusChange: 'window:onFocusChange',
  },
  /** Same shape as `window`, but scoped to the standalone remote session window. */
  remoteSessionWindow: {
    minimize: 'remoteSessionWindow:minimize',
    maximizeToggle: 'remoteSessionWindow:maximizeToggle',
    close: 'remoteSessionWindow:close',
    isMaximized: 'remoteSessionWindow:isMaximized',
    onMaximizedChange: 'remoteSessionWindow:onMaximizedChange',
  },
  /** Runova Anywhere (E61, E62): connecting to any computer by its Runova ID. */
  anywhere: {
    getState: 'anywhere:getState',
    connect: 'anywhere:connect',
    submitPassword: 'anywhere:submitPassword',
    trustNewKey: 'anywhere:trustNewKey',
    disconnect: 'anywhere:disconnect',
    respondIncoming: 'anywhere:respondIncoming',
    endHosted: 'anywhere:endHosted',
    pauseInput: 'anywhere:pauseInput',
    updateSettings: 'anywhere:updateSettings',
    setPassword: 'anywhere:setPassword',
    refresh: 'anywhere:refresh',
    history: 'anywhere:history',
    deleteHistory: 'anywhere:deleteHistory',
    forgetPhone: 'anywhere:forgetPhone',
    setPhoneScopes: 'anywhere:setPhoneScopes',
    forgetRecent: 'anywhere:forgetRecent',
    forgetSavedPassword: 'anywhere:forgetSavedPassword',
    /** Opens the main window on the Anywhere tab, from the request window or the host bar. */
    openApp: 'anywhere:openApp',
    /** macOS: asks for, or opens the settings of, a permission the host still needs (E63). */
    grantPermission: 'anywhere:grantPermission',
    /** The background service for when no one is signed in (E64). */
    enableAgent: 'anywhere:enableAgent',
    disableAgent: 'anywhere:disableAgent',
    // renderer -> main: the WebRTC peer that carries a direct link, in the main window
    linkSignal: 'anywhere:linkSignal',
    linkOpened: 'anywhere:linkOpened',
    linkFrame: 'anywhere:linkFrame',
    linkBuffered: 'anywhere:linkBuffered',
    linkClosed: 'anywhere:linkClosed',
    // main -> renderer
    onState: 'anywhere:onState',
    onLinkStart: 'anywhere:onLinkStart',
    onLinkSignal: 'anywhere:onLinkSignal',
    onLinkFrame: 'anywhere:onLinkFrame',
    onLinkStop: 'anywhere:onLinkStop',
  },
  /** Sending files to your other devices and to teammates (E112). */
  fileSend: {
    getState: 'fileSend:getState',
    stagePaths: 'fileSend:stagePaths',
    pickFiles: 'fileSend:pickFiles',
    pickFolder: 'fileSend:pickFolder',
    unstage: 'fileSend:unstage',
    send: 'fileSend:send',
    cancel: 'fileSend:cancel',
    cancelFile: 'fileSend:cancelFile',
    retry: 'fileSend:retry',
    dismiss: 'fileSend:dismiss',
    clearFinished: 'fileSend:clearFinished',
    respond: 'fileSend:respond',
    /** Another folder for one offer; main keeps it for that offer's answer. */
    chooseFolder: 'fileSend:chooseFolder',
    /** The folder received files go to from now on. */
    chooseSaveFolder: 'fileSend:chooseSaveFolder',
    updateSettings: 'fileSend:updateSettings',
    showInFolder: 'fileSend:showInFolder',
    openFile: 'fileSend:openFile',
    /** Opens the main window on the Send files tab, from the incoming files window. */
    openApp: 'fileSend:openApp',
    // main -> renderer
    onState: 'fileSend:onState',
  },
  remote: {
    getState: 'remote:getState',
    listInterfaces: 'remote:listInterfaces',
    startHost: 'remote:startHost',
    stopHost: 'remote:stopHost',
    generatePairingCode: 'remote:generatePairingCode',
    connect: 'remote:connect',
    /** Same as `connect`, but the resulting session skips capture/WebRTC entirely: file transfer and file-manager browsing only. */
    connectFiles: 'remote:connectFiles',
    disconnect: 'remote:disconnect',
    listSavedServers: 'remote:listSavedServers',
    connectSaved: 'remote:connectSaved',
    connectSavedFiles: 'remote:connectSavedFiles',
    renameSavedServer: 'remote:renameSavedServer',
    removeSavedServer: 'remote:removeSavedServer',
    listPairedDevices: 'remote:listPairedDevices',
    revokePairedDevice: 'remote:revokePairedDevice',
    /** Opens (or focuses) the standalone, resizable session window. */
    openSessionWindow: 'remote:openSessionWindow',
    sendInput: 'remote:sendInput',
    hostTile: 'remote:hostTile',
    setScreenInfo: 'remote:setScreenInfo',
    /** Controller role: reports the video display box's physical-pixel size, debounced on resize. */
    setDisplaySize: 'remote:setDisplaySize',
    sendClipboard: 'remote:sendClipboard',
    sendFile: 'remote:sendFile',
    getFileProgress: 'remote:getFileProgress',
    // Remote file manager: browse/mkdir/delete/rename/upload/download on the peer's filesystem.
    fmRoots: 'remote:fmRoots',
    fmList: 'remote:fmList',
    fmMkdir: 'remote:fmMkdir',
    fmDelete: 'remote:fmDelete',
    fmRename: 'remote:fmRename',
    fmUploadTo: 'remote:fmUploadTo',
    fmDownload: 'remote:fmDownload',
    rtcSignal: 'remote:rtcSignal',
    rtcPeerState: 'remote:rtcPeerState',
    /** Controller role: renderer -> main -> host, WebRTC signaling. */
    clientRtcSignal: 'remote:clientRtcSignal',
    /** Host role: an input event that arrived over the input DataChannel. */
    rtcInput: 'remote:rtcInput',
    /** Host role: renderer asks main to start/stop sampling the OS cursor. */
    setCursorTracking: 'remote:setCursorTracking',
    /** Benchmarking: main-process CPU/memory sample. */
    benchSample: 'remote:benchSample',
    // main -> renderer events
    onState: 'remote:onState',
    onRtcSignal: 'remote:onRtcSignal',
    onRtcPeerGone: 'remote:onRtcPeerGone',
    /** Controller role: WebRTC signaling arriving from the host. */
    onClientRtcSignal: 'remote:onClientRtcSignal',
    /** Host role: sampled OS cursor position, for the cursor DataChannel. */
    onHostCursor: 'remote:onHostCursor',
    onCaptureRefresh: 'remote:onCaptureRefresh',
    onTileDemand: 'remote:onTileDemand',
    onCaptureStart: 'remote:onCaptureStart',
    onCaptureStop: 'remote:onCaptureStop',
    onFrameTile: 'remote:onFrameTile',
    onScreenInfo: 'remote:onScreenInfo',
    /** Host role: a connected peer reported (or updated) its display box size. */
    onPeerDisplaySize: 'remote:onPeerDisplaySize',
    onFileProgress: 'remote:onFileProgress',
    onLog: 'remote:onLog',
  },
  security: {
    preflight: 'security:preflight',
    runScan: 'security:runScan',
    cancelScan: 'security:cancelScan',
    activeScan: 'security:activeScan',
    history: 'security:history',
    getScan: 'security:getScan',
    latest: 'security:latest',
    deleteScan: 'security:deleteScan',
    getConfig: 'security:getConfig',
    setConfig: 'security:setConfig',
    suggestCodeqlLanguage: 'security:suggestCodeqlLanguage',
    codeqlStatus: 'security:codeqlStatus',
    installCodeql: 'security:installCodeql',
    cancelCodeqlInstall: 'security:cancelCodeqlInstall',
    removeCodeql: 'security:removeCodeql',
    openCodeqlFolder: 'security:openCodeqlFolder',
    onCodeqlProgress: 'security:onCodeqlProgress',
    onScanProgress: 'security:onScanProgress',
  },
  /** The AI security audit: Cloudflare's security-audit skill, run by the user's own agent. */
  securityAudit: {
    status: 'securityAudit:status',
    listRuns: 'securityAudit:listRuns',
    getRun: 'securityAudit:getRun',
    prepareRun: 'securityAudit:prepareRun',
    setTriage: 'securityAudit:setTriage',
    openPath: 'securityAudit:openPath',
    pickRunsRoot: 'securityAudit:pickRunsRoot',
    resetRunsRoot: 'securityAudit:resetRunsRoot',
  },
  tools: {
    detectAll: 'tools:detectAll',
    getInstallCommand: 'tools:getInstallCommand',
    checkForUpdate: 'tools:checkForUpdate',
    getUpdateCommand: 'tools:getUpdateCommand',
    getUninstallCommand: 'tools:getUninstallCommand',
    getInteractiveLaunchCommand: 'tools:getInteractiveLaunchCommand',
    getDockerCommand: 'tools:getDockerCommand',
  },
  docker: {
    availability: 'docker:availability',
    list: 'docker:list',
    listForProject: 'docker:listForProject',
    /** What a project still has running, without usage stats, for the prompt after a run stops. */
    runningForProject: 'docker:runningForProject',
    start: 'docker:start',
    stop: 'docker:stop',
    restart: 'docker:restart',
    remove: 'docker:remove',
    listImages: 'docker:listImages',
    removeImages: 'docker:removeImages',
    logs: 'docker:logs',
  },
  /** The Docker page's Hub view, signed in with the Docker Hub sign-in deploys use. */
  dockerHub: {
    status: 'dockerHub:status',
    repositories: 'dockerHub:repositories',
    tags: 'dockerHub:tags',
    pull: 'dockerHub:pull',
  },
  /** The Dashboard's Docker and emulator usage chart, and the list of idle ones. */
  resourceActivity: {
    snapshot: 'resourceActivity:snapshot',
    stop: 'resourceActivity:stop',
  },
  /** Dev Tools > Dev Setup: what developer tools are installed and how to get the rest. */
  devSetup: {
    environment: 'devSetup:environment',
    detect: 'devSetup:detect',
    peek: 'devSetup:peek',
    /** Which installed tools have a newer version on offer. */
    updates: 'devSetup:updates',
    install: 'devSetup:install',
    cancel: 'devSetup:cancel',
    /** Puts the folder of a tool that is installed but off PATH on the user PATH. */
    addToPath: 'devSetup:addToPath',
    jobState: 'devSetup:jobState',
    /** Main to renderer: one step of an install run, as it happens. */
    onEvent: 'devSetup:onEvent',
  },
  /** Project health checks (E22): targets, their probes and incidents. Secrets stay in main. */
  health: {
    // ({ projectId? }) -> HealthTargetSummary[]
    list: 'health:list',
    // (targetId) -> HealthTargetDetail | null
    get: 'health:get',
    // (HealthTargetInput) -> HealthCreateResult, with the new key shown once
    create: 'health:create',
    // (targetId, Partial<HealthTargetInput>) -> HealthTargetSummary
    update: 'health:update',
    remove: 'health:remove',
    // (targetId, paused) -> HealthTargetSummary
    setPaused: 'health:setPaused',
    // (targetId) -> HealthTargetDetail, after a probe that runs right away
    checkNow: 'health:checkNow',
    // (targetId) -> HealthSecretReveal: a new key or password, the old one stops working
    rotateSecret: 'health:rotateSecret',
    // (targetId) -> HealthSetupPrompt for the agent that implements the endpoint
    setupPrompt: 'health:setupPrompt',
    // () -> string: the protocol document
    spec: 'health:spec',
    // (targetId) -> string | null: the redacted "fix this" prompt for the last report
    fixPrompt: 'health:fixPrompt',
    // (targetId) -> void: runs the read-only AI analysis for the open incident now
    diagnoseNow: 'health:diagnoseNow',
    cancelDiagnose: 'health:cancelDiagnose',
    // (targetId | { projectId, url, allowInsecure }) -> HealthCloudPlan: where it may run (E56)
    cloudPlan: 'health:cloudPlan',
    // (targetId, HealthCloudEnableInput) -> HealthTargetSummary, running on Runova Cloud
    cloudEnable: 'health:cloudEnable',
    // (targetId) -> HealthTargetSummary, back on this computer
    cloudDisable: 'health:cloudDisable',
    // (targetId, HealthCloudSettingsPatch) -> HealthTargetSummary
    cloudSettings: 'health:cloudSettings',
    // ({ projectId? }) -> HealthCloudMissing[]: checked by Runova Cloud, but with no entry here
    cloudMissing: 'health:cloudMissing',
    // (monitorIds) -> number: how many of them have their entry back
    cloudRestore: 'health:cloudRestore',
    // main -> renderer: HealthChangedEvent
    onChanged: 'health:changed',
  },
  /**
   * The Runova account this computer is signed in to (E48). Signing in happens in the browser;
   * tokens never reach the renderer.
   */
  account: {
    // () -> AccountStatus
    status: 'account:status',
    // () -> EncryptionStatus
    encryption: 'account:encryption',
    // ({ item, enabled }) -> EncryptionStatus
    setEncryption: 'account:setEncryption',
    // () -> AccountStatus, after the browser sign-in finishes (or throws when it is cancelled)
    signIn: 'account:signIn',
    // () -> void
    cancelSignIn: 'account:cancelSignIn',
    // () -> void, ends this computer's session and forgets the account here
    signOut: 'account:signOut',
    // () -> AccountProfile
    profile: 'account:profile',
    // () -> AccountSession[]
    sessions: 'account:sessions',
    // ({ id }) -> void
    endSession: 'account:endSession',
    // () -> QrSignInCode, a QR code that lets the Runova app on a phone in
    qrSignIn: 'account:qrSignIn',
    // ({ id }) -> QrSignInReading
    qrSignInStatus: 'account:qrSignInStatus',
    // ({ id, approve }) -> void
    qrSignInDecide: 'account:qrSignInDecide',
    // (StepUp) -> void, ends every session but this computer's
    endOtherSessions: 'account:endOtherSessions',
    // ({ page }) -> AccountActivityPage
    activities: 'account:activities',
    // ({ path }) -> void, opens a page of the account panel on runovahq.com
    openWebsite: 'account:openWebsite',
    // main -> renderer: AccountStatus
    onChanged: 'account:changed',
  },
  /** Cloud sync of this computer's data (E48): status, keys, the policy and conflicts. */
  sync: {
    // () -> SyncOverview
    overview: 'sync:overview',
    // () -> SyncOverview, after a sync that runs now
    syncNow: 'sync:syncNow',
    // ({ collection, enabled }) -> void
    setCollectionEnabled: 'sync:setCollectionEnabled',
    // ({ scopeId, policy }) -> void
    setPolicy: 'sync:setPolicy',
    // ({ scopeId }) -> SyncUsageView
    usage: 'sync:usage',
    // ({ scopeId, passphrase }) -> { recoveryKey }
    setKey: 'sync:setKey',
    // ({ scopeId, passphrase? , recoveryKey? }) -> void
    unlock: 'sync:unlock',
    // ({ scopeId, passphrase }) -> void
    changePassphrase: 'sync:changePassphrase',
    // ({ scopeId, passphrase }) -> { recoveryKey }
    rotateKey: 'sync:rotateKey',
    // ({ scopeId, password?, code? }) -> void
    resetKey: 'sync:resetKey',
    // ({ scopeId, password?, code? }) -> void
    wipeCloud: 'sync:wipeCloud',
    // () -> SyncConflictView[]
    conflicts: 'sync:conflicts',
    // ({ scopeId, collection, itemId, choice }) -> void
    resolve: 'sync:resolve',
    // (ShareTarget) -> void, moves an item to a team or back to the person's own
    share: 'sync:share',
    // () -> ShareableGroup[], every item that can be shared, with the team it is in
    shareable: 'sync:shareable',
    // main -> renderer: SyncOverview
    onChanged: 'sync:changed',
  },
  /**
   * Recovery phrases (E107): 24 words made in the main process for a key, by id. The page shows the
   * words; copying, saving and the QR code go through here, and setting a key sends only the id.
   */
  phrase: {
    // ({ purpose, label }) -> { id, words }
    create: 'phrase:create',
    // ({ id }) -> { dataUrl }, the QR code as an SVG picture
    qr: 'phrase:qr',
    // ({ id }) -> { clearsAt }, copies and clears the clipboard again later
    copy: 'phrase:copy',
    // ({ id }) -> { path } | null, asks where and writes a text file
    save: 'phrase:save',
    // () -> { phrase } | null, reads a saved phrase file to fill an unlock field
    open: 'phrase:open',
    // ({ id }) -> void
    discard: 'phrase:discard',
    // ({ on }) -> void, hides the window from screenshots while a phrase is on screen
    protect: 'phrase:protect',
  },
  /** Teams of Runova accounts (E48), straight through to the website API. */
  teams: {
    // () -> TeamView[]
    list: 'teams:list',
    // ({ name }) -> TeamView
    create: 'teams:create',
    // ({ teamId, name }) -> TeamView
    rename: 'teams:rename',
    // ({ teamId, password?, code? }) -> void
    remove: 'teams:remove',
    // ({ teamId }) -> TeamMemberView[]
    members: 'teams:members',
    // ({ teamId, userId, role, password?, code? }) -> TeamMemberView
    changeRole: 'teams:changeRole',
    // ({ teamId, userId, password?, code? }) -> void, or leaving when it is this account
    removeMember: 'teams:removeMember',
    // ({ teamId }) -> TeamInvitationView[]
    invitations: 'teams:invitations',
    // ({ teamId, email, role }) -> TeamInvitationView
    invite: 'teams:invite',
    // ({ teamId, invitationId }) -> void
    withdraw: 'teams:withdraw',
    // ({ teamId, page }) -> AccountActivityPage
    activities: 'teams:activities',
    // () -> MyInvitationView[]
    myInvitations: 'teams:myInvitations',
    // ({ id }) -> TeamView
    accept: 'teams:accept',
    // ({ id }) -> void
    decline: 'teams:decline',
  },
  /** News from runovahq.com (E42), served from the local cache with the local fields added. */
  news: {
    // (NewsListQuery?) -> NewsListResult
    list: 'news:list',
    // ({ slug }) -> NewsItemDetailView | null
    get: 'news:get',
    // () -> NewsListResult, unfiltered, after a fetch that runs right away
    refresh: 'news:refresh',
    // ({ id }) -> void
    markRead: 'news:markRead',
    // ({ id }) -> void
    dismiss: 'news:dismiss',
    // main -> renderer: NewsChangedEvent
    onChanged: 'news:changed',
  },
  /**
   * Studio (E31): AI video projects, where each project keeps them, and their edit history. Every
   * input is checked against the schemas in @runova/studio before the service sees it.
   */
  studio: {
    // ({ videoId, from, to }) -> ProposalChange[], what changed between two versions (E39)
    compareVersions: 'studio:compareVersions',
    // ({ videoId, treeHash }) -> { path, text }[], a scene code tree's files
    treeFiles: 'studio:treeFiles',
    // ({ videoId, seq }) -> VideoSummary, a new video started from a version
    branch: 'studio:branch',
    // () -> StudioSettingsView
    settings: 'studio:settings',
    // (StudioSettingsPatch) -> StudioSettingsView
    updateSettings: 'studio:updateSettings',
    // ({ projectId }) -> ProjectStorageView
    projectStorage: 'studio:projectStorage',
    // ({ projectId, path | null }) -> ProjectStorageView; null goes back to the default folder
    setProjectRoot: 'studio:setProjectRoot',
    // ({ projectId, hosts }) -> ProjectStorageView; the hosts the project's scenes may load from
    setSceneHosts: 'studio:setSceneHosts',
    // ({ path, projectId | null }) -> RootCheckView, while the user is choosing a folder
    checkRoot: 'studio:checkRoot',
    // ({ defaultPath? }) -> string | null: the system folder picker
    pickFolder: 'studio:pickFolder',
    // ({ projectId? }) -> VideoSummary[]
    list: 'studio:list',
    // (CreateVideoInput) -> VideoSummary
    create: 'studio:create',
    // ({ videoId }) -> OpenVideoResult
    open: 'studio:open',
    // ({ videoId }) -> OpenVideoResult, taking over a lock whose holder stopped answering
    takeOver: 'studio:takeOver',
    close: 'studio:close',
    // ({ videoId, baseSeq, ops, label }) -> ApplyResult
    apply: 'studio:apply',
    // ({ videoId }) -> EditResponse | null
    undo: 'studio:undo',
    redo: 'studio:redo',
    // ({ videoId, before?, limit }) -> HistoryEntryView[]
    history: 'studio:history',
    // ({ videoId, seq }) -> StudioDocument
    version: 'studio:version',
    // ({ videoId, seq }) -> EditResponse
    restore: 'studio:restore',
    // ({ folder }) -> VideoSummary
    addExisting: 'studio:addExisting',
    // ({ videoId, folder }) -> VideoSummary
    locate: 'studio:locate',
    removeFromLibrary: 'studio:removeFromLibrary',
    // ({ videoIds }) -> void: the library's order, highest priority first
    reorder: 'studio:reorder',
    // ({ videoId, pinned }) -> void
    setPinned: 'studio:setPinned',
    // ({ videoId, toRoot }) -> MoveResult
    move: 'studio:move',
    // ({ folder }) -> void: only a folder a move in this session left behind
    trashOldFolder: 'studio:trashOldFolder',
    // ({ videoId }) -> void: opens the video's folder in the file manager
    revealVideo: 'studio:revealVideo',
    // main -> renderer: StudioEvent
    onEvent: 'studio:onEvent',
  },
  /** Studio's AI runs (E32): scenarios from a brief, edits by typing, and saved recipes. */
  studioAi: {
    // (StartScenarioInput) -> GenerationView, which then runs in the background
    startScenario: 'studioAi:startScenario',
    // (StartEditInput) -> GenerationView; the answer comes back as a proposal
    startEdit: 'studioAi:startEdit',
    // ({ videoId, generationId }) -> GenerationView, a new run with the same request and picks
    retry: 'studioAi:retry',
    cancel: 'studioAi:cancel',
    // ({ videoId, limit }) -> GenerationView[]
    generations: 'studioAi:generations',
    // ({ videoId, generationId }) -> GenerationDetail
    generationDetail: 'studioAi:generationDetail',
    // ({ videoId, generationId }) -> EditResponse
    applyProposal: 'studioAi:applyProposal',
    discardProposal: 'studioAi:discardProposal',
    // () -> RecipeView[]
    recipes: 'studioAi:recipes',
    // (SaveRecipeInput) -> RecipeView
    saveRecipe: 'studioAi:saveRecipe',
    // ({ recipeId }) -> void
    deleteRecipe: 'studioAi:deleteRecipe',
    // ({ recipeId }) -> RecipeView[], every save of it, newest first (E39)
    recipeVersions: 'studioAi:recipeVersions',
    // ({ recipeId, version }) -> RecipeView
    recipeVersion: 'studioAi:recipeVersion',
    // ({ recipeId }) -> string | null, the file it was saved to; null when the user cancels
    exportRecipe: 'studioAi:exportRecipe',
    // () -> RecipeView | null, from a .amrecipe.json the user picks; null when they cancel
    importRecipe: 'studioAi:importRecipe',
  },
  /** Studio scene code (E33): motion graphics written by AI or by hand, checked and versioned. */
  studioScenes: {
    // (StartSceneInput) -> GenerationView, an AI run that writes or changes the scene's code
    animate: 'studioScenes:animate',
    // ({ videoId, sceneId }) -> SceneCodeView
    code: 'studioScenes:code',
    // (SaveSceneFilesInput) -> EditResponse, a new revision from hand edits
    saveFiles: 'studioScenes:saveFiles',
    // ({ videoId, sceneId, revisionId }) -> EditResponse
    useRevision: 'studioScenes:useRevision',
    // ({ videoId, sceneId }) -> SceneCheckView
    check: 'studioScenes:check',
    // ({ videoId, treeHash }) -> string | null, a PNG data URL
    thumbnail: 'studioScenes:thumbnail',
    // ({ styleId, aspect, language }) -> StyleReferenceView, for previewing a style
    styleReference: 'studioScenes:styleReference',
    // ({ styleId, aspect, language }) -> SceneCheckView
    checkStyle: 'studioScenes:checkStyle',
  },
  /** Studio media (E35): files imported into a video, with their preview files. */
  studioMedia: {
    // ({ videoId }) -> ImportResult | null, after the user picks files; null when they cancel
    pickAndImport: 'studioMedia:pickAndImport',
    // ({ videoId, paths }) -> ImportResult, for files dropped onto the editor
    importFiles: 'studioMedia:importFiles',
    // ({ videoId }) -> MediaView[]
    list: 'studioMedia:list',
  },
  /** Studio voice (E36): narration from online voice engines, recordings and voice-timed captions. */
  studioAudio: {
    // () -> VoiceEngineView[], each engine and what it still needs (a key, an unlocked vault)
    engines: 'studioAudio:engines',
    // ({ engine, lang }) -> VoiceView[], never a Chinese voice
    voices: 'studioAudio:voices',
    // () -> PiperLibraryView, every Piper voice Studio offers and which are on this computer
    piperLibrary: 'studioAudio:piperLibrary',
    // ({ id }) -> PiperLibraryView; starts the download, which goes on as piper-voices-changed
    downloadPiperVoice: 'studioAudio:downloadPiperVoice',
    // ({ id }) -> PiperLibraryView; stops a download (what arrived is kept) or clears its error
    cancelPiperVoice: 'studioAudio:cancelPiperVoice',
    // ({ id }) -> PiperLibraryView; deletes the voice's files
    removePiperVoice: 'studioAudio:removePiperVoice',
    // ({ engine: 'elevenlabs' | 'azure', key, region? }) -> VoiceEngineView[], the key sealed
    setKey: 'studioAudio:setKey',
    // ({ videoId, sceneIds, voiceRef }) -> NarrationJobView; progress comes as narration-changed
    speak: 'studioAudio:speak',
    // ({ videoId }) -> NarrationJobView[]
    jobs: 'studioAudio:jobs',
    // ({ videoId, voiceRef }) -> Uint8Array, a WAV of the voice saying the video's opening words
    sample: 'studioAudio:sample',
    // ({ videoId, jobId }) -> void
    cancel: 'studioAudio:cancel',
    // ({ videoId, sceneId, bytes, mimeType }) -> EditResponse, a recording placed as narration
    record: 'studioAudio:record',
    // ({ videoId, sceneId }) -> EditResponse, captions where the scene's words are spoken
    captionScene: 'studioAudio:captionScene',
    // () -> VoiceProfileView[], the voices cloning engines speak with (E37)
    profiles: 'studioAudio:profiles',
    // ({ bytes, mimeType, lang }) -> { text, seconds }, what a take says before it becomes a profile
    transcribeTake: 'studioAudio:transcribeTake',
    // ({ bytes, mimeType, name, lang, transcript, consent: true }) -> VoiceProfileView
    createProfile: 'studioAudio:createProfile',
    // ({ profileId, name?, transcript? }) -> VoiceProfileView
    updateProfile: 'studioAudio:updateProfile',
    // ({ profileId, acknowledgeUpload: true }) -> VoiceProfileView, uploaded to ElevenLabs
    cloneProfile: 'studioAudio:cloneProfile',
    // ({ profileId }) -> void, its ElevenLabs copy removed first
    removeProfile: 'studioAudio:removeProfile',
  },
  /** Studio generated media (E38): pictures and clips made by online models, after a confirmation. */
  /**
   * Studio's Pictures step (E58): the AI plans each scene's pictures, then Studio runs the linked
   * project and captures it, the image model makes the rest, or the user drops files in.
   */
  studioPictures: {
    // (StartPicturesInput) -> GenerationView, an AI run that plans the pictures
    plan: 'studioPictures:plan',
    // ({ videoId }) -> PicturesView
    view: 'studioPictures:view',
    // ({ videoId, runCommandId?, url? }) -> PicturesAppView
    setApp: 'studioPictures:setApp',
    // ({ videoId }) -> PicturesAppView; a failure to start shows on the app
    startApp: 'studioPictures:startApp',
    stopApp: 'studioPictures:stopApp',
    // ({ videoId }) -> void, opens the app in a window to sign in once
    signIn: 'studioPictures:signIn',
    // ({ videoId, pictureIds? }) -> PicturesJobView, then pictures-changed events
    capture: 'studioPictures:capture',
    cancelCapture: 'studioPictures:cancelCapture',
    // () -> CaptureWindowView[], the open windows for a desktop app's shots
    windows: 'studioPictures:windows',
    // ({ videoId, pictureId, sourceId }) -> void
    captureWindow: 'studioPictures:captureWindow',
    // ({ videoId, pictureIds? }) -> { usd, count, label, basis }
    estimate: 'studioPictures:estimate',
    // ({ videoId, pictureIds?, confirmedUsd }) -> void; refused unless it is the estimate
    generate: 'studioPictures:generate',
    // ({ videoId }) -> PicturesFolderResult, after writing PICTURES.md
    writeMarkdown: 'studioPictures:writeMarkdown',
    // ({ videoId }) -> PicturesFolderResult
    checkFolder: 'studioPictures:checkFolder',
    // ({ videoId }) -> void, opens the pictures folder in the file manager
    openFolder: 'studioPictures:openFolder',
    // ({ videoId, pictureId, path }) -> void
    setFile: 'studioPictures:setFile',
    // ({ videoId, pictureId }) -> boolean, after the user picks a picture; false when they cancel
    pickFile: 'studioPictures:pickFile',
  },
  studioGen: {
    // ({ videoId, kind, engine, prompt, size?, quality?, aspectRatio? }) -> GenEstimateView
    estimate: 'studioGen:estimate',
    // (the same, plus confirmedUsd) -> GenJobView; refused unless confirmedUsd is the estimate
    start: 'studioGen:start',
    // ({ videoId }) -> GenJobView[]
    jobs: 'studioGen:jobs',
    // ({ jobId }) -> void
    cancel: 'studioGen:cancel',
  },
  /** Studio rendering (E34): finished video files, one render at a time, resumed after a crash. */
  studioRender: {
    // () -> RenderToolsView, whether ffmpeg is here and which codecs it can write
    tools: 'studioRender:tools',
    // ({ videoId }) -> RenderEstimateView, the size, length and time of a render, or what blocks it
    estimate: 'studioRender:estimate',
    // (StartRenderInput) -> RenderJobView, queued behind any render already running
    start: 'studioRender:start',
    // ({ videoId? }) -> RenderJobView[], newest first
    jobs: 'studioRender:jobs',
    // ({ jobId }) -> void
    cancel: 'studioRender:cancel',
    // ({ jobId }) -> RenderJobView, a failed, cancelled or stopped render queued again
    retry: 'studioRender:retry',
    // ({ jobId }) -> void, from the list only; the file stays
    remove: 'studioRender:remove',
    // ({ jobId }) -> void, shows the finished file in the file manager
    reveal: 'studioRender:reveal',
    // ({ jobId }) -> void, opens the finished file in the default player
    openFile: 'studioRender:openFile',
  },
  /** The orchestrator (E149): a head agent and its team working on a project's tasks. */
  orchestrator: {
    // (projectId | null) -> OrchestratorRunView[]: the loaded runs, newest first
    runs: 'orchestrator:runs',
    // (runId) -> OrchestratorRunView | null
    run: 'orchestrator:run',
    // (projectId) -> OrchestratorPreparation
    prepare: 'orchestrator:prepare',
    // (OrchestratorStartInput) -> OrchestratorStartResult
    start: 'orchestrator:start',
    // (runId, OrchestratorAction) -> void
    act: 'orchestrator:act',
    // (runId) -> void: throws away worktrees with work that was not landed
    discard: 'orchestrator:discard',
    // (runId) -> OrchestratorFeedEvent[]: the last lines of what is going on
    feed: 'orchestrator:feed',
    // () -> AgentTeam[], and (AgentTeam) / (teamId) -> AgentTeam[]
    teams: 'orchestrator:teams',
    saveTeam: 'orchestrator:saveTeam',
    removeTeam: 'orchestrator:removeTeam',
    // (projectId) -> OrchestratorProjectSettings, and with a patch to change them
    settings: 'orchestrator:settings',
    saveSettings: 'orchestrator:saveSettings',
    // (ActivityQuery) -> ActivityPage
    activity: 'orchestrator:activity',
    // ({ projectId, runId }) -> ActivityPerson[]
    people: 'orchestrator:people',
    // (projectId | null) -> RunRecord[]: every run there ever was, newest first
    history: 'orchestrator:history',
    // (projectId, taskId) -> TaskHistory
    taskHistory: 'orchestrator:taskHistory',
    // (runId, OrchestratorExportFormat) -> the path it was saved to, or null when cancelled
    exportRun: 'orchestrator:exportRun',
    // (runId) -> void: the run and its history, for good
    removeRun: 'orchestrator:removeRun',
    // () -> OrchestratorTabEvent[]: the terminals of agents at work
    tabs: 'orchestrator:tabs',
    onRun: 'orchestrator:onRun',
    onRunRemoved: 'orchestrator:onRunRemoved',
    onActivity: 'orchestrator:onActivity',
    onFeed: 'orchestrator:onFeed',
    onTab: 'orchestrator:onTab',
    onCloseTab: 'orchestrator:onCloseTab',
  },
  /** Relay (E26): context-sized tasks in the project, run one session each, with handoffs. */
  relay: {
    // (projectId) -> RelayBoard
    board: 'relay:board',
    // (projectId, taskId) -> RelayTaskDetail | null
    task: 'relay:task',
    // (projectId, taskId, RelayTaskStatus) -> void
    setStatus: 'relay:setStatus',
    // (projectId, taskIds in the new order) -> void: rewrites their `order` fields
    reorder: 'relay:reorder',
    // (projectId, docsFolder?) -> void: writes tasks/RELAY.md when it is missing
    ensureGuide: 'relay:ensureGuide',
    // (projectId, RelaySettingsPatch) -> RelayProjectSettings
    saveSettings: 'relay:saveSettings',
    // (projectId, taskId) -> RelaySingleRun: guide and handoff in place, status in progress
    prepareRun: 'relay:prepareRun',
    // (RelayStartInput) -> RelayStartResult
    start: 'relay:start',
    // (RelayRedoInput) -> RelayRedoResult: run tasks again as a new attempt (E121)
    redo: 'relay:redo',
    // (projectId) -> RelayPlanPack: PLAN.md and every record (E122)
    planPack: 'relay:planPack',
    // (projectId) -> RelayRevisit[]: which open workarounds can go
    revisits: 'relay:revisits',
    // (projectId, taskId) -> RelayJournalView[]
    journal: 'relay:journal',
    // (projectId, taskId, RelayTaskPatch) -> void
    updateTask: 'relay:updateTask',
    // (projectId, taskId, body) -> void
    saveTaskBody: 'relay:saveTaskBody',
    // (projectId, taskId, index, checked) -> void
    toggleAcceptance: 'relay:toggleAcceptance',
    // (projectId, RelayTaskInput) -> taskId
    createTask: 'relay:createTask',
    // (projectId, taskId) -> void
    removeTask: 'relay:removeTask',
    // (projectId, RelayPlanInput) -> void
    savePlan: 'relay:savePlan',
    // (projectId, RelayItemInput) -> itemId
    saveItem: 'relay:saveItem',
    // (projectId, kind, itemId) -> void
    removeItem: 'relay:removeItem',
    // (projectId, workaroundId) -> taskId: a task that takes the workaround out
    fixWorkaround: 'relay:fixWorkaround',
    // (projectId, file) -> newId: a file that shares its id gets the next free one (E123)
    renumber: 'relay:renumber',
    // (relayId) -> void
    pause: 'relay:pause',
    resume: 'relay:resume',
    cancel: 'relay:cancel',
    // (relayId, taskId) -> void: the current task counts as done
    markDone: 'relay:markDone',
    // (projectId) -> RelayRunView[]: every relay of the project, newest first
    runs: 'relay:runs',
    // (projectId) -> void, and unwatch: keep the board live while it is on screen
    watch: 'relay:watch',
    unwatch: 'relay:unwatch',
    // (RelayDecomposeInput) -> RelayDecomposeResult (a plan or questions), nothing written
    decompose: 'relay:decompose',
    // (RelayReviseInput) -> RelayPlannerResult, nothing written
    revise: 'relay:revise',
    // (RelayCatchUpInput) -> RelayPlannerResult, nothing written
    catchUp: 'relay:catchUp',
    // (requestId) -> void
    cancelPlanner: 'relay:cancelPlanner',
    // (projectId, RelayProposal) -> RelayApplyResult
    applyProposal: 'relay:applyProposal',
    // (proposalId, accept) -> RelayApplyResult | null: a proposal an agent sent over MCP
    decideProposal: 'relay:decideProposal',
    // () -> RelayMcpProposal[]: the proposals still waiting
    pendingProposals: 'relay:pendingProposals',
    // ({ legId, tabId }[]) -> void: the leg tabs the renderer has, after a reload
    reconcile: 'relay:reconcile',
    // main -> renderer: RelayChangedEvent
    onChanged: 'relay:changed',
    // main -> renderer: RelayRunView
    onRun: 'relay:run',
    // main -> renderer: RelayContextEvent
    onContext: 'relay:context',
    // main -> renderer: RelayLegTabEvent, a leg's session to show as a workspace tab
    onLegTab: 'relay:legTab',
    // main -> renderer: RelayCloseTabEvent
    onCloseTab: 'relay:closeTab',
    // main -> renderer: RelayMcpProposal
    onProposal: 'relay:proposal',
    // main -> renderer: requestId, the planner run whose OS notification was clicked
    onPlannerOpen: 'relay:plannerOpen',
  },
  /** Error tracking (E24): Sentry connections, project links and issues. Tokens stay in main. */
  errorTracking: {
    // (ErrorTokenCheckInput) -> ErrorTokenCheck, nothing saved
    checkToken: 'errorTracking:checkToken',
    // (ErrorConnectInput) -> ErrorConnectionSummary
    addConnection: 'errorTracking:addConnection',
    // () -> ErrorConnectionSummary[]
    listConnections: 'errorTracking:listConnections',
    // (connectionId) -> void, its links go with it
    removeConnection: 'errorTracking:removeConnection',
    // (connectionId, token) -> ErrorConnectionSummary, checked before it replaces the old one
    replaceToken: 'errorTracking:replaceToken',
    // (connectionId) -> RemoteProject[]
    remoteProjects: 'errorTracking:remoteProjects',
    // (connectionId) -> RemoteTeam[]: where a new project can go
    teams: 'errorTracking:teams',
    // (ErrorCreateProjectInput) -> ErrorCreatedProject: makes it, reads its DSN, links it if asked
    createProject: 'errorTracking:createProject',
    // (ErrorProjectKeysRef) -> ErrorProjectKeys: a provider project's DSNs, never stored
    projectKeys: 'errorTracking:projectKeys',
    // ({ projectId? }) -> string[]: environments of the linked provider projects
    environments: 'errorTracking:environments',
    // ({ projectId? }) -> ErrorProjectLink[]
    listLinks: 'errorTracking:listLinks',
    // (projectId, ErrorProjectLink[]) -> ErrorProjectLink[]: replaces the project's links
    setLinks: 'errorTracking:setLinks',
    // (ErrorIssueQuery) -> ErrorIssuePage
    listIssues: 'errorTracking:listIssues',
    // (ErrorIssueRef) -> ErrorIssueDetail
    getIssue: 'errorTracking:getIssue',
    // (ErrorStatusChange) -> ErrorIssueSummary
    setIssueStatus: 'errorTracking:setIssueStatus',
    // (ErrorIssueRef) -> { prompt, copy }: the redacted fix prompt and the plain copy text
    fixPrompt: 'errorTracking:fixPrompt',
    // main -> renderer: ErrorTrackingChangedEvent
    onChanged: 'errorTracking:changed',
  },
  /** The Android page: the SDK behind it, AVDs, emulators and adb devices. */
  android: {
    sdk: 'android:sdk',
    setSdkPath: 'android:setSdkPath',
    pickSdkPath: 'android:pickSdkPath',
    refresh: 'android:refresh',
    start: 'android:start',
    stop: 'android:stop',
    cancelBoot: 'android:cancelBoot',
    watchUsage: 'android:watchUsage',
    rotate: 'android:rotate',
    screenshot: 'android:screenshot',
    startRecording: 'android:startRecording',
    stopRecording: 'android:stopRecording',
    installApk: 'android:installApk',
    pickApk: 'android:pickApk',
    adbPath: 'android:adbPath',
    revealCapture: 'android:revealCapture',
    openCapturesFolder: 'android:openCapturesFolder',
    createAvd: 'android:createAvd',
    deleteAvd: 'android:deleteAvd',
    editAvd: 'android:editAvd',
    avdConfig: 'android:avdConfig',
    wipeData: 'android:wipeData',
    listSystemImages: 'android:listSystemImages',
    availableSystemImages: 'android:availableSystemImages',
    installSystemImage: 'android:installSystemImage',
    listDeviceProfiles: 'android:listDeviceProfiles',
    pair: 'android:pair',
    connect: 'android:connect',
    disconnect: 'android:disconnect',
    enableWireless: 'android:enableWireless',
    /** main -> every renderer: device list, emulator state, usage and SDK changes. */
    onEvent: 'android:event',
  },
  usage: {
    list: 'usage:list',
    get: 'usage:get',
    refresh: 'usage:refresh',
    refreshProvider: 'usage:refreshProvider',
    setProviderConfig: 'usage:setProviderConfig',
    listWidgets: 'usage:listWidgets',
    getWidget: 'usage:getWidget',
    openWidget: 'usage:openWidget',
    closeWidget: 'usage:closeWidget',
    setWidgetStyle: 'usage:setWidgetStyle',
    setWidgetSize: 'usage:setWidgetSize',
    setWidgetMode: 'usage:setWidgetMode',
    configureWidget: 'usage:configureWidget',
    setResetAlerts: 'usage:setResetAlerts',
    testResetAlert: 'usage:testResetAlert',
    setThresholdAlerts: 'usage:setThresholdAlerts',
    testThresholdAlert: 'usage:testThresholdAlert',
    // main -> renderer: threshold alert fired but the OS has no notification
    // centre to show it, so the renderer shows a toast instead.
    onThresholdAlert: 'usage:onThresholdAlert',
    // main -> widget window: instance changed, re-read it
    onWidgetUpdated: 'usage:widgetUpdated',
  },
  pet: {
    setClickThrough: 'pet:setClickThrough',
    /**
     * app -> main: a native drag started (or ended) in the app window, so the
     * companion overlay has to step out of the way until it is over.
     */
    setDragGuard: 'pet:setDragGuard',
    getWorkArea: 'pet:getWorkArea',
    onDisplayChanged: 'pet:displayChanged',
    onSettingsChanged: 'pet:settingsChanged',
    onPipelineMessage: 'pet:pipelineMessage',
    importCustom: 'pet:importCustom',
    removeCustom: 'pet:removeCustom',
    customDataUrls: 'pet:customDataUrls',
    /** Hide the companion for N minutes; it comes back on its own. */
    snooze: 'pet:snooze',
    cancelSnooze: 'pet:cancelSnooze',
    getSnooze: 'pet:getSnooze',
    /** main -> every renderer: the hide started, was cancelled, or ran out. */
    onSnoozeChanged: 'pet:snoozeChanged',
    /**
     * Brings the app window back to the front. Takes an optional route, so the
     * failure the pet just announced can open on the Pipelines page.
     */
    showMainWindow: 'pet:showMainWindow',
  },
  /** The workspace Tests panel: discover a project's tests, run them, and follow the run. */
  tests: {
    discover: 'tests:discover',
    run: 'tests:run',
    cancel: 'tests:cancel',
    lastRun: 'tests:lastRun',
    command: 'tests:command',
    /** main -> every renderer: TestRunEvent as a run starts, prints, reports results and ends. */
    onRunEvent: 'tests:onRunEvent',
  },
  pipelines: {
    status: 'pipelines:status',
    setMuted: 'pipelines:setMuted',
    dashboardActivity: 'pipelines:dashboardActivity',
    runError: 'pipelines:runError',
    runAnnotations: 'pipelines:runAnnotations',
    runDetails: 'pipelines:runDetails',
    /** (GithubRunEstimatesInput) -> GithubRunEstimatesResult: how long a pipeline's runs, jobs and steps usually take. */
    runEstimates: 'pipelines:runEstimates',
    /** (GithubJobLogInput) -> GithubJobLogResult: one finished job's log, split by step. */
    jobLog: 'pipelines:jobLog',
    refs: 'pipelines:refs',
    dispatch: 'pipelines:dispatch',
    cancelRun: 'pipelines:cancelRun',
    /** (GithubRunRerunRequest) -> GithubPipelineActionResult: all of a finished run, or its failed jobs. */
    rerunRun: 'pipelines:rerunRun',
    /** (GitlabPlayJobRequest) -> GithubPipelineActionResult: starts one manual GitLab job. */
    playJob: 'pipelines:playJob',
    runners: 'pipelines:runners',
    /** (RunnerMachineLink) -> RunnerMachineStatsResult: CPU, memory and disk of a runner's machine. */
    runnerMachineStats: 'pipelines:runnerMachineStats',
    /** () -> RunnerInstallDefaults: what the Add runner dialog starts from (E103). */
    runnerDefaults: 'pipelines:runnerDefaults',
    /** (GithubSpendPeriod) -> GithubSpendOverview: Actions spend of the user and their orgs. */
    githubSpend: 'pipelines:githubSpend',
  },
  /** CI auto-fix: an agent fixes a failed run, Runova commits, pushes and follows the next run. */
  ciAutoFix: {
    /** () -> AutoFixSession[], newest first. */
    list: 'ciAutoFix:list',
    /** (AutoFixStartInput) -> AutoFixStartResult. */
    start: 'ciAutoFix:start',
    /** (sessionId) -> AutoFixSession | null, for each of stop, commitNow and retry. */
    stop: 'ciAutoFix:stop',
    commitNow: 'ciAutoFix:commitNow',
    retry: 'ciAutoFix:retry',
    /** (sessionId) -> boolean: clears a finished session from the list. */
    dismiss: 'ciAutoFix:dismiss',
    /** main -> every renderer: AutoFixSession[] whenever a session changes. */
    onChanged: 'ciAutoFix:onChanged',
    /** main -> every renderer: AutoFixTabEvent when an attempt opens its agent tab. */
    onTab: 'ciAutoFix:onTab',
  },
  /** The Deploy section: saved servers, installing the server core, and its health. */
  deploy: {
    listServers: 'deploy:listServers',
    preflight: 'deploy:preflight',
    install: 'deploy:install',
    uninstall: 'deploy:uninstall',
    /** (DeployStepUpInput) -> DeployCoreUpdateResult: updates the core through the core, no SSH. */
    updateCore: 'deploy:updateCore',
    /** () -> DeployCoreRelease | null: the core release this build installs. */
    coreRelease: 'deploy:coreRelease',
    health: 'deploy:health',
    access: 'deploy:access',
    enroll: 'deploy:enroll',
    signIn: 'deploy:signIn',
    signOut: 'deploy:signOut',
    account: 'deploy:account',
    stepUp: 'deploy:stepUp',
    /** (serverId) -> StepUpResponse | null: steps up with the remembered password, if there is one. */
    stepUpSaved: 'deploy:stepUpSaved',
    /** (DeployStepUpInput) -> void: checks the password with the core, then remembers it sealed. */
    rememberPassword: 'deploy:rememberPassword',
    /** (serverId) -> void: forgets the remembered password. */
    forgetPassword: 'deploy:forgetPassword',
    beginTotp: 'deploy:beginTotp',
    confirmTotp: 'deploy:confirmTotp',
    disableTotp: 'deploy:disableTotp',
    onSetupProgress: 'deploy:onSetupProgress',
    /** (serverId) -> DeployConnection: the server's lasting connection right now. */
    connection: 'deploy:connection',
    /** (serverId) -> DeployConnection: tries the connection again now, whatever it waited for. */
    reconnect: 'deploy:reconnect',
    /** main -> the main window: DeployConnection, whenever a server's connection changes. */
    onConnection: 'deploy:onConnection',
  },
  /** The Deploy section's Overview: a server's facts, live metrics, updates, reboot and restarts. */
  deploySystem: {
    info: 'deploySystem:info',
    services: 'deploySystem:services',
    metricsHistory: 'deploySystem:metricsHistory',
    updates: 'deploySystem:updates',
    checkUpdates: 'deploySystem:checkUpdates',
    upgradeSecurity: 'deploySystem:upgradeSecurity',
    upgradeAll: 'deploySystem:upgradeAll',
    setAutomaticUpdates: 'deploySystem:setAutomaticUpdates',
    reboot: 'deploySystem:reboot',
    restartService: 'deploySystem:restartService',
    /** (DeployMetricsWatchInput) -> subscription id; samples arrive on onMetrics. */
    watchMetrics: 'deploySystem:watchMetrics',
    unwatchMetrics: 'deploySystem:unwatchMetrics',
    /** main -> the window that asked: DeployMetricsEvent, a batch of live samples. */
    onMetrics: 'deploySystem:onMetrics',
  },
  /** The jobs a server core runs (updates, reboots, restarts) and their live logs. */
  deployJobs: {
    list: 'deployJobs:list',
    get: 'deployJobs:get',
    cancel: 'deployJobs:cancel',
    /** (DeployJobWatchInput) -> subscription id; the log arrives on onLog. */
    watch: 'deployJobs:watch',
    unwatch: 'deployJobs:unwatch',
    /** main -> the window that asked: DeployJobEvent, new log lines and the job's state. */
    onLog: 'deployJobs:onLog',
  },
  /** A server core's alerts: disk pressure, failed jobs, a reboot waiting. */
  deployAlerts: {
    list: 'deployAlerts:list',
    acknowledge: 'deployAlerts:acknowledge',
    /** (serverId) -> subscription id; the open alerts, then changes, arrive on onChanged. */
    watch: 'deployAlerts:watch',
    unwatch: 'deployAlerts:unwatch',
    /** main -> the window that asked: DeployAlertsEvent, alerts in revision order. */
    onChanged: 'deployAlerts:onChanged',
  },
  /** A server's websites (E10): nginx itself, sites, stream proxies, applying, and site logs. */
  deploySites: {
    status: 'deploySites:status',
    list: 'deploySites:list',
    listStreams: 'deploySites:listStreams',
    install: 'deploySites:install',
    save: 'deploySites:save',
    remove: 'deploySites:remove',
    saveStream: 'deploySites:saveStream',
    removeStream: 'deploySites:removeStream',
    apply: 'deploySites:apply',
    setSnippets: 'deploySites:setSnippets',
    /** The firewall for requests (T041): (serverId) -> WafStatus, (serverId) -> JobInfo, (serverId, siteId) -> WafFindings. */
    wafStatus: 'deploySites:wafStatus',
    installWaf: 'deploySites:installWaf',
    wafFindings: 'deploySites:wafFindings',
    /** (DeploySiteLogWatchInput) -> subscription id; lines arrive on onLog. */
    watchLog: 'deploySites:watchLog',
    unwatchLog: 'deploySites:unwatchLog',
    /** main -> the window that asked: DeploySiteLogEvent, new lines of a site's log. */
    onLog: 'deploySites:onLog',
  },
  /** A server's certificates (E11): Let's Encrypt orders and renewals, uploads and removal. */
  deployCerts: {
    list: 'deployCerts:list',
    issue: 'deployCerts:issue',
    renew: 'deployCerts:renew',
    upload: 'deployCerts:upload',
    remove: 'deployCerts:remove',
  },
  /**
   * A server's host firewall (E13): status, presets, change history and exposure for every role;
   * preview, apply (safe apply: confirm over a new SSH connection, or it rolls back) for Admins.
   */
  deployFirewall: {
    status: 'deployFirewall:status',
    presets: 'deployFirewall:presets',
    history: 'deployFirewall:history',
    exposure: 'deployFirewall:exposure',
    preview: 'deployFirewall:preview',
    apply: 'deployFirewall:apply',
    /** (DeployFirewallDecisionInput) -> the change kept, confirmed over a new SSH connection. */
    confirm: 'deployFirewall:confirm',
    revert: 'deployFirewall:revert',
    /** main -> the main window: DeployFirewallProgressEvent, each step of apply/confirm/revert. */
    onProgress: 'deployFirewall:onProgress',
  },
  /**
   * Direct TLS (E16): the core's opt-in HTTPS port with mutual TLS. Reads and changes go over SSH
   * only, which is where the pin comes from; the firewall rule goes through deployFirewall.
   */
  deployDirectTls: {
    /** (serverId) -> DeployDirectTlsInfo: the core's account, the pin kept here, and whether it changed. */
    status: 'deployDirectTls:status',
    /** (DeployDirectTlsEnableInput) -> DeployDirectTlsInfo; Owner, may need a step-up. */
    enable: 'deployDirectTls:enable',
    /** (serverId) -> DeployDirectTlsInfo, after this computer stopped using the port. */
    disable: 'deployDirectTls:disable',
    /** (serverId) -> DeployDirectTlsInfo, with the key the core presents now pinned. */
    acceptPin: 'deployDirectTls:acceptPin',
  },
  /**
   * The core domain (E44): the server core behind a domain in nginx, with this computer's device
   * certificate checked on every request. The certificate for the domain goes through deployCerts.
   */
  deployCoreDomain: {
    /** (serverId) -> DeployCoreDomainInfo: the core's account and what this computer does with it. */
    status: 'deployCoreDomain:status',
    /** (DeployCoreDomainEnableInput) -> DeployCoreDomainInfo; Owner, may need a step-up. */
    enable: 'deployCoreDomain:enable',
    /** (serverId) -> DeployCoreDomainInfo, after this computer stopped using the domain. */
    disable: 'deployCoreDomain:disable',
    /** (serverId) -> DeployCoreDomainInfo, with a fresh check of the domain from this computer. */
    check: 'deployCoreDomain:check',
  },
  /**
   * Error reporting on a server (E29): its core sends warnings and errors to a Sentry project as
   * OpenTelemetry logs. The DSN only goes in; nothing here returns one.
   */
  deployErrorReporting: {
    /** (serverId) -> DeployErrorReportingStatus; Admin. */
    status: 'deployErrorReporting:status',
    /** (DeployErrorReportingSaveInput) -> DeployErrorReportingSaveResult; Owner, may need a step-up. */
    save: 'deployErrorReporting:save',
    /** (DeployErrorReportingRemoveInput) -> DeployErrorReportingStatus; Owner, may need a step-up. */
    remove: 'deployErrorReporting:remove',
    /** (serverId) -> DeployErrorReportingTestResult: one test event, and whether Sentry took it. Admin. */
    test: 'deployErrorReporting:test',
  },
  /**
   * Telegram notifications on a server (E30): its core sends alerts to a Telegram chat through a
   * bot. The token only goes in; nothing here returns one.
   */
  deployTelegram: {
    /** (serverId) -> DeployTelegramStatus; Admin. */
    status: 'deployTelegram:status',
    /** (DeployTelegramSaveInput) -> DeployTelegramSaveResult; Owner, may need a step-up. */
    save: 'deployTelegram:save',
    /** (DeployTelegramRemoveInput) -> DeployTelegramStatus; Owner, may need a step-up. */
    remove: 'deployTelegram:remove',
    /** (serverId) -> DeployTelegramTestResult: one test message, and whether Telegram took it. Admin. */
    test: 'deployTelegram:test',
    /** (botToken) -> DeployTelegramDetectResult: the chat that last wrote to the bot, asked from this computer. */
    detectChat: 'deployTelegram:detectChat',
  },
  /**
   * Website traffic statistics (E109) and attack detection (E110) on a server. Every role reads;
   * Admins change settings, block and unblock; deleting statistics needs a step-up and auto-block
   * is an Owner's call with one. The Cloudflare geolocation calls go to Cloudflare from this
   * computer with the token kept here.
   */
  deployTraffic: {
    /** (serverId) -> TrafficStatus. */
    status: 'deployTraffic:status',
    /** (DeployTrafficReportInput) -> TrafficReport. */
    report: 'deployTraffic:report',
    /** (DeployTrafficDimensionInput) -> TrafficDimensionPage, behind "See all". */
    dimension: 'deployTraffic:dimension',
    /** (DeployTrafficSettingsInput) -> DeployTrafficSaveResult; Admin. */
    saveSettings: 'deployTraffic:saveSettings',
    /** (DeployTrafficDeleteInput) -> TrafficStatus; Admin, may need a step-up. */
    deleteData: 'deployTraffic:deleteData',
    /** (DeployAttackListInput) -> AttackSummary. */
    attacks: 'deployTraffic:attacks',
    /** (DeployAttackInput) -> DeployAttackResult: one attack in full (E126). */
    attack: 'deployTraffic:attack',
    /** (DeployAttackSettingsInput) -> DeployTrafficSaveResult; Admin. */
    saveAttackSettings: 'deployTraffic:saveAttackSettings',
    /** (DeployAutoBlockInput) -> DeployTrafficSaveResult; Owner, may need a step-up. */
    saveAutoBlock: 'deployTraffic:saveAutoBlock',
    /** (serverId) -> BlockedAddressInfo[]. */
    blocked: 'deployTraffic:blocked',
    /** (DeployBlockInput) -> BlockAddressResult; Admin. */
    block: 'deployTraffic:block',
    /** (DeployUnblockInput) -> void; Admin. Lets the address in; its earlier blocks still count. */
    unblock: 'deployTraffic:unblock',
    /** (DeployUnblockInput) -> void; Admin. Lets the address in and resets its count (T034). */
    forgive: 'deployTraffic:forgive',
    traps: 'deployTraffic:traps',
    checkTrap: 'deployTraffic:checkTrap',
    addTrap: 'deployTraffic:addTrap',
    addSuggestedTraps: 'deployTraffic:addSuggestedTraps',
    removeTrap: 'deployTraffic:removeTrap',
    /** (DeployTrafficLiveWatchInput) -> subscription id; readings arrive on onLive. */
    watchLive: 'deployTraffic:watchLive',
    /** (subscriptionId) -> boolean. */
    unwatchLive: 'deployTraffic:unwatchLive',
    /** main -> renderer: DeployTrafficLiveEvent. */
    onLive: 'deployTraffic:onLive',
    /** (serverId) -> TrafficGeolocationStatus: Cloudflare's geolocation per site domain. */
    geolocation: 'deployTraffic:geolocation',
    /** (DeployTrafficGeolocationInput) -> TrafficGeolocationStatus: turns both on for a zone. */
    turnOnGeolocation: 'deployTraffic:turnOnGeolocation',
  },
  /**
   * The SSH guard on a server (T031): wrong SSH passwords, the addresses blocked at the firewall
   * for them, and the guard's settings. Every role reads; Admins block, unblock and set it up;
   * auto-block is an Owner's call with a step-up.
   */
  deploySshGuard: {
    /** (serverId) -> SshAttemptsInfo. */
    attempts: 'deploySshGuard:attempts',
    /** (serverId) -> SshBlockInfo[]. */
    blocks: 'deploySshGuard:blocks',
    /** (DeploySshBlockInput) -> BlockSshAddressResult; Admin. */
    block: 'deploySshGuard:block',
    /** (DeploySshUnblockInput) -> string[] (problems); Admin. */
    unblock: 'deploySshGuard:unblock',
    /** (DeploySshUnblockInput) -> string[] problems; Admin. Lets the address in and resets its count (T034). */
    forgive: 'deploySshGuard:forgive',
    /** (DeploySshGuardSettingsInput) -> DeploySshGuardSaveResult; Admin. */
    saveSettings: 'deploySshGuard:saveSettings',
    /** (DeploySshAutoBlockInput) -> SshGuardSaveResult; Owner, may need a step-up. */
    saveAutoBlock: 'deploySshGuard:saveAutoBlock',
    /** (DeploySshSignInsInput) -> SshSignInsInfo: the newest sign-ins, or one address's (T033). */
    signIns: 'deploySshGuard:signIns',
    /** (DeploySshSignInSettingsInput) -> DeploySshSignInSaveResult; Owner, may need a step-up (T033). */
    saveSignInSettings: 'deploySshGuard:saveSignInSettings',
  },
  /**
   * Files changed on a website since its deployed release (T032). Every role reads; Operators
   * start a check; Admins read a changed file and mark paths as expected, with a reason.
   */
  deploySiteFiles: {
    /** (DeploySiteFilesInput) -> SiteFilesInfo. */
    status: 'deploySiteFiles:status',
    /** (DeploySiteFilesInput) -> JobInfo; Operator. */
    check: 'deploySiteFiles:check',
    /** (DeploySiteFilePreviewInput) -> SiteFilePreview; Admin. */
    preview: 'deploySiteFiles:preview',
    /** (DeploySiteFilesExpectInput) -> ExpectSiteFilesResult; Admin. */
    expect: 'deploySiteFiles:expect',
    /** (DeploySiteFileUnexpectInput) -> SiteFilesInfo; Admin. */
    unexpect: 'deploySiteFiles:unexpect',
  },
  /**
   * The malware scan of a website (T036). Every role reads the findings; Operators scan; Admins
   * quarantine, restore and mark files as not malware; Owners delete a quarantined file for good
   * with a fresh step-up.
   */
  deployMalwareScan: {
    /** (DeployMalwareInput) -> MalwareScanInfo. */
    status: 'deployMalwareScan:status',
    /** (DeployMalwareInput) -> JobInfo; Operator. */
    scan: 'deployMalwareScan:scan',
    /** (DeployMalwareQuarantineInput) -> MalwareActionResult; Admin. */
    quarantine: 'deployMalwareScan:quarantine',
    /** (DeployMalwareQuarantinedInput) -> MalwareActionResult; Admin. */
    restore: 'deployMalwareScan:restore',
    /** (DeployMalwareDeleteInput) -> MalwareActionResult; Owner with a step-up. */
    remove: 'deployMalwareScan:remove',
    /** (DeployMalwareIgnoreInput) -> MalwareActionResult; Admin. */
    ignore: 'deployMalwareScan:ignore',
    /** (DeployMalwareUnignoreInput) -> MalwareScanInfo; Admin. */
    unignore: 'deployMalwareScan:unignore',
  },
  /**
   * The Server changes card (T037): what changed in the places attackers use to stay on a server.
   * Admins read and check now; "This was me" and Undo need a fresh step-up as well.
   */
  deployServerChanges: {
    /** (DeployServerChangesInput) -> ServerChangesReport; Admin. */
    report: 'deployServerChanges:report',
    /** (DeployServerChangesInput) -> ServerChangesReport; Admin. */
    check: 'deployServerChanges:check',
    /** (DeployServerChangesAcceptInput) -> ServerChangesActionResult; Admin with a step-up. */
    accept: 'deployServerChanges:accept',
    /** (DeployServerChangesUndoInput) -> ServerChangesActionResult; Admin with a step-up. */
    undo: 'deployServerChanges:undo',
  },
  /**
   * Suspicious processes (T038): the evidence the core's process watch kept and a container's
   * live process tree, Admin only, since command lines can hold secrets.
   */
  deployProcessWatch: {
    /** (DeployProcessEvidenceInput) -> ProcessEvidenceReport; Admin. */
    evidence: 'deployProcessWatch:evidence',
    /** (DeployContainerProcessesInput) -> ProcessTreeInfo; Admin. */
    tree: 'deployProcessWatch:tree',
    /** (DeployKillProcessInput) -> ProcessActionResult; Admin. */
    kill: 'deployProcessWatch:kill',
    /** (DeployStopProcessContainerInput) -> ProcessActionResult; Admin. */
    stop: 'deployProcessWatch:stop',
    /** (DeployReviewProcessEvidenceInput) -> ProcessEvidenceReport; Admin. */
    review: 'deployProcessWatch:review',
  },
  /**
   * Shared blocklists (T039): well-known lists of bad addresses the server downloads and nginx
   * refuses. Anyone reads and checks; an Owner with a step-up turns one on or saves its key.
   */
  deployBlocklists: {
    /** (serverId) -> BlocklistsInfo; Viewer. */
    list: 'deployBlocklists:list',
    /** (DeployBlocklistCheckInput) -> BlocklistAddressCheck; Viewer. */
    check: 'deployBlocklists:check',
    /** (DeployBlocklistSourceInput) -> BlocklistsResult; Owner with a step-up. */
    enable: 'deployBlocklists:enable',
    /** (DeployBlocklistSourceInput) -> BlocklistsResult; Admin. */
    disable: 'deployBlocklists:disable',
    /** (DeployBlocklistKeyInput) -> BlocklistsResult; Owner with a step-up. */
    saveKey: 'deployBlocklists:saveKey',
    /** (serverId) -> BlocklistsResult; Admin. */
    refresh: 'deployBlocklists:refresh',
  },
  /**
   * Docker on a server (E06): the engine and its install, containers and their lifecycle, live
   * stats, logs and engine events, a console, and images, volumes, networks and disk use.
   */
  deployDocker: {
    status: 'deployDocker:status',
    install: 'deployDocker:install',
    listContainers: 'deployDocker:listContainers',
    inspect: 'deployDocker:inspect',
    /** Admins, after a step-up: the container's environment values. */
    revealEnv: 'deployDocker:revealEnv',
    act: 'deployDocker:act',
    /** (DeployContainerLimitsInput) -> ContainerDetails: live CPU and memory caps (docker update). */
    setLimits: 'deployDocker:setLimits',
    remove: 'deployDocker:remove',
    /** The last lines of a container's log, collected once. */
    logTail: 'deployDocker:logTail',
    listImages: 'deployDocker:listImages',
    pullImage: 'deployDocker:pullImage',
    removeImage: 'deployDocker:removeImage',
    listVolumes: 'deployDocker:listVolumes',
    removeVolume: 'deployDocker:removeVolume',
    listNetworks: 'deployDocker:listNetworks',
    removeNetwork: 'deployDocker:removeNetwork',
    /** (DeployContainerNetworkInput) -> void; the container joins the network. */
    joinNetwork: 'deployDocker:joinNetwork',
    /** (DeployContainerNetworkInput) -> void; the container leaves the network. */
    leaveNetwork: 'deployDocker:leaveNetwork',
    diskUsage: 'deployDocker:diskUsage',
    prune: 'deployDocker:prune',
    /** (serverId) -> subscription id; every running container's stats arrive on onStats. */
    watchStats: 'deployDocker:watchStats',
    unwatchStats: 'deployDocker:unwatchStats',
    onStats: 'deployDocker:onStats',
    /** (DeployContainerLogsWatchInput) -> subscription id; lines arrive on onLogs. */
    watchLogs: 'deployDocker:watchLogs',
    unwatchLogs: 'deployDocker:unwatchLogs',
    onLogs: 'deployDocker:onLogs',
    /** (serverId) -> subscription id; engine events arrive on onEvents. */
    watchEvents: 'deployDocker:watchEvents',
    unwatchEvents: 'deployDocker:unwatchEvents',
    onEvents: 'deployDocker:onEvents',
    /** (DeployConsoleOpenInput) -> subscription id; the screen arrives on onConsole. */
    openConsole: 'deployDocker:openConsole',
    /** (subscription id, keystrokes) */
    consoleInput: 'deployDocker:consoleInput',
    /** (subscription id, columns, rows) */
    consoleResize: 'deployDocker:consoleResize',
    closeConsole: 'deployDocker:closeConsole',
    onConsole: 'deployDocker:onConsole',
  },
  /**
   * A server's Apps (E07): compose stacks from a project's compose file and environment. Env
   * values stay in the main process; the renderer sees keys only.
   */
  deployStacks: {
    /** (projectId) -> DeployComposeDiscovery, the compose files in the project. */
    discover: 'deployStacks:discover',
    /** (DeployStackPreviewInput) -> DeployStackPreview: services, exposure, risks, env keys. */
    preview: 'deployStacks:preview',
    list: 'deployStacks:list',
    get: 'deployStacks:get',
    files: 'deployStacks:files',
    /** (DeployStackCreateInput) -> DeployStackUploadResult: the app and its first revision. */
    create: 'deployStacks:create',
    /** (DeployStackRevisionInput) -> DeployStackUploadResult: a new revision of an app. */
    upload: 'deployStacks:upload',
    acknowledge: 'deployStacks:acknowledge',
    deploy: 'deployStacks:deploy',
    rollback: 'deployStacks:rollback',
    action: 'deployStacks:action',
    delete: 'deployStacks:delete',
    /** (DeployMakePrivateInput) -> DeployRevisionResult: services moved to 127.0.0.1 (E13). */
    makePrivate: 'deployStacks:makePrivate',
    /** (DeployStackLimitsInput) -> DeployRevisionResult: the live revision with new resource caps. */
    setLimits: 'deployStacks:setLimits',
    /** (DeployStackNetworksInput) -> DeployRevisionResult: the live revision with other joined networks. */
    setNetworks: 'deployStacks:setNetworks',
    /** (DeployLocalUploadInput) -> DeployLocalUploadPlan: a compose folder packed, waiting for approval (E105). */
    prepareLocal: 'deployStacks:prepareLocal',
    /** (approvalId) -> void: the packed folder the user did not approve goes. */
    cancelLocal: 'deployStacks:cancelLocal',
    /** (DeployReleaseListInput) -> DeployReleaseList: GitHub releases with image assets (E105). */
    releases: 'deployStacks:releases',
    /** ({ serverId, repository }) -> ReleaseAccessCheck: how the server reads them on its own. */
    releaseAccess: 'deployStacks:releaseAccess',
    /** (serverId) -> ReleaseTokenInfo[]: the release tokens the server stores, never the tokens. */
    releaseTokens: 'deployStacks:releaseTokens',
    /** (DeployReleaseTokenInput) -> ReleaseTokenInfo: stores a token on the server (Admin, step-up). */
    saveReleaseToken: 'deployStacks:saveReleaseToken',
    /** (DeployReleaseGhTokenInput) -> ReleaseTokenInfo: stores the gh sign-in on the server (Admin, step-up). */
    saveReleaseTokenFromGh: 'deployStacks:saveReleaseTokenFromGh',
    /** (DeployReleaseTokenRemoveInput) -> void (Admin, step-up). */
    removeReleaseToken: 'deployStacks:removeReleaseToken',
    /** main -> renderer: DeployStackUploadProgress while files go up. */
    onUploadProgress: 'deployStacks:onUploadProgress',
  },
  /**
   * A server's App Store (E12): an app installed from the catalog, its update to newer images and
   * its generated passwords revealed (Admins, after a step-up). The main process renders the
   * files itself from what was picked.
   */
  deployAppStore: {
    /** (DeployAppInstallInput) -> DeployAppInstallResult: the app, its revision and deploy job. */
    install: 'deployAppStore:install',
    /** (DeployAppUpdateInput) -> DeployRevisionResult: a copy of the live revision on newer images. */
    update: 'deployAppStore:update',
    /** (DeployAppRevealInput) -> the app's .env as a map of key to value. */
    revealSecrets: 'deployAppStore:revealSecrets',
    /** ({ refresh? }) -> DeployAppReleases: the newest releases of the catalog's images. */
    releases: 'deployAppStore:releases',
  },
  /**
   * Private registries (E08): sign-ins kept on this computer (GitHub packages token, the gh
   * sign-in behind a warning, Docker Hub, custom registries), each app's choice to send them with
   * its deploys, and the write-only credentials stored on a server. No channel returns a secret.
   */
  deployRegistry: {
    list: 'deployRegistry:list',
    /** (token) -> DeployGithubTokenCheck: what GitHub says the token can do. Nothing is saved. */
    checkGithubToken: 'deployRegistry:checkGithubToken',
    saveGithubToken: 'deployRegistry:saveGithubToken',
    githubCliStatus: 'deployRegistry:githubCliStatus',
    saveGithubCli: 'deployRegistry:saveGithubCli',
    saveCredential: 'deployRegistry:saveCredential',
    remove: 'deployRegistry:remove',
    /** (DeployAppRegistryChoice) -> void */
    setAppChoice: 'deployRegistry:setAppChoice',
    /** ({ serverId, stackId?, revision?, images? }) -> DeployRegistryPlan */
    plan: 'deployRegistry:plan',
    serverList: 'deployRegistry:serverList',
    serverSave: 'deployRegistry:serverSave',
    serverRemove: 'deployRegistry:serverRemove',
  },
  /**
   * A server core's Security area: users and roles (Owner), devices and sessions, enrollment
   * codes (made by an Owner, redeemed on another computer) and the audit trail.
   */
  /**
   * The Deploy AI (E09): one run per server on the SSH AI's loop, with the server core as its
   * shell. Progress and live output go to the main window.
   */
  deployAssistant: {
    /** (DeployAssistantStartInput) -> void */
    start: 'deployAssistant:start',
    approve: 'deployAssistant:approve',
    skip: 'deployAssistant:skip',
    answer: 'deployAssistant:answer',
    /** (serverId, text) -> boolean: false when the run is over and nothing was sent. */
    message: 'deployAssistant:message',
    resume: 'deployAssistant:resume',
    stop: 'deployAssistant:stop',
    /** (serverId) -> DeployAssistantState */
    state: 'deployAssistant:state',
    /** (serverId) -> AssistantModeInfo */
    getMode: 'deployAssistant:getMode',
    /** (DeployAssistantModeInput) -> AssistantModeInfo; turning auto-run on needs a step-up. */
    setMode: 'deployAssistant:setMode',
    /** (serverId) -> DeployAssistantChatSummary[], the most recently active first. */
    chats: 'deployAssistant:chats',
    /** (DeployAssistantChatInput) -> SshAgentHistoryRun[] | null, the chat's runs oldest first. */
    chat: 'deployAssistant:chat',
    /** (DeployAssistantChatInput) -> void; refused while the AI works in that chat. */
    deleteChat: 'deployAssistant:deleteChat',
    /** main -> renderer: DeployAssistantProgressEvent */
    onProgress: 'deployAssistant:onProgress',
    /** main -> renderer: DeployAssistantOutputEvent */
    onOutput: 'deployAssistant:onOutput',
  },
  /** The logs center (E09): a systemd unit's journal; the other sources have channels already. */
  deployLogs: {
    /** (DeployJournalWatchInput) -> subscription id; lines arrive on onJournal. */
    watchJournal: 'deployLogs:watchJournal',
    unwatchJournal: 'deployLogs:unwatchJournal',
    /** main -> the window that asked: DeployJournalEvent */
    onJournal: 'deployLogs:onJournal',
  },
  deploySecurity: {
    listUsers: 'deploySecurity:listUsers',
    createUser: 'deploySecurity:createUser',
    setUserRole: 'deploySecurity:setUserRole',
    setUserDisabled: 'deploySecurity:setUserDisabled',
    resetUserPassword: 'deploySecurity:resetUserPassword',
    deleteUser: 'deploySecurity:deleteUser',
    createEnrollmentCode: 'deploySecurity:createEnrollmentCode',
    redeemEnrollmentCode: 'deploySecurity:redeemEnrollmentCode',
    listDevices: 'deploySecurity:listDevices',
    revokeDevice: 'deploySecurity:revokeDevice',
    listSessions: 'deploySecurity:listSessions',
    revokeSession: 'deploySecurity:revokeSession',
    revokeOtherSessions: 'deploySecurity:revokeOtherSessions',
    queryAudit: 'deploySecurity:queryAudit',
    verifyAudit: 'deploySecurity:verifyAudit',
    exportAudit: 'deploySecurity:exportAudit',
  },
  /** The Security center (E15): the checklist, its SSH fixes, backups and restores. */
  deployHardening: {
    checklist: 'deployHardening:checklist',
    previewSsh: 'deployHardening:previewSsh',
    applySsh: 'deployHardening:applySsh',
    confirmSsh: 'deployHardening:confirmSsh',
    revertSsh: 'deployHardening:revertSsh',
    /** The checklist's container port fix and its ignores (T040). */
    previewPortFix: 'deployHardening:previewPortFix',
    applyPortFix: 'deployHardening:applyPortFix',
    ignoreItem: 'deployHardening:ignoreItem',
    unignoreItem: 'deployHardening:unignoreItem',
    /** main -> the main window: the steps of an SSH change. */
    onSshProgress: 'deployHardening:onSshProgress',
    createBackup: 'deployHardening:createBackup',
    pickBackup: 'deployHardening:pickBackup',
    restore: 'deployHardening:restore',
    /** main -> the main window: the steps of a restore. */
    onRestoreProgress: 'deployHardening:onRestoreProgress',
  },
  /**
   * A server's Backups section (E28): the secret key, destinations (with the Google Drive and
   * OneDrive sign-in and the Telegram login), plans with their preview, runs, what each
   * destination holds, downloads to this computer and the restore wizard. Owners only; the
   * changes may need a step-up (`[core:stepUpRequired]`).
   */
  deployServerBackups: {
    getSecret: 'deployServerBackups:getSecret',
    setSecret: 'deployServerBackups:setSecret',
    listDestinations: 'deployServerBackups:listDestinations',
    saveDestination: 'deployServerBackups:saveDestination',
    deleteDestination: 'deployServerBackups:deleteDestination',
    testDestination: 'deployServerBackups:testDestination',
    connectCloudDrive: 'deployServerBackups:connectCloudDrive',
    cancelCloudSignIn: 'deployServerBackups:cancelCloudSignIn',
    startTelegramLogin: 'deployServerBackups:startTelegramLogin',
    continueTelegramLogin: 'deployServerBackups:continueTelegramLogin',
    listPlans: 'deployServerBackups:listPlans',
    savePlan: 'deployServerBackups:savePlan',
    deletePlan: 'deployServerBackups:deletePlan',
    previewPlan: 'deployServerBackups:previewPlan',
    runPlan: 'deployServerBackups:runPlan',
    runNow: 'deployServerBackups:runNow',
    listRuns: 'deployServerBackups:listRuns',
    getRun: 'deployServerBackups:getRun',
    watchRun: 'deployServerBackups:watchRun',
    stopWatchingRun: 'deployServerBackups:stopWatchingRun',
    downloadRun: 'deployServerBackups:downloadRun',
    listStored: 'deployServerBackups:listStored',
    deleteStored: 'deployServerBackups:deleteStored',
    downloadStored: 'deployServerBackups:downloadStored',
    pickFile: 'deployServerBackups:pickFile',
    restore: 'deployServerBackups:restore',
    pendingRestore: 'deployServerBackups:pendingRestore',
    restoreStatus: 'deployServerBackups:restoreStatus',
    bringUp: 'deployServerBackups:bringUp',
    /** main -> the main window: a run as it stands, and its download. */
    onRunProgress: 'deployServerBackups:onRunProgress',
    /** main -> the main window: a restore's steps, and how bringing the server up goes. */
    onRestoreProgress: 'deployServerBackups:onRestoreProgress',
  },
  /**
   * WordPress sites connected through the Runova Connector plugin (E19 to E21): connecting
   * with a key, the site's items and deploy history, and pulling and deploying WordPress projects.
   */
  deployWordPress: {
    listSites: 'deployWordPress:listSites',
    connect: 'deployWordPress:connect',
    disconnect: 'deployWordPress:disconnect',
    /** Pairs a new key onto a connected site, keeping its record, and revokes the old key. */
    changeKey: 'deployWordPress:changeKey',
    updateSettings: 'deployWordPress:updateSettings',
    siteInfo: 'deployWordPress:siteInfo',
    listItems: 'deployWordPress:listItems',
    history: 'deployWordPress:history',
    rollback: 'deployWordPress:rollback',
    audit: 'deployWordPress:audit',
    planPull: 'deployWordPress:planPull',
    pull: 'deployWordPress:pull',
    planDeploy: 'deployWordPress:planDeploy',
    deploy: 'deployWordPress:deploy',
    cancel: 'deployWordPress:cancel',
    createProject: 'deployWordPress:createProject',
    setProjectItems: 'deployWordPress:setProjectItems',
    setProjectIgnore: 'deployWordPress:setProjectIgnore',
    localItems: 'deployWordPress:localItems',
    linkProject: 'deployWordPress:linkProject',
    unlinkProject: 'deployWordPress:unlinkProject',
    localChanges: 'deployWordPress:localChanges',
    remoteFile: 'deployWordPress:remoteFile',
    saveConnectorZip: 'deployWordPress:saveConnectorZip',
    /** Replaces the plugin on a site with the version bundled in this app. */
    updateConnector: 'deployWordPress:updateConnector',
    /** main -> the main window: the steps of a pull, deploy, rollback or new project. */
    onProgress: 'deployWordPress:onProgress',
  },
  /**
   * FTP and SFTP sites (E23): a local deploy folder sent to a folder on a server, changes
   * reviewed before they go. A stored password or passphrase never comes back out.
   */
  deployFiles: {
    // () -> FileSite[]
    list: 'deployFiles:list',
    // (siteId) -> FileSite | null
    get: 'deployFiles:get',
    // (FileSiteInput) -> FileSite
    create: 'deployFiles:create',
    // (siteId, FileSiteInput) -> FileSite; a left-out secret keeps the stored one
    update: 'deployFiles:update',
    // (siteId) -> void; files on the server are not touched
    remove: 'deployFiles:remove',
    // (FilesTestInput) -> FilesTestResult
    test: 'deployFiles:test',
    // (FilesBrowseInput) -> FilesBrowseResult
    browseRemote: 'deployFiles:browseRemote',
    // (defaultPath | null) -> string | null
    pickLocalFolder: 'deployFiles:pickLocalFolder',
    // (patterns: string[]) -> { ok: true } | { ok: false, line, reason }
    validateIgnore: 'deployFiles:validateIgnore',
    // (siteId) -> FilesChangesSnapshot; keeps the folder watched for this window until unsubscribe
    subscribe: 'deployFiles:subscribe',
    unsubscribe: 'deployFiles:unsubscribe',
    // (siteId) -> FilesChangesSnapshot, walked again now
    changes: 'deployFiles:changes',
    // (FilesPlanInput) -> FilesPlanView, after reading the server
    plan: 'deployFiles:plan',
    // (FilesDeployInput) -> FilesRunResult
    deploy: 'deployFiles:deploy',
    // (siteId) -> void
    cancel: 'deployFiles:cancel',
    // (siteId) -> FilesHistoryEntry[], newest first
    history: 'deployFiles:history',
    // (siteId) -> void; the next deploy is a first deploy again
    forgetBase: 'deployFiles:forgetBase',
    // (siteId, enabled) -> FileSite
    setDeployOnSave: 'deployFiles:setDeployOnSave',
    // (siteId) -> SshHostKeyStatus, for a site with an SFTP login of its own
    hostKeyStatus: 'deployFiles:hostKeyStatus',
    // (siteId, fingerprint) -> void; read again from the server before it is stored
    trustHostKey: 'deployFiles:trustHostKey',
    // (siteId, fingerprint256) -> void; read again from the server before it is pinned
    trustCertificate: 'deployFiles:trustCertificate',
    /** main -> renderer: FilesChangesSnapshot for a subscribed site. */
    onChanges: 'deployFiles:onChanges',
    /** main -> renderer: FilesProgressEvent while a deploy runs. */
    onProgress: 'deployFiles:onProgress',
    /** main -> renderer: FilesRunResult once a deploy ends, Deploy on save included. */
    onRunFinished: 'deployFiles:onRunFinished',
    /** main -> renderer: FilesNeedsReviewEvent when Deploy on save stops for the user, or clears. */
    onNeedsReview: 'deployFiles:onNeedsReview',
    /** main -> renderer: FilesSitesChangedEvent after any change to the site list. */
    onSitesChanged: 'deployFiles:onSitesChanged',
  },
  /** The Deploy section's Cloudflare page: the API token, zones, DNS, settings, rules, Turnstile. */
  cloudflare: {
    status: 'cloudflare:status',
    saveToken: 'cloudflare:saveToken',
    checkToken: 'cloudflare:checkToken',
    removeToken: 'cloudflare:removeToken',
    listZones: 'cloudflare:listZones',
    cloudflareAccounts: 'cloudflare:cloudflareAccounts',
    createZone: 'cloudflare:createZone',
    checkActivation: 'cloudflare:checkActivation',
    listRecords: 'cloudflare:listRecords',
    createRecord: 'cloudflare:createRecord',
    updateRecord: 'cloudflare:updateRecord',
    deleteRecord: 'cloudflare:deleteRecord',
    zoneSettings: 'cloudflare:zoneSettings',
    changeSetting: 'cloudflare:changeSetting',
    botSettings: 'cloudflare:botSettings',
    changeBotSetting: 'cloudflare:changeBotSetting',
    purgeCache: 'cloudflare:purgeCache',
    listCustomRules: 'cloudflare:listCustomRules',
    createCustomRule: 'cloudflare:createCustomRule',
    setCustomRuleEnabled: 'cloudflare:setCustomRuleEnabled',
    updateCustomRule: 'cloudflare:updateCustomRule',
    deleteCustomRule: 'cloudflare:deleteCustomRule',
    listAccessRules: 'cloudflare:listAccessRules',
    createAccessRule: 'cloudflare:createAccessRule',
    deleteAccessRule: 'cloudflare:deleteAccessRule',
    planPointDomain: 'cloudflare:planPointDomain',
    pointDomain: 'cloudflare:pointDomain',
    listTurnstileWidgets: 'cloudflare:listTurnstileWidgets',
    createTurnstileWidget: 'cloudflare:createTurnstileWidget',
    updateTurnstileWidget: 'cloudflare:updateTurnstileWidget',
    deleteTurnstileWidget: 'cloudflare:deleteTurnstileWidget',
    turnstileSecret: 'cloudflare:turnstileSecret',
    rotateTurnstileSecret: 'cloudflare:rotateTurnstileSecret',
  },
  /** reCAPTCHA keys on the Deploy page (E40): Google sign-in, the project and its keys. */
  deployRecaptcha: {
    status: 'deployRecaptcha:status',
    signIn: 'deployRecaptcha:signIn',
    cancelSignIn: 'deployRecaptcha:cancelSignIn',
    removeAccount: 'deployRecaptcha:removeAccount',
    listProjects: 'deployRecaptcha:listProjects',
    createProject: 'deployRecaptcha:createProject',
    prepareProject: 'deployRecaptcha:prepareProject',
    listKeys: 'deployRecaptcha:listKeys',
    createKey: 'deployRecaptcha:createKey',
    updateKey: 'deployRecaptcha:updateKey',
    deleteKey: 'deployRecaptcha:deleteKey',
    secret: 'deployRecaptcha:secret',
    usage: 'deployRecaptcha:usage',
    /** main -> renderer: RecaptchaSetupProgress while a project is made ready. */
    onProgress: 'deployRecaptcha:onProgress',
  },
  /** Cloudflare work on one server (E14): origin lock, Origin CA certificates, DNS-01 tokens. */
  cloudflareServer: {
    originLock: 'cloudflareServer:originLock',
    previewOriginLock: 'cloudflareServer:previewOriginLock',
    applyOriginLock: 'cloudflareServer:applyOriginLock',
    originCertificate: 'cloudflareServer:originCertificate',
    dnsTokens: 'cloudflareServer:dnsTokens',
    provisionDnsToken: 'cloudflareServer:provisionDnsToken',
    removeDnsToken: 'cloudflareServer:removeDnsToken',
  },
  /** The Cloudflare Tunnel on one server (E95). */
  cloudflareTunnel: {
    status: 'cloudflareTunnel:status',
    plan: 'cloudflareTunnel:plan',
    setUp: 'cloudflareTunnel:setUp',
    route: 'cloudflareTunnel:route',
    closePorts: 'cloudflareTunnel:closePorts',
    previewSsh: 'cloudflareTunnel:previewSsh',
    probeSsh: 'cloudflareTunnel:probeSsh',
    applySsh: 'cloudflareTunnel:applySsh',
    previewOff: 'cloudflareTunnel:previewOff',
    turnOff: 'cloudflareTunnel:turnOff',
    cleanUp: 'cloudflareTunnel:cleanUp',
    joinMesh: 'cloudflareTunnel:joinMesh',
    breakGlass: 'cloudflareTunnel:breakGlass',
  },
  /** Secure access (E186): the domain, the tunnel and the firewall with one button. */
  secureAccess: {
    /** (serverId) -> SecureAccessPlan: how it stands and what turning it on would do. */
    plan: 'secureAccess:plan',
    /** (serverId) -> SecureAccessPlan, after a new check of the domain from this computer. */
    check: 'secureAccess:check',
    /** (SecureAccessNameInput) -> SecureAccessNameCheck: whether the name is free. */
    checkName: 'secureAccess:checkName',
    /** (SecureAccessStartInput) -> SecureAccessRun; Owner, may need a step-up. */
    start: 'secureAccess:start',
    /** (SecureAccessOffInput) -> SecureAccessRun: off, or a stopped run undone. */
    turnOff: 'secureAccess:turnOff',
    /** (serverId) -> the run going on or the last one, or null. */
    status: 'secureAccess:status',
    /** main -> renderer: SecureAccessRun, at every step. */
    onChanged: 'secureAccess:changed',
  },
  /** The email code gate (E96): Cloudflare Access with a one-time PIN in front of a hostname. */
  cloudflareEmailGate: {
    plan: 'cloudflareEmailGate:plan',
    find: 'cloudflareEmailGate:find',
    prepare: 'cloudflareEmailGate:prepare',
    save: 'cloudflareEmailGate:save',
    remove: 'cloudflareEmailGate:remove',
    letThisComputerThrough: 'cloudflareEmailGate:letThisComputerThrough',
    proxy: 'cloudflareEmailGate:proxy',
  },
  /** The workspace Pull request tab: the current branch's PR, its checks, review and merge. */
  pullRequests: {
    status: 'pullRequests:status',
    suggestText: 'pullRequests:suggestText',
    comment: 'pullRequests:comment',
    replyThread: 'pullRequests:replyThread',
    resolveThread: 'pullRequests:resolveThread',
    markReady: 'pullRequests:markReady',
    merge: 'pullRequests:merge',
    cleanup: 'pullRequests:cleanup',
    localReview: 'pullRequests:localReview',
    /** A structured AI review of a pull request someone asked the user to review. */
    requestedReview: 'pullRequests:requestedReview',
    /** Stops a suggestText, localReview or requestedReview run by its request id. */
    cancelAi: 'pullRequests:cancelAi',
  },
  /** GitLab servers the user connected (E137), and the projects on them. Tokens never come back. */
  gitlab: {
    /** (GitlabTokenCheckInput) -> GitlabTokenCheck. Nothing is saved. */
    checkToken: 'gitlab:checkToken',
    connect: 'gitlab:connect',
    list: 'gitlab:list',
    remove: 'gitlab:remove',
    /** (connectionId) -> GitlabNamespace[]: the user, then the groups they can create projects in. */
    namespaces: 'gitlab:namespaces',
    lookupProject: 'gitlab:lookupProject',
    createProject: 'gitlab:createProject',
    /**
     * (address) -> RemoteHome: where a typed address leads. A host nobody named is asked whether
     * it runs GitLab, so a self-hosted one is known before it is connected.
     */
    whereIs: 'gitlab:whereIs',
    /** (projectId) -> ProjectForgeHome: the host of the project's remote, without reading it. */
    projectHost: 'gitlab:projectHost',
    /** main -> windows, after a connection was added, replaced, removed or unlocked. */
    onChanged: 'gitlab:onChanged',
  },
  /** The GitHub view of the source control panel: the repo, its PRs, issues and releases. */
  github: {
    overview: 'github:overview',
    pullRequests: 'github:pullRequests',
    issues: 'github:issues',
    releases: 'github:releases',
    release: 'github:release',
    createIssue: 'github:createIssue',
    setIssueState: 'github:setIssueState',
    /** Pull requests waiting on the user's review, in the project's repo or everywhere. */
    reviewRequests: 'github:reviewRequests',
    reviewPullRequest: 'github:reviewPullRequest',
    /** Posts one review (line comments and a summary) on any repository's pull request. */
    submitReview: 'github:submitReview',
    /** (projectId) -> GithubNotifications of the project's host: GitHub's, or GitLab's To-Do list. */
    notifications: 'github:notifications',
    markNotificationRead: 'github:markNotificationRead',
    markNotificationsRead: 'github:markNotificationsRead',
  },
  /**
   * The in-app notification inbox. Distinct from the `notifications` group above,
   * which is about sending a notification out (Telegram, the desktop companion).
   */
  appNotifications: {
    list: 'appNotifications:list',
    markRead: 'appNotifications:markRead',
    markAllRead: 'appNotifications:markAllRead',
    remove: 'appNotifications:remove',
    unreadCount: 'appNotifications:unreadCount',
    /** main -> every renderer: something was added to or changed in the inbox. */
    onChanged: 'appNotifications:onChanged',
  },
  /**
   * Dependency alerts (E51): what the server's daily checks found in each project, the account's
   * alert settings, project mutes and the Telegram link. The packages go up from main by itself.
   */
  dependencyAlerts: {
    summary: 'dependencyAlerts:summary',
    refresh: 'dependencyAlerts:refresh',
    settings: 'dependencyAlerts:settings',
    updateSettings: 'dependencyAlerts:updateSettings',
    mute: 'dependencyAlerts:mute',
    telegramLink: 'dependencyAlerts:telegramLink',
    telegramConnect: 'dependencyAlerts:telegramConnect',
    telegramUnlink: 'dependencyAlerts:telegramUnlink',
    /** main -> every renderer: the findings changed (a check ran, a setting or a mute changed). */
    onChanged: 'dependencyAlerts:onChanged',
  },
  /** Boards, a task manager for teams (E143): the website's board routes, asked by main. */
  boards: {
    request: 'boards:request',
    upload: 'boards:upload',
    download: 'boards:download',
    liveState: 'boards:liveState',
    /** main -> every renderer: a board changed, or the live connection came or went. */
    onLive: 'boards:onLive',
  },
  /** Runova Mail (E161): mail servers this computer is connected to, and putting one on a server. */
  mail: {
    canInstall: 'mail:canInstall',
    servers: 'mail:servers',
    request: 'mail:request',
    signIn: 'mail:signIn',
    remove: 'mail:remove',
    install: 'mail:install',
    update: 'mail:update',
    /** main -> renderer: a server came, went, got an address or wants a new sign-in. */
    onChanged: 'mail:onChanged',
    /** main -> renderer: a step of an install began or ended. */
    onInstall: 'mail:onInstall',
    /** main -> renderer: an update went on to its next step. */
    onUpdate: 'mail:onUpdate',
  },
  /** Git worktrees: a folder and branch per task, each with a workspace of its own. */
  worktrees: {
    list: 'worktrees:list',
    defaults: 'worktrees:defaults',
    suggestPath: 'worktrees:suggestPath',
    create: 'worktrees:create',
    previewCopy: 'worktrees:previewCopy',
    copyFiles: 'worktrees:copyFiles',
    removePreflight: 'worktrees:removePreflight',
    remove: 'worktrees:remove',
    mergePreflight: 'worktrees:mergePreflight',
    merge: 'worktrees:merge',
    mergeBaseIn: 'worktrees:mergeBaseIn',
    prune: 'worktrees:prune',
    suggestBranch: 'worktrees:suggestBranch',
    cancelSuggestBranch: 'worktrees:cancelSuggestBranch',
    pickLocation: 'worktrees:pickLocation',
    /** main -> every renderer: a project's worktrees were added, removed or changed. */
    onChanged: 'worktrees:onChanged',
  },
  git: {
    status: 'git:status',
    listFiles: 'git:listFiles',
    changeSummary: 'git:changeSummary',
    fetch: 'git:fetch',
    pull: 'git:pull',
    push: 'git:push',
    sync: 'git:sync',
    createBranch: 'git:createBranch',
    checkoutBranch: 'git:checkoutBranch',
    setDefaultBranch: 'git:setDefaultBranch',
    renameBranch: 'git:renameBranch',
    deleteBranch: 'git:deleteBranch',
    branchHistory: 'git:branchHistory',
    commit: 'git:commit',
    tags: 'git:tags',
    createTag: 'git:createTag',
    suggestTag: 'git:suggestTag',
    cancelSuggestTag: 'git:cancelSuggestTag',
    applyVersion: 'git:applyVersion',
    cancelApplyVersion: 'git:cancelApplyVersion',
    onApplyVersionLog: 'git:onApplyVersionLog',
    swapVersionFile: 'git:swapVersionFile',
    writeVersionHunks: 'git:writeVersionHunks',
    suggestBranchName: 'git:suggestBranchName',
    cancelSuggestBranchName: 'git:cancelSuggestBranchName',
    suggestCommitMessage: 'git:suggestCommitMessage',
    cancelSuggestCommitMessage: 'git:cancelSuggestCommitMessage',
    createPullRequest: 'git:createPullRequest',
    init: 'git:init',
    githubAccount: 'git:githubAccount',
    githubAvatar: 'git:githubAvatar',
    githubActivity: 'git:githubActivity',
    githubNotifications: 'git:githubNotifications',
    githubMarkNotificationRead: 'git:githubMarkNotificationRead',
    githubMarkNotificationsRead: 'git:githubMarkNotificationsRead',
    lookupGithubRepo: 'git:lookupGithubRepo',
    createGithubRepo: 'git:createGithubRepo',
    connectRemote: 'git:connectRemote',
    detectRemote: 'git:detectRemote',
    startClone: 'git:startClone',
    cloneJobs: 'git:cloneJobs',
    cancelClone: 'git:cancelClone',
    dismissClone: 'git:dismissClone',
    // main -> renderer: every background clone, sent whole whenever one changes
    onCloneJobs: 'git:onCloneJobs',
    watchRepo: 'git:watchRepo',
    unwatchRepo: 'git:unwatchRepo',
    // main -> renderer: the repo moved on disk (commit, checkout, merge, fetch, stage)
    onRepoChanged: 'git:onRepoChanged',
    workspaceState: 'git:workspaceState',
    watchWorkingTree: 'git:watchWorkingTree',
    unwatchWorkingTree: 'git:unwatchWorkingTree',
    stage: 'git:stage',
    unstage: 'git:unstage',
    discard: 'git:discard',
    undoDiscard: 'git:undoDiscard',
    applyLines: 'git:applyLines',
    resolveConflict: 'git:resolveConflict',
    resolveConflictWithAi: 'git:resolveConflictWithAi',
    cancelResolveConflictWithAi: 'git:cancelResolveConflictWithAi',
    abortOperation: 'git:abortOperation',
    commitStaged: 'git:commitStaged',
    stashPush: 'git:stashPush',
    stashList: 'git:stashList',
    stashPop: 'git:stashPop',
    stashApply: 'git:stashApply',
    stashDrop: 'git:stashDrop',
    fileDiff: 'git:fileDiff',
    writeWorkingFile: 'git:writeWorkingFile',
    commitFiles: 'git:commitFiles',
    commitFileDiff: 'git:commitFileDiff',
    fileImage: 'git:fileImage',
    commitFileImage: 'git:commitFileImage',
    // main -> renderer: (projectId, WorkspaceGitState) whenever a watched working tree changes
    onWorkspaceState: 'git:onWorkspaceState',
  },
  terminalClipboard: {
    saveImage: 'terminalClipboard:saveImage',
    read: 'terminalClipboard:read',
    previewImage: 'terminalClipboard:previewImage',
  },
  browser: {
    /** (webContentsId, rect, viewport) -> BrowserElementShot | null: a crop of a picked element. */
    captureElement: 'browser:captureElement',
    /** main -> renderer: a browser key pressed while a page had focus (BrowserGuestShortcut). */
    onGuestShortcut: 'browser:guestShortcut',
    /** main -> renderer: a page asked for a new window (BrowserOpenInNewTab). */
    onOpenInNewTab: 'browser:openInNewTab',
  },
  power: {
    // () -> KeepAwakeStatus
    keepAwakeStatus: 'power:keepAwakeStatus',
    // (mode) -> KeepAwakeStatus: stores the choice and applies it
    setKeepAwake: 'power:setKeepAwake',
    // main -> renderer: the keep-awake state changed
    onKeepAwake: 'power:onKeepAwake',
  },

  agents: {
    sync: 'agents:sync',
    // (StatusBarFeed) -> void
    statusBarFeed: 'agents:statusBarFeed',
    setViewing: 'agents:setViewing',
    acknowledge: 'agents:acknowledge',
    list: 'agents:list',
    statusHookSettings: 'agents:statusHookSettings',
    runInfos: 'agents:runInfos',
    // (sessionId) -> AgentContextUsage | null: how full a Claude Code tab's context window is now
    contextUsage: 'agents:contextUsage',
    // The model and effort each CLI was last actually running on, kept across restarts
    lastRunInfoByCli: 'agents:lastRunInfoByCli',
    // (projectId) -> AgentHistorySession[]: past conversations from every supported CLI in its folder
    history: 'agents:history',
    // (provider, conversationId) -> AgentSessionUsage: tokens and estimated cost of a past conversation
    sessionUsage: 'agents:sessionUsage',
    // (projectId, days | null) -> ProjectUsageReport: what a project's conversations used, its worktrees included
    projectUsage: 'agents:projectUsage',
    // main -> renderer: AgentRunInfoMap of sessions whose model or effort just changed
    onRunInfo: 'agents:onRunInfo',
    // main -> renderer: AgentStatusMap of sessions whose status just changed
    onStatus: 'agents:onStatus',
    // () -> AutoContinuePendingMap: every "continue" scheduled after a limit or network error
    autoContinuePending: 'agents:autoContinuePending',
    // (sessionId) -> void: drops the continue scheduled for that tab
    cancelAutoContinue: 'agents:cancelAutoContinue',
    // main -> renderer: AutoContinuePendingMap of tabs whose scheduled continue changed
    onAutoContinue: 'agents:onAutoContinue',
  },
  agentChat: {
    // (ChatSessionSpec) -> ChatSubscribeResult: the transcript so far of a tab shown as a chat
    subscribe: 'agentChat:subscribe',
    // (sessionId) -> void: the tab left the chat view, so its transcript is no longer read
    unsubscribe: 'agentChat:unsubscribe',
    // main -> renderer: ChatAppend with the lines the CLI added since
    onAppend: 'agentChat:onAppend',
  },
  // The Database section (E45). Passwords go in, and come back out only through revealSignIn.
  database: {
    // () -> DatabaseConnection[]
    listConnections: 'database:listConnections',
    // (DatabaseSaveInput) -> DatabaseConnection
    saveConnection: 'database:saveConnection',
    // (connectionId) -> void, closing its open sessions first
    removeConnection: 'database:removeConnection',
    // (DatabaseDiscoverInput) -> DatabaseDiscovery: database containers on a server or here
    discover: 'database:discover',
    // (DatabaseConnectCandidateInput) -> DatabaseConnectResult: one-click connect to a container
    connectCandidate: 'database:connectCandidate',
    // (DatabaseConnectCandidateInput) -> DatabaseSignIns: every sign-in the container's project
    // writes down (its owner, the project's .env, the apps' URLs), without passwords
    listSignIns: 'database:listSignIns',
    // (DatabaseSignInInput) -> DatabaseConnectResult
    connectSignIn: 'database:connectSignIn',
    // (DatabaseSignInInput) -> DatabaseRevealedSignIn: the one call a password comes back from,
    // made only when the user presses Show
    revealSignIn: 'database:revealSignIn',
    // (connectionId, password?) -> DatabaseConnectResult
    connect: 'database:connect',
    // (sessionId) -> void
    disconnect: 'database:disconnect',
    // (DbListObjectsInput) -> DbObjectNode[]
    listObjects: 'database:listObjects',
    // (sessionId, DbObjectRef) -> DbTableDescription
    describe: 'database:describe',
    // (DbReadRowsInput) -> DbRowsPage
    readRows: 'database:readRows',
    // (DbQueryInput) -> DbQueryOutcome
    query: 'database:query',
    // (DbRowEditsInput) -> DbRowEditsOutcome: the grid's edits, run with bound parameters
    applyRowEdits: 'database:applyRowEdits',
    // (sessionId, queryId) -> boolean
    cancelQuery: 'database:cancelQuery',
    // (sessionId) -> DbSetting[]
    settings: 'database:settings',
    // (sessionId) -> DbUser[]
    users: 'database:users',
    // (DbAiContextInput) -> DbAiContext: the schema (and sample rows if allowed) for the AI
    aiContext: 'database:aiContext',
    // (DbDiagramInput) -> DbSchemaGraph: tables, columns and foreign keys for the diagram
    schemaGraph: 'database:schemaGraph',
    // (DbHealthInput) -> DbHealthReport: index fragmentation and free space
    health: 'database:health',
    // (connectionId) -> DatabaseBackupFile[]
    listBackups: 'database:listBackups',
    // (connectionId) -> DatabaseBackupFile, once the engine's own tool finished
    backup: 'database:backup',
    // (connectionId, fileName) -> void
    restore: 'database:restore',
    // (connectionId) -> boolean: restores from a file picked in a dialog; false when cancelled
    restoreFromFile: 'database:restoreFromFile',
    // (connectionId, fileName) -> void
    removeBackup: 'database:removeBackup',
    // (connectionId, fileName) -> void: shows the file in the system file manager
    revealBackup: 'database:revealBackup',
    // main -> renderer: DatabaseBackupProgress
    onBackupProgress: 'database:onBackupProgress',
  },
  apiClient: {
    listCollections: 'apiClient:listCollections',
    getCollection: 'apiClient:getCollection',
    createCollection: 'apiClient:createCollection',
    renameCollection: 'apiClient:renameCollection',
    removeCollection: 'apiClient:removeCollection',
    saveRequest: 'apiClient:saveRequest',
    createFolder: 'apiClient:createFolder',
    removeItem: 'apiClient:removeItem',
    // (ExecuteApiRequestInput) -> ApiExecutionResult, once the request finished or failed
    execute: 'apiClient:execute',
    // (requestId) -> boolean: stops a request started by execute
    cancel: 'apiClient:cancel',
  },
  packages: {
    list: 'packages:list',
    update: 'packages:update',
    // (projectId, RuntimeUpdateRequest) -> RuntimeUpdateResult: moves an SDK constraint, target
    // framework or runtime pin to its latest version
    updateRuntime: 'packages:updateRuntime',
    // main -> renderer: per-package progress while an update batch runs
    onUpdateProgress: 'packages:onUpdateProgress',
  },
  // Project clean-up (E49): what a project weighs, and deleting what it can rebuild.
  projectCleanup: {
    // (projectId, requestId) -> ProjectCleanupScan: walks the project folder and its worktrees
    scan: 'projectCleanup:scan',
    // (requestId) -> boolean: stops a scan or a removal that is running
    cancel: 'projectCleanup:cancel',
    // (projectId, requestId, CleanupRemoveItem[]) -> CleanupRemoveResult
    remove: 'projectCleanup:remove',
    // main -> renderer: CleanupScanEvent while a scan runs
    onScanEvent: 'projectCleanup:onScanEvent',
    // main -> renderer: CleanupRemoveEvent while a removal runs
    onRemoveEvent: 'projectCleanup:onRemoveEvent',
  },
  // Disk Cleanup (E50): the caches package managers and developer tools keep, what they take, and
  // removing old versions or everything. The window names caches, scans and items by id, never by
  // path.
  systemCleanup: {
    // () -> SystemCleanupStatus: whether it is on (it is off in a test run with no sandbox)
    status: 'systemCleanup:status',
    // (requestId, CacheProviderId[]?) -> SystemCleanupScan: finds the caches and measures them,
    // all of them or just the ones named
    scan: 'systemCleanup:scan',
    // (requestId) -> boolean: stops a scan or a clean-up that is running
    cancel: 'systemCleanup:cancel',
    // (requestId, scanId, CleanSelection) -> CleanResult: removes what the choice names, from the
    // scan with that id
    clean: 'systemCleanup:clean',
    // (CacheProviderId) -> boolean: shows the folder a cache lives in
    reveal: 'systemCleanup:reveal',
    // main -> renderer: SystemScanEvent while a scan runs
    onScanEvent: 'systemCleanup:onScanEvent',
    // main -> renderer: SystemCleanEvent while a clean-up runs
    onCleanEvent: 'systemCleanup:onCleanEvent',
  },
  // Runner cleanup (E104): what a self-hosted runner's machine holds that can go (old job
  // checkouts, logs, old runner versions, abandoned runners, Docker leftovers, package caches),
  // removing it, and a scheduled job on that machine that does it. The window names a machine
  // link, a scan id and item ids, never a path.
  runnerCleanup: {
    // (RunnerMachineLink) -> RunnerCleanupScanResult
    scan: 'runnerCleanup:scan',
    // (RunnerCleanupCleanRequest) -> RunnerCleanupCleanResult
    clean: 'runnerCleanup:clean',
    // (RunnerMachineLink) -> boolean: stops a scan that is running on that machine
    cancel: 'runnerCleanup:cancel',
    // (RunnerMachineLink, RunnerCleanupSchedule) -> RunnerCleanupScheduleResult
    saveSchedule: 'runnerCleanup:saveSchedule',
    // (RunnerMachineLink) -> RunnerCleanupScheduleResult
    removeSchedule: 'runnerCleanup:removeSchedule',
    // main -> renderer: RunnerCleanupProgress while a scan or a cleanup runs
    onProgress: 'runnerCleanup:onProgress',
  },
} as const;

package com.runovahq.app.ui

import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import uniffi.runova_ffi.DashboardScreen
import uniffi.runova_ffi.ProjectPageView
import uniffi.runova_ffi.projectPageSample
import uniffi.runova_ffi.AccountItem
import uniffi.runova_ffi.AccountsView
import uniffi.runova_ffi.PushLabelView
import uniffi.runova_ffi.AccountScreen
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.CodesScreen
import uniffi.runova_ffi.ProjectAgentView
import uniffi.runova_ffi.ProjectCiView
import uniffi.runova_ffi.ProjectListView
import uniffi.runova_ffi.TaskSplitView
import uniffi.runova_ffi.TasksScreen
import uniffi.runova_ffi.TeamSample
import uniffi.runova_ffi.TeamsScreen
import uniffi.runova_ffi.demoTeamsSample
import uniffi.runova_ffi.AuthState
import uniffi.runova_ffi.AutoFixSessionView
import uniffi.runova_ffi.AutoLock
import uniffi.runova_ffi.AutoLockChoice
import uniffi.runova_ffi.BiometricKind
import uniffi.runova_ffi.BoardPanel
import uniffi.runova_ffi.BoardSample
import uniffi.runova_ffi.BoardViewKind
import uniffi.runova_ffi.BoardsPlace
import uniffi.runova_ffi.BoardsScreen
import uniffi.runova_ffi.demoBoardsSample
import uniffi.runova_ffi.LockScreen
import uniffi.runova_ffi.PasscodeEntryView
import uniffi.runova_ffi.PasscodeKind
import uniffi.runova_ffi.PasscodeSettingsScreen
import uniffi.runova_ffi.PasscodeStep
import uniffi.runova_ffi.PromptsScreen
import uniffi.runova_ffi.ConfirmView
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.CloudflareScreen
import uniffi.runova_ffi.DeployScreen
import uniffi.runova_ffi.ErrorsScreen
import uniffi.runova_ffi.EncryptionScreen
import uniffi.runova_ffi.GitMoreScreen
import uniffi.runova_ffi.GitScreen
import uniffi.runova_ffi.GitTab
import uniffi.runova_ffi.GitToolsScreen
import uniffi.runova_ffi.MonitorFilter
import uniffi.runova_ffi.MonitorSummaryView
import uniffi.runova_ffi.MonitoringScreen
import uniffi.runova_ffi.NotificationsScreen
import uniffi.runova_ffi.PipelinesScreen
import uniffi.runova_ffi.ProjectView
import uniffi.runova_ffi.PasskeySignInView
import uniffi.runova_ffi.ProviderSignInView
import uniffi.runova_ffi.QrSignInView
import uniffi.runova_ffi.RecoveryPhrasesScreen
import uniffi.runova_ffi.RemoteView
import uniffi.runova_ffi.ReceiveScreen
import uniffi.runova_ffi.SendScreen
import uniffi.runova_ffi.StatusScreen
import uniffi.runova_ffi.StudioScreen
import uniffi.runova_ffi.StudioToolsScreen
import uniffi.runova_ffi.SystemView
import uniffi.runova_ffi.TerminalItem
import uniffi.runova_ffi.CliFilter
import uniffi.runova_ffi.CliListView
import uniffi.runova_ffi.CliSort
import uniffi.runova_ffi.cliListSample
import uniffi.runova_ffi.TerminalProcessView
import uniffi.runova_ffi.TerminalView
import uniffi.runova_ffi.VaultLockState
import uniffi.runova_ffi.VaultScreen

val emptyGit = GitScreen(null, false, null, emptyList(), emptyList(), tab = GitTab.CHANGES)
val emptyStatus = StatusScreen(null, false, emptyList(), emptyList(), null, emptyList())
val emptyDashboard = DashboardScreen(false, null, null, emptyList(), emptyList(), emptyList(), null, null, emptyList(), null, emptyList())
val emptyDeploy = DeployScreen(emptyList(), false, null, null, null)
val emptyCloudflare = CloudflareScreen(false, false, null, emptyList(), null, null, null, null, null, null, null, null, null, null, emptyList(), null, null, null, null)
val emptyMonitoring = MonitoringScreen(
    emptyList(), emptyList(), false, null, null,
    MonitorSummaryView("No monitors yet", null, "Uptime, last 24 hours", 0u, 0u, 0u, 0u),
    MonitorFilter.ALL, emptyList(), null, null,
)
val emptyErrors = ErrorsScreen(false, false, emptyList(), null, emptyList(), null, null)
val emptyPipelines = PipelinesScreen(null, false, null, null, null, null, false, false)
val emptyAccount = AccountScreen(null, false, emptyList(), emptyList(), emptyList(), emptyList(), null, null)
val emptyNotifications = NotificationsScreen(emptyList(), 0u, false, emptyList(), false, null)
val emptyVault = VaultScreen(VaultLockState.UNKNOWN, false, false, false, null, emptyList(), null, null, null)

/** The keypad as the core sends it: `filled` of `kind`'s dots, and what to say above them. */
fun entry(
    kind: PasscodeKind = PasscodeKind.PIN4,
    filled: Int = 0,
    title: String = "Enter your passcode",
    error: String? = null,
    shake: Long = 0,
    waitSeconds: Int = 0,
) = PasscodeEntryView(
    kind = kind,
    length = when (kind) {
        PasscodeKind.PIN4 -> 4u
        PasscodeKind.PIN6 -> 6u
        PasscodeKind.PASSWORD -> 0u
    },
    filled = filled.toUByte(),
    title = title,
    error = error,
    shake = shake.toULong(),
    busy = false,
    waitSeconds = waitSeconds.toUInt(),
)

val noLock = LockScreen(false, false, entry(), null, BiometricKind.NONE, null, false)

fun locked(
    entry: PasscodeEntryView = entry(),
    biometricLabel: String? = null,
    biometricKind: BiometricKind = BiometricKind.NONE,
    confirmForgot: Boolean = false,
) = LockScreen(true, true, entry, biometricLabel, biometricKind, null, confirmForgot)

private val autoLockLabels = listOf(
    AutoLock.IMMEDIATELY to "Right away",
    AutoLock.ONE_MINUTE to "After 1 minute",
    AutoLock.FIVE_MINUTES to "After 5 minutes",
    AutoLock.ONE_HOUR to "After 1 hour",
    AutoLock.FIVE_HOURS to "After 5 hours",
)

fun passcodeScreen(
    open: Boolean = true,
    step: PasscodeStep = PasscodeStep.OFF,
    entry: PasscodeEntryView = entry(title = ""),
    autoLock: AutoLock = AutoLock.ONE_MINUTE,
    lockWithPhone: Boolean = false,
    biometricLabel: String? = null,
    biometricKind: BiometricKind = BiometricKind.NONE,
    biometricOn: Boolean = false,
) = PasscodeSettingsScreen(
    open = open,
    step = step,
    entry = entry,
    autoLock = autoLock,
    autoLockLabel = autoLockLabels.first { it.first == autoLock }.second,
    autoLockChoices = autoLockLabels.map { AutoLockChoice(it.first, it.second) },
    lockWithPhone = lockWithPhone,
    biometricLabel = biometricLabel,
    biometricKind = biometricKind,
    biometricOn = biometricOn,
)

val noPasscode = passcodeScreen(open = false)

/** The recovery phrases screen with nothing scanned (E108). */
val noPhrases = RecoveryPhrasesScreen(emptyList(), null, null, null, null, null)

/** The Send files screen with nothing sent (E113). */
val noSends = SendScreen(emptyList(), emptyList(), null, 0u, null, 0u)

/** Nothing sent to the phone, and it takes files once it knows where (E114). */
val noReceives = ReceiveScreen(true, false, true, emptyList(), emptyList(), 0u, null, 0u)

/** One account on the phone (E118). */
fun accountItem(
    id: Long,
    name: String,
    email: String,
    initials: String,
    tone: Int = 0,
    active: Boolean = false,
    needsSignIn: Boolean = false,
    lastUsed: String = if (active) "In use" else "Used 2d ago",
) = AccountItem(id, name, email, initials, tone.toUByte(), active, needsSignIn, lastUsed)

val workAccount = accountItem(11, "Sam Rivera", "sam@work.test", "SR", tone = 5)
val homeAccount = accountItem(22, "Sam", "sam@home.test", "S", tone = 4, active = true)

/** A phone with one account, which is how every screen test before E118 ran. */
val noAccounts = AccountsView(emptyList(), false, null, null, emptyList())

/** The work and the home account, with home in use. */
val twoAccounts = AccountsView(
    listOf(workAccount, homeAccount),
    false,
    null,
    null,
    listOf(PushLabelView("work-tag-123", "sam@work.test"), PushLabelView("home-tag-456", "sam@home.test")),
)

/** The moment the screen tests look at the list from, so "5m ago" never changes. */
const val FIXED_NOW = 1_800_000_000_000L

/** One place to build what the core publishes, so a new screen changes only this function. */
fun appView(
    auth: AuthState = AuthState.SIGNED_IN,
    systems: List<SystemView> = emptyList(),
    connection: ConnectionView? = null,
    projects: List<ProjectView> = emptyList(),
    projectsLoading: Boolean = false,
    selected: String? = null,
    terminals: List<TerminalItem> = emptyList(),
    cliList: CliListView = cliListSample(terminals, projects, selected, "", CliFilter.ALL, CliSort.STATUS, FIXED_NOW),
    terminal: TerminalView? = null,
    processes: List<TerminalProcessView> = emptyList(),
    git: GitScreen = emptyGit,
    status: StatusScreen = emptyStatus,
    dashboard: DashboardScreen = emptyDashboard,
    vault: VaultScreen = emptyVault,
    deploy: DeployScreen = emptyDeploy,
    cloudflare: CloudflareScreen = emptyCloudflare,
    monitoring: MonitoringScreen = emptyMonitoring,
    errors: ErrorsScreen = emptyErrors,
    pipelines: PipelinesScreen = emptyPipelines,
    account: AccountScreen = emptyAccount,
    notifications: NotificationsScreen = emptyNotifications,
    remote: RemoteView? = null,
    notice: String? = null,
    confirm: ConfirmView? = null,
    error: String? = null,
    phoneFingerprint: String? = null,
    showIntro: Boolean = false,
    appVersion: String = "1.0.0",
    studio: StudioScreen = StudioScreen(false, null, emptyList(), null, null),
    busy: Boolean = false,
    gitTools: GitToolsScreen = GitToolsScreen(null, null, null),
    autoFix: List<AutoFixSessionView> = emptyList(),
    prompts: PromptsScreen = PromptsScreen(null, false, null, null, emptyList(), emptyList(), emptyList()),
    studioTools: StudioToolsScreen = StudioToolsScreen(null, null, null, null),
    gitMore: GitMoreScreen = GitMoreScreen(null, null),
    encryption: EncryptionScreen? = null,
    qrSignIn: QrSignInView? = null,
    passkeySignIn: PasskeySignInView? = null,
    providerSignIn: ProviderSignInView? = null,
    continueInBrowser: String? = null,
    lock: LockScreen = noLock,
    passcode: PasscodeSettingsScreen = noPasscode,
    recoveryPhrases: RecoveryPhrasesScreen = noPhrases,
    send: SendScreen = noSends,
    receive: ReceiveScreen = noReceives,
    accounts: AccountsView = noAccounts,
    demo: Boolean = false,
    tasks: TasksScreen = TasksScreen(null, emptyList(), false, null, null, null, emptyList(), TaskSplitView(false, false, null, emptyList(), null, null, emptyList(), emptyList())),
    teams: TeamsScreen = noTeams,
    boards: BoardsScreen = noBoards,
    archivedProjects: List<ProjectView> = emptyList(),
    projectList: ProjectListView = projectList(projects, archivedProjects),
    // A test that only names the chosen project still gets a page to show it on.
    projectPage: ProjectPageView = projectPageSample(
        projects + archivedProjects + listOfNotNull(
            selected?.takeIf { id -> (projects + archivedProjects).none { it.id == id } }?.let { project(it, "northwind-shop") },
        ),
        terminals,
        selected,
    ),
    codes: CodesScreen = CodesScreen(),
) = AppView(
    auth,
    true,
    systems,
    false,
    connection,
    projects,
    archivedProjects,
    projectList,
    projectsLoading,
    selected,
    cliList,
    terminals,
    false,
    terminal,
    processes,
    git,
    status,
    dashboard,
    vault,
    deploy,
    cloudflare,
    monitoring,
    errors,
    pipelines,
    account,
    notifications,
    remote,
    phoneFingerprint,
    busy,
    notice,
    confirm,
    error,
    showIntro,
    appVersion,
    studio,
    gitTools,
    autoFix,
    prompts,
    studioTools,
    gitMore,
    encryption,
    qrSignIn,
    passkeySignIn,
    providerSignIn,
    continueInBrowser,
    lock,
    passcode,
    recoveryPhrases,
    send,
    receive,
    accounts,
    demo,
    tasks,
    teams,
    boards,
    projectPage,
    codes,
)

/** A project as the core sends it, with what a test does not care about left plain. */
fun project(
    id: String,
    name: String,
    tags: List<String> = emptyList(),
    pinned: Boolean = false,
    hasRepository: Boolean = true,
    iconBgColor: String? = null,
    iconColor: String? = null,
    ci: ProjectCiView? = null,
    description: String = "",
    agentType: String = "claude-code",
    agentLabel: String = "Claude Code",
    archived: Boolean = false,
    icon: String? = null,
) = ProjectView(
    id,
    name,
    tags,
    pinned,
    hasRepository,
    iconBgColor,
    iconColor,
    ci,
    description,
    description.ifBlank { null } ?: tags.joinToString(", ").ifEmpty { null },
    agentType,
    agentLabel,
    archived,
    icon,
)

/** The Projects screen with nothing searched for, as the core draws it. */
fun projectList(
    projects: List<ProjectView>,
    archived: List<ProjectView> = emptyList(),
    showArchived: Boolean = false,
    query: String = "",
    agents: List<ProjectAgentView> = emptyList(),
    agent: String? = null,
    noMatch: String? = null,
    moving: List<String> = emptyList(),
): ProjectListView {
    val pile = if (showArchived) archived else projects
    val shown = if (noMatch != null) emptyList() else pile.filter { agent == null || it.agentType == agent }
    return ProjectListView(
        query,
        showArchived,
        archived.size.toUInt(),
        agents,
        agent,
        shown.filter { it.pinned },
        shown.filterNot { it.pinned },
        if (pile.isEmpty()) null else if (shown.size == pile.size) "${pile.size} project${if (pile.size == 1) "" else "s"}" else "${shown.size} of ${pile.size}",
        noMatch,
        moving,
    )
}

/** The demo's boards on one fixed day, as the core draws them on both phones (E144). */
fun boards(
    place: BoardsPlace = BoardsPlace.HOME,
    board: BoardViewKind? = null,
    panel: BoardPanel? = null,
    editor: Boolean = false,
    card: Boolean = false,
): BoardsScreen = demoBoardsSample(BoardSample(place, board, panel, editor, card))

val noTeams: TeamsScreen by lazy { demoTeamsSample(TeamSample.EMPTY) }

val noBoards: BoardsScreen by lazy { boards().copy(sections = emptyList(), work = null, teams = emptyList(), templates = emptyList()) }

/** A tab of the bar at the foot, so a section's name elsewhere on the screen is not taken for it. */
val inBar = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)

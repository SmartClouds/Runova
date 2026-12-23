package com.runovahq.app.ui

import com.runovahq.app.design.RunovaSegmented
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaBottomBar
import com.runovahq.app.design.RunovaIsland
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaTopBar
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.TabItem
import com.runovahq.app.ui.boards.BoardsOverlay
import com.runovahq.app.ui.boards.BoardsTab
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.ProjectSection
import uniffi.runova_ffi.Section

val DeviceTabs = listOf(
    TabItem("dashboard", "Dashboard", RunovaIcons.Chart),
    TabItem("projects", "Projects", RunovaIcons.Folder),
    TabItem("clis", "CLIs", RunovaIcons.Terminal),
    TabItem("notifications", "Inbox", RunovaIcons.Notifications),
    TabItem("pipelines", "Pipelines", RunovaIcons.Pipelines),
)

/**
 * Where a tab the device screen has not got lands: a project's tab with no project open shows the
 * list to open one from, anything else the dashboard.
 */
private fun fallbackTab(asked: ProjectSection?) = if (asked != null) "projects" else DeviceTabs.first().id

@Composable
fun DeviceShell(
    view: AppView,
    connection: ConnectionView,
    tab: String,
    onTab: (String) -> Unit,
    intents: AppIntents,
) {
    val page = view.projectPage
    val project = page.project
    val asked = projectSectionOf(tab)
    // The page shows once the core has the project, until then the list stays.
    val pageProject = project?.takeIf { asked != null }
    val onPage = pageProject != null
    val section = if (onPage) PROJECT_TAB else (DeviceTabs + MenuSections).firstOrNull { it.id == tab }?.id ?: fallbackTab(asked)
    val projectSection = shownSection(page.sections, asked ?: ProjectSection.CLIS)
    var switching by remember { mutableStateOf(false) }
    // A computer's Vault page opens on its passwords, with the account's codes beside them (E184).
    var vaultPart by rememberSaveable { mutableIntStateOf(0) }
    val menu = rememberSideMenu()
    val go: (String) -> Unit = { next ->
        // Leaving the page lets the project go, so the CLIs tab shows every project again.
        if (asked != null && projectSectionOf(next) == null) intents.openProject(null)
        onTab(next)
    }
    val open: (String, ProjectSection) -> Unit = { id, part ->
        intents.openProject(id)
        onTab(projectTab(part))
    }
    val terminal = view.terminal
    val onShow = when {
        terminal != null -> null
        onPage -> projectSection.shows()
        section == "dashboard" -> Section.DASHBOARD
        section == "clis" -> Section.CLIS
        section == "status" -> Section.STATUS
        section == "vault" -> if (vaultPart == 1) Section.CODES else Section.VAULT
        section == "deploy" -> Section.DEPLOY
        section == "cloudflare" -> Section.CLOUDFLARE
        section == "monitoring" -> Section.MONITORING
        section == "pipelines" -> Section.PIPELINES
        section == "projects" -> Section.PROJECTS
        section == "notifications" -> Section.NOTIFICATIONS
        section == "studio" -> Section.STUDIO
        section == "prompts" -> Section.PROMPTS
        section == "teams" -> Section.TEAMS
        section == "boards" -> Section.BOARDS
        else -> null
    }
    DisposableEffect(onShow) {
        intents.openSection(onShow)
        onDispose { if (onShow != null) intents.openSection(null) }
    }
    if (terminal != null) {
        TerminalScreen(terminal, view.terminalProcesses, view.error, intents)
        return
    }
    if (
        BoardsOverlay(view, intents.boards) ||
        GitOverlay(view, intents) ||
        StatusOverlay(view, intents.status) ||
        VaultOverlay(view, intents.vault) ||
        DeployOverlay(view, intents.deploy) ||
        (section == "cloudflare" && CloudflareOverlay(view, intents.cloudflare)) ||
        (section == "studio" && StudioOverlay(view, intents.studio)) ||
        (onPage && projectSection == ProjectSection.TASKS && TasksOverlay(view, intents.tasks)) ||
        (section == "teams" && TeamsOverlay(view, intents.teams)) ||
        (section == "monitoring" && MonitorOverlay(view, intents.monitoring)) ||
        PipelineOverlay(view, intents.pipelines)
    ) {
        return
    }
    if (pageProject != null) {
        Box(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize()) {
                ProjectTopBar(pageProject, connection.systemName, intents.projects.icon, { go("projects") }, { switching = true })
                ProjectSectionTabs(page.sections, projectSection) { onTab(projectTab(it)) }
                RunovaIsland(Modifier.weight(1f)) {
                    Box(Modifier.weight(1f)) { ProjectSectionBody(view, projectSection, intents) }
                    view.notice?.let { NoticeBar(it, intents.dismissNotice) }
                }
                RunovaBottomBar(DeviceTabs, "projects", go)
            }
            if (switching) {
                ProjectSwitcher(
                    view,
                    intents.projects.icon,
                    onPick = {
                        switching = false
                        intents.openProject(it)
                    },
                    onClose = { switching = false },
                )
            }
            if (projectSection == ProjectSection.CLIS) view.cliList.newCli?.let { NewCliSheet(it, intents.clis) }
        }
        return
    }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            DeviceTopBar(connection, intents, menu::open)
            // After the bar: on any tab but the first the key goes to the first, and only from there
            // does it disconnect. What opens inside a tab is composed after this and answers first.
            BackHandler(enabled = section != DeviceTabs.first().id) { go(DeviceTabs.first().id) }
            RunovaIsland(Modifier.weight(1f).swipesIn(menu)) {
                Box(Modifier.weight(1f)) {
                    when (section) {
                        "dashboard" -> DashboardTab(view, connection, go)
                        "clis" -> ClisScreen(view, intents)
                        "status" -> StatusTab(view, intents.status)
                        "vault" -> Column(Modifier.fillMaxSize()) {
                            RunovaSegmented(
                                listOf("Passwords", "Codes"),
                                vaultPart,
                                { vaultPart = it },
                                Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp),
                            )
                            Box(Modifier.weight(1f)) {
                                if (vaultPart == 1) CodesTab(view, intents.codes, withTitle = false) else VaultTab(view, intents.vault)
                            }
                            view.error?.let { ErrorLine(it, intents.dismissError) }
                        }
                        "deploy" -> DeployTab(view, intents.deploy)
                        "cloudflare" -> CloudflareTab(view, intents.cloudflare)
                        "studio" -> StudioTab(view, intents.studio)
                        "prompts" -> PromptsTab(view, intents.prompts)
                        "teams" -> Column(Modifier.fillMaxSize()) {
                            Box(Modifier.weight(1f)) { TeamsTab(view, intents.teams) }
                            view.error?.let { ErrorLine(it, intents.dismissError) }
                        }
                        "boards" -> BoardsTab(view, intents.boards, withTitle = false)
                        "monitoring" -> MonitoringTab(view, intents.monitoring)
                        "pipelines" -> Column(Modifier.fillMaxSize()) {
                            Box(Modifier.weight(1f)) { PipelinesTab(view, intents.pipelines) }
                            view.error?.let { ErrorLine(it, intents.dismissError) }
                        }
                        "notifications" -> InboxTab(view, intents.notifications, go, showTitle = false)
                        "remote" -> RemoteTab(connection, intents.remote)
                        else -> ProjectsScreen(view, intents, open)
                    }
                }
                view.notice?.let { NoticeBar(it, intents.dismissNotice) }
            }
            // A section from the menu has no tab of its own, so none is marked.
            RunovaBottomBar(DeviceTabs, section, go)
        }
        SideMenuPanel(menu) {
            DeviceMenu(
                connection,
                section,
                onSection = {
                    menu.close()
                    go(it)
                },
                onForget = {
                    menu.close()
                    intents.forgetThisPhone()
                },
                onAbout = {
                    menu.close()
                    intents.openAbout()
                },
            )
        }
    }
}

@Composable
private fun NoticeBar(message: String, onDismiss: () -> Unit) {
    val colors = RunovaTheme.colors
    RunovaText(
        message,
        Modifier
            .fillMaxWidth()
            .background(colors.secondary)
            .clickable(role = Role.Button, onClick = onDismiss)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        style = RunovaType.small,
        color = colors.foreground,
    )
}

@Composable
private fun DeviceTopBar(connection: ConnectionView, intents: AppIntents, onMenu: () -> Unit) {
    val colors = RunovaTheme.colors
    RunovaTopBar(
        connection.systemName,
        subtitle = connection.safetyCode?.let { "Safety code $it" },
        onBack = intents.disconnect,
        trailing = {
            RunovaBadge(
                if (connection.direct == true) "Direct" else "Relay",
                if (connection.direct == true) BadgeTone.Primary else BadgeTone.Warning,
                Modifier.padding(end = 10.dp),
                dot = true,
            )
            Box(
                Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(colors.foreground.copy(alpha = 0.05f))
                    .clickable(role = Role.Button, onClick = onMenu)
                    .semantics { contentDescription = "Menu" },
                contentAlignment = Alignment.Center,
            ) { RunovaIcon(RunovaIcons.Menu, size = 15.dp, color = colors.foreground) }
        },
    )
}

/** The error on show under a page, as a card the user can put away. */
@Composable
internal fun ErrorLine(message: String, onDismiss: () -> Unit) {
    FailureCard(message, onDismiss, Modifier.padding(12.dp))
}

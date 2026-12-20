package com.runovahq.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaBottomBar
import com.runovahq.app.design.RunovaIsland
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaListRow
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
    TabItem("projects", "Projects", RunovaIcons.Folder),
    TabItem("clis", "CLIs", RunovaIcons.Terminal),
    TabItem("status", "Status", RunovaIcons.Monitoring),
    TabItem("notifications", "Inbox", RunovaIcons.Notifications),
    TabItem("more", "More", RunovaIcons.More),
)

/** Reached from More, so the bar stays at five. */
private val MoreSections = listOf(
    TabItem("studio", "Studio", RunovaIcons.Studio),
    TabItem("prompts", "Prompt Builder", RunovaIcons.Sparkles),
    TabItem("teams", "Teams", RunovaIcons.Team),
    TabItem("boards", "Boards", RunovaIcons.Boards),
    TabItem("vault", "Vault", RunovaIcons.Vault),
    TabItem("deploy", "Deploy", RunovaIcons.Deploy),
    TabItem("cloudflare", "Cloudflare", RunovaIcons.Cloud),
    TabItem("monitoring", "Monitoring", RunovaIcons.Monitoring),
    TabItem("pipelines", "Pipelines", RunovaIcons.Pipelines),
    TabItem("remote", "Remote", RunovaIcons.Remote),
)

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
    val section = if (onPage) PROJECT_TAB else (DeviceTabs + MoreSections).firstOrNull { it.id == tab }?.id ?: "projects"
    val projectSection = shownSection(page.sections, asked ?: ProjectSection.CLIS)
    var switching by remember { mutableStateOf(false) }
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
        section == "clis" -> Section.CLIS
        section == "status" -> Section.STATUS
        section == "vault" -> Section.VAULT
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
        }
        return
    }
    Column(Modifier.fillMaxSize()) {
        DeviceTopBar(connection, intents)
        RunovaIsland(Modifier.weight(1f)) {
        Box(Modifier.weight(1f)) {
            when (section) {
                "clis" -> ClisScreen(view, intents)
                "status" -> StatusTab(view, intents.status)
                "vault" -> Column(Modifier.fillMaxSize()) {
                    Box(Modifier.weight(1f)) { VaultTab(view, intents.vault) }
                    view.error?.let { ErrorLine(it) }
                }
                "deploy" -> DeployTab(view, intents.deploy)
                "cloudflare" -> CloudflareTab(view, intents.cloudflare)
                "studio" -> StudioTab(view, intents.studio)
                "prompts" -> PromptsTab(view, intents.prompts)
                "teams" -> Column(Modifier.fillMaxSize()) {
                    Box(Modifier.weight(1f)) { TeamsTab(view, intents.teams) }
                    view.error?.let { ErrorLine(it) }
                }
                "boards" -> BoardsTab(view, intents.boards, withTitle = false)
                "monitoring" -> MonitoringTab(view, intents.monitoring)
                "pipelines" -> Column(Modifier.fillMaxSize()) {
                    Box(Modifier.weight(1f)) { PipelinesTab(view, intents.pipelines) }
                    view.error?.let { ErrorLine(it) }
                }
                "notifications" -> InboxTab(view, intents.notifications, go, showTitle = false)
                "remote" -> RemoteTab(connection, intents.remote)
                "more" -> MoreScreen(go, intents.forgetThisPhone, intents.openAbout)
                else -> ProjectsScreen(view, intents, open)
            }
        }
        view.notice?.let { NoticeBar(it, intents.dismissNotice) }
        }
        RunovaBottomBar(DeviceTabs, if (MoreSections.any { it.id == section }) "more" else section, go)
    }
}

@Composable
private fun MoreScreen(onTab: (String) -> Unit, onForget: () -> Unit, onAbout: () -> Unit) {
    LazyColumn(contentPadding = PaddingValues(16.dp)) {
        items(MoreSections, key = { it.id }) { item ->
            RunovaListRow(title = item.title, icon = item.icon, onClick = { onTab(item.id) })
        }
        item(key = "forget") {
            RunovaListRow(title = "Forget this phone", icon = RunovaIcons.Shield, onClick = onForget)
        }
        item(key = "about") {
            RunovaListRow(title = "About Runova", icon = RunovaIcons.Info, onClick = onAbout)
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
private fun DeviceTopBar(connection: ConnectionView, intents: AppIntents) {
    RunovaTopBar(
        connection.systemName,
        subtitle = connection.safetyCode?.let { "Safety code $it" },
        onBack = intents.disconnect,
        trailing = {
            RunovaBadge(
                if (connection.direct == true) "Direct" else "Relay",
                if (connection.direct == true) BadgeTone.Primary else BadgeTone.Warning,
                Modifier.padding(end = 8.dp),
                dot = true,
            )
        },
    )
}

@Composable
internal fun ErrorLine(message: String) {
    RunovaText(
        message,
        Modifier.padding(16.dp),
        style = RunovaType.small,
        color = RunovaTheme.colors.destructive,
    )
}

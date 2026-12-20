package com.runovahq.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaSheet
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.PipelineRunState
import uniffi.runova_ffi.ProjectActivityView
import uniffi.runova_ffi.ProjectSection
import uniffi.runova_ffi.ProjectSectionView
import uniffi.runova_ffi.ProjectView
import uniffi.runova_ffi.Section

/** The part of the core each tab of the page keeps fresh while it is on show. */
internal fun ProjectSection.shows(): Section = when (this) {
    ProjectSection.CLIS -> Section.CLIS
    ProjectSection.GIT -> Section.GIT
    ProjectSection.PIPELINES -> Section.PIPELINES
    ProjectSection.TASKS -> Section.TASKS
}

private fun ProjectSection.icon() = when (this) {
    ProjectSection.CLIS -> RunovaIcons.Terminal
    ProjectSection.GIT -> RunovaIcons.Git
    ProjectSection.PIPELINES -> RunovaIcons.Pipelines
    ProjectSection.TASKS -> RunovaIcons.DoneAll
}

/** The tab of a project's page. The page's own tabs follow it: "project/git" and so on. */
const val PROJECT_TAB = "project"

/** The bar's tab for a tab of the page. CLIs, the first, is the page itself. */
fun projectTab(section: ProjectSection): String =
    if (section == ProjectSection.CLIS) PROJECT_TAB else "$PROJECT_TAB/${section.name.lowercase()}"

/**
 * The tab of the page a bar tab asks for, or `null` when it is not the page. "git" and "tasks",
 * which were tabs of their own before the page, open it on those tabs.
 */
fun projectSectionOf(tab: String): ProjectSection? = when (tab) {
    PROJECT_TAB -> ProjectSection.CLIS
    "git" -> ProjectSection.GIT
    "tasks" -> ProjectSection.TASKS
    else -> ProjectSection.entries.firstOrNull { tab == projectTab(it) }
}

/** The tab on show, or the first when the chosen one is not there (Pipelines without a repository). */
internal fun shownSection(page: List<ProjectSectionView>, chosen: ProjectSection): ProjectSection =
    page.firstOrNull { it.section == chosen }?.section ?: ProjectSection.CLIS

/** The project's own top: back to the list, and its name, which switches to another project. */
@Composable
internal fun ProjectTopBar(project: ProjectView, systemName: String, icon: (String) -> ByteArray?, onBack: () -> Unit, onSwitch: () -> Unit) {
    val colors = RunovaTheme.colors
    BackHandler(onBack = onBack)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(start = 8.dp, end = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(40.dp)
                .clip(CircleShape)
                .background(colors.foreground.copy(alpha = 0.05f))
                .clickable(role = Role.Button, onClick = onBack)
                .semantics { contentDescription = "Back to projects" },
            contentAlignment = Alignment.Center,
        ) { RunovaIcon(RunovaIcons.Back, size = 14.dp, color = colors.foreground) }
        Row(
            Modifier
                .padding(start = 8.dp)
                .weight(1f)
                .clip(RoundedCornerShape(14.dp))
                .clickable(onClickLabel = "Switch project", role = Role.Button, onClick = onSwitch)
                .semantics(mergeDescendants = true) { contentDescription = "${project.name}, switch project" }
                .padding(horizontal = 6.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(11.dp),
        ) {
            ProjectTile(project, icon, size = 38.dp)
            Column(Modifier.weight(1f, fill = false)) {
                RunovaText(project.name, Modifier.semantics { heading() }, RunovaType.title, maxLines = 1)
                RunovaText(
                    "$systemName \u00b7 ${project.agentLabel}",
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                    maxLines = 1,
                )
            }
            Box(
                Modifier.size(24.dp).clip(CircleShape).background(colors.foreground.copy(alpha = 0.07f)),
                contentAlignment = Alignment.Center,
            ) { RunovaIcon(RunovaIcons.Down, size = 10.dp, color = colors.mutedForeground) }
        }
    }
}

@Composable
private fun ciInk(state: PipelineRunState): Color {
    val colors = RunovaTheme.colors
    return when (state) {
        PipelineRunState.SUCCESS -> colors.success
        PipelineRunState.FAILED -> colors.destructive
        PipelineRunState.RUNNING, PipelineRunState.QUEUED -> colors.warning
        PipelineRunState.OTHER -> colors.mutedForeground
    }
}

/** The page's tabs: each with its icon, and what is going on in it at a glance. */
@Composable
internal fun ProjectSectionTabs(sections: List<ProjectSectionView>, chosen: ProjectSection, onChoose: (ProjectSection) -> Unit) {
    val colors = RunovaTheme.colors
    Row(
        Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        sections.forEach { tab ->
            val on = tab.section == chosen
            val ink = if (on) colors.primary else colors.mutedForeground
            val shape = RoundedCornerShape(14.dp)
            Column(
                Modifier
                    .weight(1f)
                    .clip(shape)
                    .background(if (on) colors.primary.copy(alpha = 0.13f) else colors.foreground.copy(alpha = 0.04f))
                    .border(1.dp, if (on) colors.primary.copy(alpha = 0.3f) else colors.foreground.copy(alpha = 0.06f), shape)
                    .selectable(selected = on, role = Role.Tab) { onChoose(tab.section) }
                    .clearAndSetSemantics {
                        contentDescription = tab.description
                        selected = on
                        role = Role.Tab
                    }
                    .heightIn(min = 58.dp)
                    .padding(vertical = 8.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
            ) {
                Box {
                    RunovaIcon(tab.section.icon(), size = 17.dp, color = ink)
                    val ci = tab.ci
                    if (ci != null) {
                        Box(
                            Modifier.align(Alignment.TopEnd).padding(start = 0.dp).size(9.dp)
                                .clip(CircleShape).background(colors.card).padding(1.5.dp)
                                .clip(CircleShape).background(ciInk(ci)),
                        )
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    RunovaText(
                        tab.label,
                        style = RunovaType.caption.copy(fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium),
                        color = ink,
                        maxLines = 1,
                    )
                    tab.badge?.let { badge ->
                        val tone = if (tab.attention) colors.warning else ink
                        Box(
                            Modifier.widthIn(min = 16.dp).clip(CircleShape).background(tone.copy(alpha = 0.16f)).padding(horizontal = 5.dp),
                            contentAlignment = Alignment.Center,
                        ) { RunovaText(badge, style = RunovaType.caption.copy(fontWeight = FontWeight.SemiBold), color = tone, maxLines = 1) }
                    }
                }
            }
        }
    }
}

/** What runs in a project, in a line: amber while a CLI waits for an answer, green otherwise. */
@Composable
internal fun ActivityLine(activity: ProjectActivityView, modifier: Modifier = Modifier) {
    val colors = RunovaTheme.colors
    val ink = if (activity.waiting > 0u) colors.warning else colors.success
    Row(
        modifier.semantics(mergeDescendants = true) { contentDescription = activity.description },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(ink))
        RunovaText(activity.label, style = RunovaType.small.copy(fontWeight = FontWeight.Medium), color = ink, maxLines = 1)
    }
}

/** Every project in use, to open on the same tab without going back to the list. */
@Composable
internal fun ProjectSwitcher(view: AppView, icon: (String) -> ByteArray?, onPick: (String) -> Unit, onClose: () -> Unit) {
    val page = view.projectPage
    val current = page.project?.id
    val colors = RunovaTheme.colors
    BackHandler(onBack = onClose)
    RunovaSheet("Switch project", onClose) {
        LazyColumn(
            Modifier.heightIn(max = 520.dp),
            contentPadding = PaddingValues(bottom = 4.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            items(page.switcher, key = { it.id }) { project ->
                val on = project.id == current
                val activity = page.activity.firstOrNull { it.projectId == project.id }
                val shape = RoundedCornerShape(14.dp)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(shape)
                        .background(if (on) colors.primary.copy(alpha = 0.1f) else colors.foreground.copy(alpha = 0.04f))
                        .border(1.dp, if (on) colors.primary.copy(alpha = 0.28f) else colors.foreground.copy(alpha = 0.06f), shape)
                        .selectable(selected = on, role = Role.Button) { if (on) onClose() else onPick(project.id) }
                        .heightIn(min = 58.dp)
                        .padding(horizontal = 12.dp, vertical = 9.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    ProjectTile(project, icon, size = 36.dp)
                    Column(Modifier.weight(1f)) {
                        RunovaText(project.name, style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
                        if (activity != null) {
                            ActivityLine(activity)
                        } else {
                            RunovaText(project.agentLabel, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
                        }
                    }
                    if (on) RunovaIcon(RunovaIcons.Check, size = 13.dp, color = colors.primary)
                }
            }
        }
    }
}

/** The page's content under its tabs. */
@Composable
internal fun ProjectSectionBody(view: AppView, section: ProjectSection, intents: AppIntents) {
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f)) {
            when (section) {
                ProjectSection.CLIS -> ClisScreen(view, intents, inProject = true)
                ProjectSection.GIT -> GitSection(view, intents.git)
                ProjectSection.PIPELINES -> ProjectPipelines(view, intents.pipelines)
                ProjectSection.TASKS -> TasksTab(view, intents.tasks)
            }
        }
        if (section != ProjectSection.CLIS) view.error?.let { ErrorLine(it, intents.dismissError) }
    }
}

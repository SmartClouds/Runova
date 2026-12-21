package com.runovahq.app.ui

import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.ProjectActivityView
import uniffi.runova_ffi.ProjectAgentView
import uniffi.runova_ffi.ProjectSection
import uniffi.runova_ffi.ProjectView

/** What the Projects screen can ask of the core. */
data class ProjectIntents(
    /** Asks the computer for its projects again. */
    val refresh: () -> Unit = {},
    val search: (String) -> Unit = {},
    /** Narrows the list to one agent's projects, or `null` for all of them. */
    val agent: (String?) -> Unit = {},
    val showArchived: (Boolean) -> Unit = {},
    val clearFilters: () -> Unit = {},
    /** Puts a project in the archive, or takes it back out. */
    val setArchived: (id: String, archived: Boolean) -> Unit = { _, _ -> },
    /** A project's own picture, by the key in its view. */
    val icon: (String) -> ByteArray? = { null },
)

/**
 * The projects of the computer, searched, narrowed to an agent, and the archive behind its button.
 * A project opens to its page, on the tab asked for.
 */
@Composable
internal fun ProjectsScreen(view: AppView, intents: AppIntents, onOpen: (String, ProjectSection) -> Unit) {
    val list = view.projectList
    val projects = intents.projects
    var menu by remember { mutableStateOf<String?>(null) }
    // A fresh copy each time the list comes on show, so an archive made on the desktop shows here.
    LaunchedEffect(Unit) { projects.refresh() }
    val nothing = view.projects.isEmpty() && view.archivedProjects.isEmpty()
    when {
        nothing && view.projectsLoading -> LoadingRows()
        nothing -> RunovaEmptyState(
            RunovaIcons.Folder,
            "No projects yet",
            "Add one in Runova on this computer.",
        )
        else -> Box(Modifier.fillMaxSize()) {
            ProjectList(view, intents, onOpen) { menu = it }
            val shown = (view.projects + view.archivedProjects).firstOrNull { it.id == menu }
            if (shown != null) {
                ProjectSheet(
                    shown,
                    projects.icon,
                    onClose = { menu = null },
                    onOpen = { part ->
                        menu = null
                        onOpen(shown.id, part)
                    },
                    onArchive = {
                        menu = null
                        projects.setArchived(shown.id, !shown.archived)
                    },
                )
            }
        }
    }
}

@Composable
private fun ProjectList(view: AppView, intents: AppIntents, onOpen: (String, ProjectSection) -> Unit, onMenu: (String) -> Unit) {
    val list = view.projectList
    val projects = intents.projects
    val activity = view.projectPage.activity
    // Each part keeps to the page's margin, so the agents can scroll out to the edge.
    val side = Modifier.padding(horizontal = 16.dp)
    val row: @Composable (ProjectView) -> Unit = { project ->
        ProjectRow(
            project,
            side,
            moving = project.id in list.moving,
            icon = projects.icon,
            activity = activity.firstOrNull { it.projectId == project.id },
            onOpen = { onOpen(project.id, ProjectSection.CLIS) },
            onPipelines = { onOpen(project.id, ProjectSection.PIPELINES) },
            onMenu = { onMenu(project.id) },
        )
    }
    LazyColumn(contentPadding = PaddingValues(top = 12.dp, bottom = 24.dp)) {
        item(key = "tools") { Tools(list.query, list.archived, list.archivedCount.toInt(), projects, side) }
        if (list.agents.isNotEmpty()) {
            item(key = "agents") { AgentChips(list.agents, list.agent == null, projects.agent) }
        }
        if (list.archived) {
            item(key = "archive-note") { ArchiveNote(side) }
        }
        val noMatch = list.noMatch
        if (noMatch != null) {
            item(key = "no-match") { NoMatch(noMatch, projects.clearFilters, side) }
        }
        if (list.pinned.isNotEmpty()) {
            item(key = "pinned-title") { GroupTitle("Pinned", list.countLabel, side) }
            items(list.pinned, key = { "pinned-${it.id}" }) { row(it) }
        }
        if (list.others.isNotEmpty()) {
            item(key = "others-title") {
                val title = when {
                    list.archived -> "Archived"
                    list.pinned.isNotEmpty() -> "All projects"
                    else -> "Projects"
                }
                GroupTitle(title, if (list.pinned.isEmpty()) list.countLabel else null, side)
            }
            items(list.others, key = { it.id }) { row(it) }
        }
    }
}

@Composable
private fun Tools(query: String, archived: Boolean, archivedCount: Int, intents: ProjectIntents, modifier: Modifier) {
    // The field has its own text, so typing never waits for the core.
    var text by remember { mutableStateOf(query) }
    LaunchedEffect(query) { if (query != text) text = query }
    Row(
        modifier.fillMaxWidth().padding(bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        RunovaTextField(
            text,
            {
                text = it
                intents.search(it)
            },
            if (archived) "Search the archive" else "Search projects",
            Modifier.weight(1f),
            icon = RunovaIcons.Search,
            label = "Search projects",
        )
        if (archived || archivedCount > 0) ArchiveButton(archived, archivedCount) { intents.showArchived(!archived) }
    }
}

/** The way into the archive, with how much is in it, and back out. */
@Composable
private fun ArchiveButton(on: Boolean, count: Int, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    val ink = if (on) colors.primary else colors.foreground.copy(alpha = 0.85f)
    Row(
        Modifier
            .heightIn(min = 44.dp)
            .clip(CircleShape)
            .background(if (on) colors.primary.copy(alpha = 0.13f) else colors.foreground.copy(alpha = 0.05f))
            .border(1.dp, if (on) colors.primary.copy(alpha = 0.3f) else colors.foreground.copy(alpha = 0.08f), CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {
                contentDescription = if (on) "Back to active projects" else "Show archived projects, $count"
            }
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        RunovaIcon(if (on) RunovaIcons.Back else RunovaIcons.Archive, size = 13.dp, color = ink)
        if (on) {
            RunovaText("Active", style = RunovaType.small.copy(fontWeight = FontWeight.SemiBold), color = ink, maxLines = 1)
        } else {
            Box(
                Modifier.clip(CircleShape).background(colors.foreground.copy(alpha = 0.08f)).padding(horizontal = 7.dp, vertical = 1.dp),
            ) { RunovaText("$count", style = RunovaType.caption, color = ink, maxLines = 1) }
        }
    }
}

@Composable
private fun AgentChips(agents: List<ProjectAgentView>, all: Boolean, onPick: (String?) -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(bottom = 12.dp).horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        AgentChip("All agents", null, all) { onPick(null) }
        agents.forEach { agent ->
            AgentChip(agent.label, agent.count.toInt(), agent.chosen) { onPick(if (agent.chosen) null else agent.agentType) }
        }
    }
}

/** One agent to narrow to: lit while chosen, as the desktop's filter pill is. */
@Composable
private fun AgentChip(label: String, count: Int?, on: Boolean, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    val ink = if (on) colors.primary else colors.foreground.copy(alpha = 0.85f)
    Row(
        Modifier
            .heightIn(min = 36.dp)
            .clip(CircleShape)
            .background(if (on) colors.primary.copy(alpha = 0.14f) else colors.foreground.copy(alpha = 0.05f))
            .border(1.dp, if (on) colors.primary.copy(alpha = 0.32f) else colors.foreground.copy(alpha = 0.08f), CircleShape)
            .clickable(role = Role.Tab, onClick = onClick)
            .semantics { selected = on }
            .padding(horizontal = 13.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        RunovaText(label, style = RunovaType.small.copy(fontWeight = FontWeight.Medium), color = ink, maxLines = 1)
        if (count != null) {
            RunovaText("$count", style = RunovaType.caption, color = ink.copy(alpha = 0.6f), maxLines = 1)
        }
    }
}

@Composable
private fun ArchiveNote(modifier: Modifier) {
    val colors = RunovaTheme.colors
    Row(
        modifier
            .fillMaxWidth()
            .padding(bottom = 12.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(colors.primary.copy(alpha = 0.07f))
            .border(1.dp, colors.primary.copy(alpha = 0.16f), RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        RunovaIcon(RunovaIcons.Archive, size = 14.dp, color = colors.primary)
        RunovaText(
            "Archived projects stay out of the way. Restore one to work on it again.",
            style = RunovaType.small,
            color = colors.mutedForeground,
        )
    }
}

@Composable
private fun NoMatch(message: String, onClear: () -> Unit, modifier: Modifier) {
    Column(modifier.fillMaxWidth().padding(bottom = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        RunovaEmptyState(RunovaIcons.Search, "No matching projects", message)
        // Close under the words, not a whole empty state's margin below them.
        RunovaButton("Clear filters", onClear, Modifier.offset(y = (-28).dp), kind = ButtonKind.Soft, icon = RunovaIcons.Close)
    }
}

@Composable
private fun GroupTitle(title: String, count: String?, modifier: Modifier) {
    Row(
        modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 6.dp, bottom = 4.dp).semantics { heading() },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RunovaSectionTitle(title, Modifier.weight(1f))
        if (count != null) {
            RunovaText(count, style = RunovaType.caption, color = RunovaTheme.colors.mutedForeground, maxLines = 1)
        }
    }
}

@Composable
private fun ProjectRow(
    project: ProjectView,
    modifier: Modifier,
    moving: Boolean,
    icon: (String) -> ByteArray?,
    activity: ProjectActivityView?,
    onOpen: () -> Unit,
    onPipelines: () -> Unit,
    onMenu: () -> Unit,
) {
    val colors = RunovaTheme.colors
    val fade by animateFloatAsState(if (moving) 0.55f else 1f, label = "moving")
    Row(
        modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp)
            .alpha(fade)
            .runovaGlass()
            .heightIn(min = 64.dp)
            .clickable(role = Role.Button, onClick = onOpen)
            .padding(start = 12.dp, end = 6.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ProjectTile(project, icon, Modifier.alpha(if (project.archived) 0.7f else 1f))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            RunovaText(project.name, style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
            // What runs in it matters more on a phone than what it is, so it takes the line.
            if (activity != null) {
                ActivityLine(activity)
            } else {
                RunovaText(
                    project.detail ?: project.agentLabel,
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                    maxLines = 1,
                )
            }
        }
        val ci = project.ci
        if (moving) {
            RunovaBadge(if (project.archived) "Restoring…" else "Archiving…", BadgeTone.Neutral, Modifier.padding(end = 6.dp))
        } else {
            if (ci != null) {
                // Its own target, so a glance at a failure is one tap from the runs.
                RunovaBadge(
                    ci.label,
                    runTone(ci.state),
                    Modifier
                        .clip(CircleShape)
                        .clickable(onClickLabel = "Open pipelines", role = Role.Button, onClick = onPipelines)
                        .semantics { contentDescription = "Pipelines ${ci.label}" },
                    dot = true,
                )
            }
            Box(
                Modifier
                    .size(38.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button, onClick = onMenu)
                    .semantics { contentDescription = "More for ${project.name}" },
                contentAlignment = Alignment.Center,
            ) { RunovaIcon(RunovaIcons.More, size = 15.dp, color = colors.mutedForeground) }
        }
    }
}

/** `#rrggbbaa`, the form the core hands every picked colour over in, with its opacity, or `null`. */
internal fun projectColor(hex: String?): Color? {
    val digits = hex?.takeIf { it.startsWith("#") }?.drop(1) ?: return null
    if (digits.length != 8 || !digits.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) return null
    val value = digits.toLong(16)
    return Color(
        red = ((value shr 24) and 0xFF).toInt(),
        green = ((value shr 16) and 0xFF).toInt(),
        blue = ((value shr 8) and 0xFF).toInt(),
        alpha = (value and 0xFF).toInt(),
    )
}

/** Decoded pictures by key. A key names the picture itself, so it never goes stale. */
private object ProjectIcons {
    private val decoded = object : LinkedHashMap<String, ImageBitmap>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ImageBitmap>) = size > 64
    }

    /** Only a picture that decoded is kept, so one the core does not have yet is asked for again. */
    @Synchronized
    fun of(key: String, read: (String) -> ByteArray?): ImageBitmap? = decoded[key]
        ?: read(key)?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }?.asImageBitmap()?.also { decoded[key] = it }
}

/** The project's own picture on its tile, or the folder glyph, in the colours picked on the desktop. */
@Composable
internal fun ProjectTile(project: ProjectView, read: (String) -> ByteArray?, modifier: Modifier = Modifier, size: Dp = 42.dp) {
    val colors = RunovaTheme.colors
    val fill = projectColor(project.iconBgColor)
    val ink = projectColor(project.iconColor) ?: colors.primary
    val picture = project.icon?.let { key -> remember(key) { ProjectIcons.of(key, read) } }
    val shape = RoundedCornerShape(size * 0.3f)
    Box(
        modifier
            .size(size)
            .clip(shape)
            .background(fill ?: colors.primary.copy(alpha = 0.12f))
            .border(1.dp, if (fill != null) Color.White.copy(alpha = 0.12f) else colors.primary.copy(alpha = 0.18f), shape),
        contentAlignment = Alignment.Center,
    ) {
        if (picture != null) {
            // Inset rather than edge to edge, as the desktop draws it.
            Image(picture, contentDescription = null, Modifier.size(size * 0.6f))
        } else {
            RunovaIcon(RunovaIcons.Folder, size = size * 0.42f, color = ink)
        }
    }
}

/** What can be done with one project: open it on a tab of its page, and the archive. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProjectSheet(
    project: ProjectView,
    read: (String) -> ByteArray?,
    onClose: () -> Unit,
    onOpen: (ProjectSection) -> Unit,
    onArchive: () -> Unit,
) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
    BackHandler(onBack = onClose)
    Box(
        Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.55f))
            .clickable(interactionSource = null, indication = null, onClick = onClose),
        contentAlignment = Alignment.BottomCenter,
    ) {
        var risen by remember { mutableStateOf(false) }
        LaunchedEffect(Unit) { risen = true }
        AnimatedVisibility(risen, enter = slideInVertically { it / 3 } + fadeIn(), exit = slideOutVertically { it / 3 } + fadeOut()) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .clip(shape)
                    .background(colors.popover)
                    .border(1.dp, colors.foreground.copy(alpha = 0.1f), shape)
                    .clickable(interactionSource = null, indication = null) {}
                    .navigationBarsPadding()
                    .padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 18.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Box(
                    Modifier.align(Alignment.CenterHorizontally).size(width = 36.dp, height = 4.dp).clip(CircleShape)
                        .background(colors.foreground.copy(alpha = 0.18f)),
                )
                Row(
                    Modifier.padding(top = 8.dp, bottom = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    ProjectTile(project, read, size = 52.dp)
                    Column(Modifier.weight(1f)) {
                        RunovaText(project.name, Modifier.semantics { heading() }, RunovaType.heading, maxLines = 1)
                        RunovaText(
                            if (project.archived) "${project.agentLabel} · Archived" else project.agentLabel,
                            style = RunovaType.small,
                            color = colors.mutedForeground,
                            maxLines = 1,
                        )
                    }
                }
                if (project.description.isNotBlank()) {
                    RunovaText(project.description, style = RunovaType.small, color = colors.mutedForeground)
                }
                if (project.tags.isNotEmpty()) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        project.tags.forEach { RunovaBadge(it) }
                    }
                }
                Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    SheetAction("Open project", RunovaIcons.Folder, BadgeTone.Primary, { onOpen(ProjectSection.CLIS) }, "Its CLIs, Git, pipelines and tasks.")
                    SheetAction("Git", RunovaIcons.Git, BadgeTone.Primary, { onOpen(ProjectSection.GIT) })
                    if (project.hasRepository) SheetAction("Pipelines", RunovaIcons.Pipelines, BadgeTone.Primary, { onOpen(ProjectSection.PIPELINES) })
                    if (project.archived) {
                        SheetAction("Restore project", RunovaIcons.Undo, BadgeTone.Success, onArchive, "Back on the list, ready to work on.")
                    } else {
                        SheetAction("Archive project", RunovaIcons.Archive, BadgeTone.Warning, onArchive, "Off the list and unpinned. Nothing in its folder changes.")
                    }
                }
            }
        }
    }
}

@Composable
private fun SheetAction(title: String, icon: String, tone: BadgeTone, onClick: () -> Unit, detail: String? = null) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.foreground.copy(alpha = 0.04f))
            .border(1.dp, colors.foreground.copy(alpha = 0.07f), shape)
            .clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 56.dp)
            .padding(horizontal = 12.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RunovaIconTile(icon, tone, size = 34.dp)
        Column(Modifier.weight(1f)) {
            RunovaText(title, style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
            if (detail != null) RunovaText(detail, style = RunovaType.small, color = colors.mutedForeground, maxLines = 2)
        }
        RunovaIcon(RunovaIcons.Forward, size = 11.dp, color = colors.mutedForeground.copy(alpha = 0.7f))
    }
}

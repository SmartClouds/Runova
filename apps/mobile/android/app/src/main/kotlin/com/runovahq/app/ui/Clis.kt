package com.runovahq.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaSheet
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import uniffi.runova_ffi.AgentState
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.CliChoiceView
import uniffi.runova_ffi.CliFilter
import uniffi.runova_ffi.CliFilterView
import uniffi.runova_ffi.CliGroupView
import uniffi.runova_ffi.CliListView
import uniffi.runova_ffi.CliRowView
import uniffi.runova_ffi.CliSort
import uniffi.runova_ffi.NewCliView

/** What the CLIs screen can ask for. The core searches, filters and orders. */
data class ClisIntents(
    val search: (String) -> Unit = {},
    val filter: (CliFilter) -> Unit = {},
    val sort: (CliSort) -> Unit = {},
    val clearFilters: () -> Unit = {},
    /** The CLIs waiting for an answer, with any search that would hide them dropped. */
    val showWaiting: () -> Unit = {},
    /** Offers the CLIs that can start in the open project. */
    val new: () -> Unit = {},
    val start: (String) -> Unit = {},
    val closeNew: () -> Unit = {},
)

internal fun agentTone(status: AgentState?) = when (status) {
    AgentState.NEEDS_INPUT -> BadgeTone.Warning
    AgentState.WORKING -> BadgeTone.Primary
    AgentState.DONE -> BadgeTone.Success
    AgentState.IDLE, AgentState.EXITED, null -> BadgeTone.Neutral
}

private fun filterTone(filter: CliFilter) = when (filter) {
    CliFilter.NEEDS_INPUT -> BadgeTone.Warning
    CliFilter.WORKING -> BadgeTone.Primary
    CliFilter.DONE -> BadgeTone.Success
    else -> BadgeTone.Neutral
}

@Composable
private fun toneInk(tone: BadgeTone): Color {
    val colors = RunovaTheme.colors
    return when (tone) {
        BadgeTone.Neutral -> colors.mutedForeground
        BadgeTone.Primary -> colors.primary
        BadgeTone.Success -> colors.success
        BadgeTone.Warning -> colors.warning
        BadgeTone.Danger -> colors.destructive
    }
}

/** Every CLI on the computer, or with [inProject] only the open project's, which its page names. */
@Composable
internal fun ClisScreen(view: AppView, intents: AppIntents, inProject: Boolean = false) {
    val list = view.cliList
    var sorting by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        when {
            list.countLabel == null && view.terminalsLoading -> LoadingRows()
            list.countLabel == null -> {
                if (!inProject) list.projectName?.let { ProjectChip(it, intents) }
                RunovaEmptyState(
                    RunovaIcons.Terminal,
                    "No CLIs running",
                    if (list.projectName == null) {
                        "Start one in Runova on this computer and it shows up here."
                    } else {
                        "Nothing is running in ${list.projectName} right now."
                    },
                )
                if (inProject && list.canStart) {
                    RunovaButton("New CLI", intents.clis.new, Modifier.align(Alignment.CenterHorizontally), icon = RunovaIcons.Add)
                }
            }
            else -> {
                ClisHeader(list, sorting, { sorting = !sorting }, intents.clis, canStart = inProject && list.canStart)
                ClisList(list, Modifier.weight(1f), intents, inProject)
            }
        }
        view.error?.let { ErrorLine(it, intents.dismissError) }
    }
}

@Composable
private fun ProjectChip(name: String, intents: AppIntents) {
    RunovaChip(
        name,
        { intents.selectProject(null) },
        Modifier
            .padding(start = 16.dp, top = 12.dp)
            .semantics { contentDescription = "Show every project's CLIs, not only $name" },
        icon = RunovaIcons.Folder,
        tone = ChipTone.Primary,
    )
}

@Composable
private fun ClisHeader(list: CliListView, sorting: Boolean, onSorting: () -> Unit, intents: ClisIntents, canStart: Boolean) {
    val colors = RunovaTheme.colors
    // The field keeps its own text, so typing never waits for the core.
    var text by remember { mutableStateOf(list.query) }
    LaunchedEffect(list.query) { if (list.query != text) text = list.query }
    Column(
        Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 4.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f), contentAlignment = Alignment.CenterEnd) {
                RunovaTextField(
                    text,
                    {
                        text = it
                        intents.search(it)
                    },
                    "Search CLIs",
                    icon = RunovaIcons.Search,
                    label = "Search CLIs",
                )
                if (text.isNotEmpty()) {
                    Box(
                        Modifier
                            .padding(end = 6.dp)
                            .size(32.dp)
                            .clip(CircleShape)
                            .background(colors.foreground.copy(alpha = 0.06f))
                            .clickable(role = Role.Button) {
                                text = ""
                                intents.search("")
                            }
                            .semantics { contentDescription = "Clear search" },
                        contentAlignment = Alignment.Center,
                    ) { RunovaIcon(RunovaIcons.Close, size = 11.dp, color = colors.mutedForeground) }
                }
            }
            SortButton(list.sort != CliSort.STATUS, sorting, onSorting)
            if (canStart) NewButton(intents.new)
        }
        AnimatedVisibility(sorting, Modifier.padding(horizontal = 16.dp), enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) {
            SortStrip(list, intents)
        }
        FilterTabs(list.filters, intents)
    }
}

@Composable
private fun SortButton(changed: Boolean, open: Boolean, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    val lit = changed || open
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .background(if (lit) colors.primary.copy(alpha = 0.13f) else colors.foreground.copy(alpha = 0.05f))
            .border(1.dp, if (open) colors.primary.copy(alpha = 0.45f) else colors.foreground.copy(alpha = 0.08f), CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = "Sort"
                selected = open
            },
        contentAlignment = Alignment.Center,
    ) {
        RunovaIcon(RunovaIcons.Sort, size = 15.dp, color = if (lit) colors.primary else colors.foreground.copy(alpha = 0.8f))
    }
}

@Composable
private fun NewButton(onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .background(colors.primary)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = "New CLI" },
        contentAlignment = Alignment.Center,
    ) { RunovaIcon(RunovaIcons.Add, size = 16.dp, color = colors.primaryForeground) }
}

/** The CLIs installed on the computer, to start one in the open project. */
@Composable
internal fun NewCliSheet(new: NewCliView, intents: ClisIntents) {
    val colors = RunovaTheme.colors
    RunovaSheet("New CLI", intents.closeNew) {
        RunovaText(
            "Starts in ${new.projectName} on this computer and opens here.",
            Modifier.padding(horizontal = 4.dp),
            style = RunovaType.small,
            color = colors.mutedForeground,
        )
        new.message?.let { RunovaText(it, Modifier.padding(horizontal = 4.dp), style = RunovaType.small, color = colors.warning) }
        if (new.loading) {
            LoadingRows()
        } else {
            LazyColumn(Modifier.heightIn(max = 460.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                items(new.choices, key = { it.id }) { choice ->
                    CliChoiceRow(choice, new.starting) { intents.start(choice.id) }
                }
            }
        }
    }
}

@Composable
private fun CliChoiceRow(choice: CliChoiceView, starting: String?, onStart: () -> Unit) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(14.dp)
    val mine = starting == choice.id
    Row(
        Modifier
            .fillMaxWidth()
            .alpha(if (starting == null || mine) 1f else 0.45f)
            .clip(shape)
            .background(if (mine) colors.primary.copy(alpha = 0.1f) else colors.foreground.copy(alpha = 0.04f))
            .border(1.dp, if (mine) colors.primary.copy(alpha = 0.28f) else colors.foreground.copy(alpha = 0.06f), shape)
            .clickable(enabled = starting == null, onClickLabel = "Start", role = Role.Button, onClick = onStart)
            .heightIn(min = 56.dp)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RunovaIconTile(RunovaIcons.Agent, if (choice.isDefault) BadgeTone.Primary else BadgeTone.Neutral, size = 36.dp)
        RunovaText(choice.name, Modifier.weight(1f), style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
        when {
            mine -> RunovaBadge("Starting", BadgeTone.Primary, dot = true)
            choice.isDefault -> RunovaBadge("Default", BadgeTone.Neutral)
        }
    }
}

/** The order, as a segmented control that opens under the search. */
@Composable
private fun SortStrip(list: CliListView, intents: ClisIntents) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        RunovaSectionTitle("Sort by", Modifier.padding(start = 4.dp))
        Row(
            Modifier
                .fillMaxWidth()
                .clip(CircleShape)
                .background(colors.foreground.copy(alpha = 0.05f))
                .padding(3.dp),
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            list.sorts.forEach { sort ->
                Box(
                    Modifier
                        .weight(1f)
                        .heightIn(min = 34.dp)
                        .clip(CircleShape)
                        .background(if (sort.chosen) colors.primary.copy(alpha = 0.16f) else Color.Transparent)
                        .clickable(role = Role.Tab) { intents.sort(sort.sort) }
                        .semantics {
                            selected = sort.chosen
                            contentDescription = "Sort by ${sort.label}"
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    RunovaText(
                        sort.label,
                        style = RunovaType.labelStrong,
                        color = if (sort.chosen) colors.primary else colors.mutedForeground,
                        maxLines = 1,
                    )
                }
            }
        }
    }
}

/** A tab for each status there is, with how many the search leaves under it. */
@Composable
private fun FilterTabs(filters: List<CliFilterView>, intents: ClisIntents) {
    // Edge to edge, so a tab past the screen scrolls in from under its edge rather than being cut.
    LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        items(filters, key = { it.filter.name }) { FilterTab(it, intents) }
    }
}

@Composable
private fun FilterTab(tab: CliFilterView, intents: ClisIntents) {
    val colors = RunovaTheme.colors
    val ink = if (tab.chosen) colors.primary else colors.foreground.copy(alpha = 0.85f)
    val dot = toneInk(filterTone(tab.filter))
    Row(
        Modifier
            .heightIn(min = 34.dp)
            .clip(CircleShape)
            .background(if (tab.chosen) colors.primary.copy(alpha = 0.14f) else colors.foreground.copy(alpha = 0.05f))
            .border(1.dp, if (tab.chosen) colors.primary.copy(alpha = 0.4f) else colors.foreground.copy(alpha = 0.07f), CircleShape)
            .clickable(role = Role.Tab) { intents.filter(tab.filter) }
            // One name for the whole tab, read once, rather than its label and its count apart.
            .clearAndSetSemantics {
                selected = tab.chosen
                contentDescription = "${tab.label}, ${tab.count}"
            }
            .padding(start = 12.dp, end = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        if (tab.filter != CliFilter.ALL && tab.filter != CliFilter.SHELLS) {
            Box(Modifier.size(6.dp).clip(CircleShape).background(dot))
        }
        RunovaText(tab.label, style = RunovaType.small.copy(fontWeight = FontWeight.SemiBold), color = ink, maxLines = 1)
        Box(
            Modifier
                .widthIn(min = 22.dp)
                .heightIn(min = 22.dp)
                .clip(CircleShape)
                .background(if (tab.chosen) colors.primary.copy(alpha = 0.22f) else colors.foreground.copy(alpha = 0.08f))
                .padding(horizontal = 6.dp),
            contentAlignment = Alignment.Center,
        ) {
            RunovaText(tab.count.toString(), style = RunovaType.caption, color = ink, maxLines = 1)
        }
    }
}

@Composable
private fun ClisList(list: CliListView, modifier: Modifier, intents: AppIntents, inProject: Boolean) {
    val colors = RunovaTheme.colors
    LazyColumn(modifier.fillMaxWidth(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 16.dp)) {
        val narrowed = (list.projectName != null && !inProject) || list.filter != CliFilter.ALL || list.query.isNotBlank()
        // "5 CLIs" would only repeat the All tab, so the count shows once the list is narrowed.
        if (narrowed) item(key = "summary") {
            Row(
                Modifier.fillMaxWidth().padding(bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                list.projectName?.takeIf { !inProject }?.let { name ->
                    RunovaChip(
                        name,
                        { intents.selectProject(null) },
                        Modifier.semantics { contentDescription = "Show every project's CLIs, not only $name" },
                        icon = RunovaIcons.Folder,
                        tone = ChipTone.Primary,
                    )
                }
                Box(Modifier.weight(1f))
                list.countLabel?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1) }
            }
        }
        val attention = list.attentionLabel
        if (attention != null && list.filter != CliFilter.NEEDS_INPUT) {
            item(key = "attention") { AttentionCard(attention, intents.clis.showWaiting) }
        }
        list.noMatch?.let { message ->
            item(key = "no-match") { NoMatch(message, intents.clis.clearFilters) }
        }
        list.groups.forEachIndexed { index, group ->
            group.title?.let { title ->
                item(key = "group-$index-$title") { GroupHeading(title, group) }
            }
            items(group.rows, key = { it.sessionId }) { row ->
                CliRow(row) { intents.openTerminal(row.sessionId) }
            }
        }
    }
}

/** Says when a CLI is waiting, wherever the list is scrolled to or filtered by. */
@Composable
private fun AttentionCard(label: String, onShow: () -> Unit) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .padding(vertical = 6.dp)
            .clip(shape)
            .background(colors.warning.copy(alpha = 0.1f))
            .border(1.dp, colors.warning.copy(alpha = 0.28f), shape)
            .clickable(onClickLabel = "Show them", role = Role.Button, onClick = onShow)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RunovaIconTile(RunovaIcons.Warning, BadgeTone.Warning, size = 32.dp)
        RunovaText(label, Modifier.weight(1f), style = RunovaType.labelStrong, color = colors.foreground, maxLines = 2)
        RunovaText("Show", style = RunovaType.labelStrong, color = colors.warning, maxLines = 1)
    }
}

@Composable
private fun NoMatch(message: String, onClear: () -> Unit) {
    val colors = RunovaTheme.colors
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 40.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        RunovaIconTile(RunovaIcons.Search, BadgeTone.Neutral, size = 48.dp)
        RunovaText(message, style = RunovaType.body, color = colors.mutedForeground, align = androidx.compose.ui.text.style.TextAlign.Center)
        RunovaButton("Show all CLIs", onClear, kind = ButtonKind.Soft, icon = RunovaIcons.Eraser)
    }
}

@Composable
private fun GroupHeading(title: String, group: CliGroupView) {
    val colors = RunovaTheme.colors
    Row(
        Modifier.fillMaxWidth().padding(start = 4.dp, top = 14.dp, bottom = 4.dp).semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (group.status != null) Box(Modifier.size(7.dp).clip(CircleShape).background(toneInk(agentTone(group.status))))
        RunovaSectionTitle(title)
        RunovaText(group.countLabel, style = RunovaType.caption, color = colors.mutedForeground.copy(alpha = 0.6f))
    }
}

@Composable
private fun CliRow(row: CliRowView, onOpen: () -> Unit) {
    val colors = RunovaTheme.colors
    val tone = agentTone(row.status)
    Row(
        Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp)
            .runovaGlass()
            .heightIn(min = 66.dp)
            .clickable(onClickLabel = "Open", role = Role.Button, onClick = onOpen)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RunovaIconTile(if (row.status == null) RunovaIcons.Terminal else RunovaIcons.Agent, tone, size = 40.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            RunovaText(row.title, style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
            RunovaText(row.detail, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(5.dp)) {
            row.statusLabel?.let { RunovaBadge(it, tone, dot = true) }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                RunovaIcon(RunovaIcons.Clock, size = 9.dp, color = colors.mutedForeground.copy(alpha = 0.7f))
                RunovaText(row.startedLabel, style = RunovaType.caption, color = colors.mutedForeground.copy(alpha = 0.85f), maxLines = 1)
            }
        }
    }
}

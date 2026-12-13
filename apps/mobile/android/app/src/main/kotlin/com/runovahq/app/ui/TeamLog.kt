package com.runovahq.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import com.runovahq.app.ui.boards.IconButton
import com.runovahq.app.ui.boards.MenuRow
import com.runovahq.app.ui.boards.ProblemBar
import com.runovahq.app.ui.boards.Sheet
import kotlinx.coroutines.delay
import uniffi.runova_ffi.TeamLogEntry
import uniffi.runova_ffi.TeamLogView

/** A moment after the last letter, so that a word is one search and not seven. */
private const val TYPING_MS = 300L

private enum class Choosing { Person, Project }

/** What happened, newest first: in one run, or in every run there ever was (E171). */
@Composable
internal fun TeamLogScreen(log: TeamLogView, error: String?, intents: TeamIntents) {
    var choosing by rememberSaveable { mutableStateOf<Choosing?>(null) }
    var text by rememberSaveable { mutableStateOf(log.text) }
    LaunchedEffect(text) {
        if (text != log.text) {
            delay(TYPING_MS)
            intents.logSearch(text)
        }
    }
    Box(Modifier.fillMaxSize()) {
        RunovaScreen(log.title, "Who did what", intents.back) {
            Column(Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                RunovaTextField(
                    text,
                    { text = it },
                    "Search what was said and done",
                    Modifier.padding(horizontal = 14.dp),
                    icon = RunovaIcons.Search,
                    label = "Search the log",
                )
                Choices(log, intents) { choosing = it }
                Box(Modifier.weight(1f)) {
                    Entries(log, intents)
                    error?.let { ProblemBar(it, Modifier.align(Alignment.BottomCenter).padding(12.dp)) }
                }
            }
        }
        when (choosing) {
            Choosing.Person -> Choose("Who", "Anyone", log.people.map { it to it }, log.person, intents.logPerson) { choosing = null }
            Choosing.Project ->
                Choose("Which project", "All projects", log.projects.map { it.id to it.name }, log.project, intents.logProject) { choosing = null }
            null -> Unit
        }
    }
}

@Composable
private fun Choices(log: TeamLogView, intents: TeamIntents, onChoose: (Choosing) -> Unit) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        log.filters.forEach { filter ->
            RunovaChip(
                filter.label,
                { intents.logFilter(filter.id) },
                Modifier.semantics { selected = filter.picked },
                tone = if (filter.picked) ChipTone.Primary else ChipTone.Soft,
            )
        }
    }
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        fun toneOf(picked: String?) = if (picked == null) ChipTone.Soft else ChipTone.Primary
        RunovaChip(log.person ?: "Anyone", { onChoose(Choosing.Person) }, icon = RunovaIcons.Account, tone = toneOf(log.person))
        if (log.projects.isNotEmpty()) {
            val name = log.projects.firstOrNull { it.id == log.project }?.name
            RunovaChip(name ?: "All projects", { onChoose(Choosing.Project) }, icon = RunovaIcons.Folder, tone = toneOf(log.project))
        }
    }
}

@Composable
private fun Choose(
    title: String,
    all: String,
    choices: List<Pair<String, String>>,
    picked: String?,
    onPick: (String?) -> Unit,
    onClose: () -> Unit,
) {
    Sheet(title, onClose) {
        (listOf<Pair<String?, String>>(null to all) + choices).forEach { (id, name) ->
            MenuRow(name, picked = picked == id) {
                onPick(id)
                onClose()
            }
        }
    }
}

@Composable
private fun Entries(log: TeamLogView, intents: TeamIntents) {
    when {
        log.entries.isEmpty() && log.loading -> LoadingRows()
        log.entries.isEmpty() ->
            RunovaEmptyState(RunovaIcons.History, "Nothing found", "Try other words, or another filter.")
        else -> LazyColumn(
            contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(log.entries, key = { it.id }) { entry -> Entry(entry, intents) }
            if (log.more) {
                item(key = "more") {
                    RunovaButton("Older entries", intents.logMore, Modifier.fillMaxWidth(), ButtonKind.Soft, enabled = !log.loading)
                }
            }
        }
    }
}

@Composable
private fun Entry(entry: TeamLogEntry, intents: TeamIntents) {
    val colors = RunovaTheme.colors
    var open by rememberSaveable(entry.id) { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().runovaGlass(), verticalAlignment = Alignment.Top) {
        Column(
            Modifier
                .weight(1f)
                .clickable(role = Role.Button) {
                    val task = entry.task
                    if (task != null) intents.openTask(entry.run, task) else intents.open(entry.run)
                }
                .padding(start = 14.dp, top = 11.dp, bottom = 11.dp, end = if (entry.detail == null) 14.dp else 4.dp),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            RunovaText(entry.summary, style = RunovaType.labelStrong)
            RunovaText("${entry.`when`} · ${entry.meta}", style = RunovaType.small, color = colors.mutedForeground)
            if (open) entry.detail?.let { RunovaText(it, Modifier.padding(top = 5.dp), RunovaType.small) }
        }
        if (entry.detail != null) {
            IconButton(
                if (open) RunovaIcons.Up else RunovaIcons.Down,
                if (open) "Less about: ${entry.summary}" else "More about: ${entry.summary}",
                Modifier.padding(top = 4.dp, end = 4.dp),
                colors.mutedForeground,
            ) { open = !open }
        }
    }
}

package com.runovahq.app.ui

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
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaCard
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaListRow
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextArea
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import com.runovahq.app.ui.boards.IconButton
import com.runovahq.app.ui.boards.MenuRow
import com.runovahq.app.ui.boards.ProblemBar
import com.runovahq.app.ui.boards.Sheet
import com.runovahq.app.ui.boards.ToggleRow
import uniffi.runova_ffi.ProjectView
import uniffi.runova_ffi.TeamChoice
import uniffi.runova_ffi.TeamOption
import uniffi.runova_ffi.TeamStartTask
import uniffi.runova_ffi.TeamStartView

/** Giving a team its work: the project, what to do, who does it and how (E171). */
@Composable
internal fun TeamStartScreen(start: TeamStartView, projects: List<ProjectView>, busy: Boolean, error: String?, intents: TeamIntents) {
    var goal by rememberSaveable { mutableStateOf("") }
    var choosing by rememberSaveable { mutableStateOf(false) }
    Box(Modifier.fillMaxSize()) {
        RunovaScreen("Start a team", start.projectName.ifEmpty { null }, intents.back) {
            Column(Modifier.fillMaxSize().imePadding()) {
                LazyColumn(
                    Modifier.weight(1f),
                    contentPadding = PaddingValues(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    item(key = "project") {
                        RunovaListRow(
                            start.projectName.ifEmpty { "Choose a project" },
                            detail = "Where the team works",
                            icon = RunovaIcons.Folder,
                            onClick = { choosing = true },
                        )
                    }
                    if (start.loading) item(key = "loading") { LoadingRows() }
                    if (start.teams.isNotEmpty()) form(start, goal, { goal = it }, intents)
                }
                error?.let { ProblemBar(it, Modifier.padding(horizontal = 12.dp, vertical = 6.dp)) }
                if (start.teams.isNotEmpty()) {
                    RunovaButton(
                        "Start team",
                        { intents.start(if (start.fromTasks) null else goal.trim()) },
                        Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
                        enabled = start.canStart && (start.fromTasks || goal.isNotBlank()) && !busy,
                        icon = RunovaIcons.Play,
                    )
                }
            }
        }
        if (choosing) {
            Sheet("Which project", { choosing = false }) {
                projects.forEach { project ->
                    MenuRow(project.name, icon = RunovaIcons.Folder, picked = project.id == start.project) {
                        intents.startProject(project.id)
                        choosing = false
                    }
                }
            }
        }
    }
}

private fun LazyListScope.form(start: TeamStartView, goal: String, onGoal: (String) -> Unit, intents: TeamIntents) {
    item(key = "work-title") { TeamTitle("The work", if (start.fromTasks) start.tasksLabel else "") }
    item(key = "from") {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf("A goal" to false, "Open tasks" to true).forEach { (name, tasks) ->
                val picked = start.fromTasks == tasks
                RunovaChip(
                    name,
                    { intents.startFromTasks(tasks) },
                    Modifier.semantics { selected = picked },
                    tone = if (picked) ChipTone.Primary else ChipTone.Soft,
                )
            }
        }
    }
    if (!start.fromTasks) {
        item(key = "goal") { RunovaTextArea(goal, onGoal, "What should be there when the team is done?") }
    } else if (start.tasks.isEmpty()) {
        item(key = "no-tasks") { Quiet("There are no open tasks in this project. Give the team a goal instead.") }
    } else {
        items(start.tasks, key = { "task-${it.id}" }) { task -> TaskToTake(task) { intents.startTask(task.id) } }
    }

    item(key = "team-title") { TeamTitle("The team", "") }
    items(start.teams, key = { "team-${it.id}" }) { team -> TeamToPick(team) { intents.startTeam(team.id) } }

    item(key = "how-title") { TeamTitle("How it works", "") }
    item(key = "how") { How(start, intents) }
    items(start.notes, key = { "note-${it.hashCode()}" }) { note -> Note(note) }
}

@Composable
private fun Quiet(text: String) = RunovaText(text, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)

@Composable
private fun TaskToTake(task: TeamStartTask, onToggle: () -> Unit) {
    val colors = RunovaTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .runovaGlass()
            .toggleable(task.picked, role = Role.Checkbox) { onToggle() }
            .heightIn(min = 52.dp)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val shape = RoundedCornerShape(6.dp)
        Box(
            Modifier
                .size(20.dp)
                .clip(shape)
                .background(if (task.picked) colors.primary else colors.foreground.copy(alpha = 0.05f))
                .border(1.dp, if (task.picked) colors.primary else colors.foreground.copy(alpha = 0.25f), shape),
            contentAlignment = Alignment.Center,
        ) {
            if (task.picked) RunovaIcon(RunovaIcons.Check, size = 12.dp, color = colors.primaryForeground)
        }
        Column(Modifier.weight(1f)) {
            RunovaText(task.title, style = RunovaType.labelStrong)
            RunovaText(listOfNotNull(task.id, task.needs).joinToString(" · "), style = RunovaType.small, color = colors.mutedForeground)
        }
    }
}

@Composable
private fun TeamToPick(team: TeamChoice, onPick: () -> Unit) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(18.dp)
    val frame = Modifier.fillMaxWidth().runovaGlass(shape)
    Row(
        (if (team.picked) frame.background(colors.primary.copy(alpha = 0.08f)).border(1.dp, colors.primary.copy(alpha = 0.45f), shape) else frame)
            .selectable(team.picked, role = Role.RadioButton, onClick = onPick)
            .padding(14.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier
                .padding(top = 1.dp)
                .size(18.dp)
                .border(1.5.dp, if (team.picked) colors.primary else colors.foreground.copy(alpha = 0.3f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            if (team.picked) Box(Modifier.size(9.dp).clip(CircleShape).background(colors.primary))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            RunovaText(team.name, style = RunovaType.labelStrong)
            RunovaText(team.members, style = RunovaType.small, color = colors.foreground.copy(alpha = 0.8f))
            if (team.description.isNotEmpty()) RunovaText(team.description, style = RunovaType.small, color = colors.mutedForeground)
        }
    }
}

@Composable
private fun How(start: TeamStartView, intents: TeamIntents) {
    RunovaCard(Modifier.fillMaxWidth(), PaddingValues(6.dp)) {
        Column {
            ToggleRow(
                "Let the head decide what runs in parallel",
                start.parallelBlocker ?: "Only tasks that do not touch the same files, each in a folder of its own.",
                start.parallel,
                enabled = start.parallelBlocker == null,
            ) { intents.startOption(TeamOption.PARALLEL, it) }
            if (start.parallel) AtMost(start.maxParallel.toInt(), start.parallelLimit.toInt(), intents.startParallel)
            ToggleRow("Show me the plan first", "No agent starts before you approve who does what.", start.approvePlan) {
                intents.startOption(TeamOption.APPROVE_PLAN, it)
            }
            ToggleRow("Tests first", "Each task starts with tests that fail. The code comes after.", start.testFirst) {
                intents.startOption(TeamOption.TEST_FIRST, it)
            }
            ToggleRow("Land by itself", "Puts the finished work on your branch once all tests pass.", start.autoLand) {
                intents.startOption(TeamOption.AUTO_LAND, it)
            }
            RunovaText(
                start.testsLabel,
                Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                RunovaType.small,
                RunovaTheme.colors.mutedForeground,
            )
        }
    }
}

@Composable
private fun AtMost(value: Int, limit: Int, onChange: (Int) -> Unit) {
    val colors = RunovaTheme.colors
    Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        RunovaText("At most at the same time", Modifier.weight(1f), RunovaType.label)
        val soft = colors.foreground.copy(alpha = 0.06f)
        IconButton(RunovaIcons.Minus, "One less at the same time", fill = soft) { if (value > 1) onChange(value - 1) }
        RunovaText("$value", Modifier.widthIn(min = 34.dp), RunovaType.title, align = TextAlign.Center)
        IconButton(RunovaIcons.Add, "One more at the same time", fill = soft) { if (value < limit) onChange(value + 1) }
    }
}

/** Something to know before the team starts here. It stops nothing. */
@Composable
private fun Note(text: String) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.warning.copy(alpha = 0.08f))
            .border(1.dp, colors.warning.copy(alpha = 0.28f), shape)
            .padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        RunovaIcon(RunovaIcons.Info, size = 15.dp, color = colors.warning)
        RunovaText(text, Modifier.weight(1f), RunovaType.small)
    }
}

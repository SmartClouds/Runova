package com.runovahq.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaCard
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextArea
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.ui.boards.ProblemBar
import uniffi.runova_ffi.TeamDecisionView
import uniffi.runova_ffi.TeamPersonLine
import uniffi.runova_ffi.TeamQuestionView
import uniffi.runova_ffi.TeamReviewView
import uniffi.runova_ffi.TeamTaskView
import uniffi.runova_ffi.TeamTone
import uniffi.runova_ffi.TeamsScreen

/** One task: who planned, tested, built and reviewed it, and what can still be done (E171). */
@Composable
internal fun TeamTaskScreen(teams: TeamsScreen, busy: Boolean, error: String?, intents: TeamIntents) {
    val task = teams.task
    RunovaScreen(task?.title ?: teams.openTask.orEmpty(), task?.id, intents.back) {
        Box(Modifier.fillMaxSize().imePadding()) {
            if (task == null) LoadingRows() else Story(teams, task, busy, intents)
            error?.let { ProblemBar(it, Modifier.align(Alignment.BottomCenter).padding(12.dp)) }
        }
    }
}

@Composable
private fun Story(teams: TeamsScreen, task: TeamTaskView, busy: Boolean, intents: TeamIntents) {
    LazyColumn(
        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 14.dp, bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "head") { Head(task, intents) }
        unsent(teams, intents)
        if (task.canRetry) item(key = "stuck") { Stuck(task, busy, intents) }
        if (task.people.isNotEmpty()) {
            item(key = "people") {
                RunovaCard(Modifier.fillMaxWidth(), PaddingValues(14.dp)) {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        task.people.forEach { Person(it) }
                        task.merged?.let { Person(TeamPersonLine("Merged", it, null)) }
                    }
                }
            }
        }
        part("Questions", task.questions, { "question-${it.id}" }) { Question(it, task.canCorrect, busy, intents) }
        part("Reviews", task.reviews, { "review-${it.`when`}-${it.summary.hashCode()}" }) { Review(it) }
        part("Decisions", task.decisions, { "decision-${it.text.hashCode()}" }) { Decision(it) }
        if (task.canReopen) item(key = "reopen") { Reopen(task, busy, intents) }
    }
}

private fun <T> LazyListScope.part(title: String, items: List<T>, key: (T) -> String, content: @Composable (T) -> Unit) {
    if (items.isEmpty()) return
    item(key = "title-$title") { TeamTitle(title, "") }
    // The same words can be said twice, so where they stand is part of the key.
    items(items.withIndex().toList(), key = { "${it.index}-${key(it.value)}" }) { content(it.value) }
}

@Composable
private fun Head(task: TeamTaskView, intents: TeamIntents) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        TeamStatusBadge(task.status)
        task.why?.let { RunovaText(it, style = RunovaType.body) }
        if (task.terminal != null || (task.canSkip && !task.canRetry)) {
            TeamButtons {
                task.terminal?.let { terminal ->
                    RunovaButton("Open terminal", { intents.openTerminal(terminal) }, kind = ButtonKind.Soft, icon = RunovaIcons.Terminal)
                }
                if (task.canSkip && !task.canRetry) SetAside(task, intents)
            }
        }
    }
}

@Composable
private fun SetAside(task: TeamTaskView, intents: TeamIntents) =
    RunovaButton("Set aside", { intents.skip(task.id) }, kind = ButtonKind.Soft, icon = RunovaIcons.Ban)

@Composable
private fun Stuck(task: TeamTaskView, busy: Boolean, intents: TeamIntents) {
    var note by rememberSaveable(task.id) { mutableStateOf("") }
    TeamWaiting(TeamTone.WARNING, RunovaIcons.Warning, "This task can not go on by itself", null) {
        task.stuck?.let { RunovaText(it, style = RunovaType.body) }
        RunovaTextArea(note, { note = it }, "What to do differently", minHeight = 44.dp)
        TeamButtons {
            RunovaButton("Try again", { intents.retry(task.id, note.trim()) }, enabled = !busy, icon = RunovaIcons.Refresh)
            if (task.canSkip) SetAside(task, intents)
        }
    }
}

/** Opens finished work again. What is wrong with it is asked first, or nobody would know. */
@Composable
private fun Reopen(task: TeamTaskView, busy: Boolean, intents: TeamIntents) {
    var open by rememberSaveable(task.id) { mutableStateOf(false) }
    var note by rememberSaveable(task.id) { mutableStateOf("") }
    if (!open) {
        RunovaButton("Open again", { open = true }, kind = ButtonKind.Soft, icon = RunovaIcons.Undo)
        return
    }
    RunovaCard(Modifier.fillMaxWidth(), PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            RunovaTextArea(note, { note = it }, "What is wrong with it", minHeight = 64.dp)
            TeamButtons {
                RunovaButton("Open again", { intents.retry(task.id, note.trim()) }, enabled = note.isNotBlank() && !busy, icon = RunovaIcons.Undo)
                RunovaButton("Cancel", { open = false }, kind = ButtonKind.Ghost)
            }
        }
    }
}

@Composable
private fun Person(line: TeamPersonLine) {
    val colors = RunovaTheme.colors
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = false) { }, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        RunovaText(line.label, Modifier.weight(0.34f), RunovaType.label, colors.mutedForeground)
        Column(Modifier.weight(0.66f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            RunovaText(line.name, style = RunovaType.labelStrong)
            line.pick?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
        }
    }
}

@Composable
private fun Review(review: TeamReviewView) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth(), PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                RunovaBadge(review.verdict, if (review.accepted) BadgeTone.Success else BadgeTone.Warning)
                RunovaText("${review.by} · ${review.`when`}", Modifier.weight(1f), RunovaType.small, colors.mutedForeground)
            }
            RunovaText(review.summary, style = RunovaType.body)
        }
    }
}

@Composable
private fun Question(question: TeamQuestionView, canCorrect: Boolean, busy: Boolean, intents: TeamIntents) {
    val colors = RunovaTheme.colors
    var changing by rememberSaveable(question.id) { mutableStateOf(false) }
    var text by rememberSaveable(question.id) { mutableStateOf("") }
    RunovaCard(Modifier.fillMaxWidth(), PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                RunovaText("${question.by} asked", style = RunovaType.small, color = colors.mutedForeground)
                RunovaText(question.text, style = RunovaType.labelStrong.copy(fontSize = RunovaType.body.fontSize, lineHeight = RunovaType.body.lineHeight))
            }
            question.answers.forEach { answer ->
                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    val how = if (answer.correction) "changed the answer" else "answered"
                    RunovaText("${answer.by} $how", style = RunovaType.small, color = colors.mutedForeground)
                    RunovaText(answer.text, style = RunovaType.body)
                }
            }
            when {
                question.answers.isEmpty() -> RunovaText("No answer yet.", style = RunovaType.small, color = colors.warning)
                changing -> {
                    RunovaTextArea(text, { text = it }, "The new answer", minHeight = 44.dp)
                    TeamButtons {
                        RunovaButton(
                            "Send",
                            {
                                intents.answer(question.id, text.trim())
                                text = ""
                                changing = false
                            },
                            enabled = text.isNotBlank() && !busy,
                            icon = RunovaIcons.Send,
                        )
                        RunovaButton("Cancel", { changing = false }, kind = ButtonKind.Ghost)
                    }
                }
                canCorrect -> RunovaButton("Change this answer", { changing = true }, kind = ButtonKind.Soft, icon = RunovaIcons.Edit)
            }
        }
    }
}

@Composable
private fun Decision(decision: TeamDecisionView) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth(), PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            RunovaText(decision.text, style = RunovaType.labelStrong)
            decision.why?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
            RunovaText(decision.by, style = RunovaType.small, color = colors.mutedForeground.copy(alpha = 0.8f))
        }
    }
}

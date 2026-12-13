package com.runovahq.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaCard
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextArea
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import com.runovahq.app.ui.boards.IconButton
import com.runovahq.app.ui.boards.ProblemBar
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.TeamCardKind
import uniffi.runova_ffi.TeamCardView
import uniffi.runova_ffi.TeamHeadView
import uniffi.runova_ffi.TeamOption
import uniffi.runova_ffi.TeamPlanTask
import uniffi.runova_ffi.TeamRunRow
import uniffi.runova_ffi.TeamRunView
import uniffi.runova_ffi.TeamStage
import uniffi.runova_ffi.TeamStatusView
import uniffi.runova_ffi.TeamStep
import uniffi.runova_ffi.TeamTalkLine
import uniffi.runova_ffi.TeamTaskRow
import uniffi.runova_ffi.TeamTone
import uniffi.runova_ffi.TeamsScreen

/** What the Teams screens can ask the core to do (E170, E171). */
data class TeamIntents(
    val open: (String) -> Unit = {},
    /** Leaves what is on top: a task, the log, the form for a new team, or the run. */
    val back: () -> Unit = {},
    val answer: (question: String, text: String) -> Unit = { _, _ -> },
    val message: (String) -> Unit = {},
    val rejectPlan: (String) -> Unit = {},
    val approve: () -> Unit = {},
    val land: () -> Unit = {},
    val pause: () -> Unit = {},
    val resume: (withoutTests: Boolean) -> Unit = {},
    val stop: () -> Unit = {},
    val retry: (task: String, note: String) -> Unit = { _, _ -> },
    val skip: (String) -> Unit = {},
    val openTerminal: (String) -> Unit = {},
    val sendAgain: () -> Unit = {},
    val forgetUnsent: () -> Unit = {},
    val openTask: (run: String, task: String) -> Unit = { _, _ -> },
    /** The log of a run, or of every run. */
    val openLog: (run: String?) -> Unit = {},
    val logFilter: (String) -> Unit = {},
    val logSearch: (String) -> Unit = {},
    val logPerson: (String?) -> Unit = {},
    val logProject: (String?) -> Unit = {},
    val logMore: () -> Unit = {},
    val openStart: (project: String?) -> Unit = {},
    val startProject: (String) -> Unit = {},
    val startTeam: (String) -> Unit = {},
    val startFromTasks: (Boolean) -> Unit = {},
    val startTask: (String) -> Unit = {},
    val startOption: (TeamOption, Boolean) -> Unit = { _, _ -> },
    val startParallel: (Int) -> Unit = {},
    val start: (goal: String?) -> Unit = {},
)

private fun badgeOf(tone: TeamTone) = when (tone) {
    TeamTone.NEUTRAL -> BadgeTone.Neutral
    TeamTone.PRIMARY -> BadgeTone.Primary
    TeamTone.SUCCESS -> BadgeTone.Success
    TeamTone.WARNING -> BadgeTone.Warning
    TeamTone.DANGER -> BadgeTone.Danger
}

@Composable
internal fun toneInk(tone: TeamTone): Color {
    val colors = RunovaTheme.colors
    return when (tone) {
        TeamTone.NEUTRAL -> colors.mutedForeground
        TeamTone.PRIMARY -> colors.primary
        TeamTone.SUCCESS -> colors.success
        TeamTone.WARNING -> colors.warning
        TeamTone.DANGER -> colors.destructive
    }
}

@Composable
internal fun TeamStatusBadge(status: TeamStatusView) = RunovaBadge(status.label, badgeOf(status.tone), dot = status.live)

// ---- The runs ----

@Composable
fun TeamsTab(view: AppView, intents: TeamIntents) {
    val teams = view.teams
    val reason = teams.unavailable
    when {
        reason != null -> RunovaEmptyState(RunovaIcons.Team, "Not from here yet", reason)
        teams.runs.isEmpty() && teams.unsent == null ->
            if (teams.loading) {
                LoadingRows()
            } else {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    RunovaEmptyState(
                        RunovaIcons.Team,
                        "No teams yet",
                        "One agent leads, others write tests, build and review. You approve the plan and land the result.",
                    )
                    RunovaButton("Start a team", { intents.openStart(null) }, icon = RunovaIcons.Play)
                }
            }
        else -> LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item(key = "actions") {
                TeamButtons {
                    RunovaButton("Start a team", { intents.openStart(null) }, icon = RunovaIcons.Play)
                    RunovaButton("History", { intents.openLog(null) }, kind = ButtonKind.Soft, icon = RunovaIcons.History)
                }
            }
            unsent(teams, intents)
            runs("Going on", teams.runs.filter { !it.over }, intents)
            runs("Before", teams.runs.filter { it.over }, intents)
        }
    }
}

private fun LazyListScope.runs(title: String, runs: List<TeamRunRow>, intents: TeamIntents) {
    if (runs.isEmpty()) return
    item(key = "title-$title") { RunovaSectionTitle(title, Modifier.padding(top = 4.dp).semantics { heading() }) }
    items(runs, key = { it.id }) { run -> RunCard(run) { intents.open(run.id) } }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RunCard(run: TeamRunRow, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    Column(
        Modifier.fillMaxWidth().runovaGlass().clickable(role = Role.Button, onClick = onClick).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        RunovaText(run.title, style = RunovaType.title, maxLines = 2)
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            TeamStatusBadge(run.status)
            RunovaText("${run.project} · ${run.`when`}", style = RunovaType.small, color = colors.mutedForeground)
        }
        run.waitingLabel?.let { waiting ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                RunovaIcon(RunovaIcons.Notifications, size = 13.dp, color = colors.warning)
                RunovaText(waiting, style = RunovaType.labelStrong, color = colors.warning)
            }
        }
        Progress(run)
        RunovaText(run.meta, style = RunovaType.small, color = colors.mutedForeground)
    }
}

@Composable
private fun Progress(run: TeamRunRow) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Box(Modifier.fillMaxWidth().height(5.dp).clip(CircleShape).background(colors.foreground.copy(alpha = 0.1f))) {
            Box(
                Modifier
                    .fillMaxWidth(run.percent.toFloat() / 100f)
                    .fillMaxHeight()
                    .clip(CircleShape)
                    .background(if (run.over) colors.foreground.copy(alpha = 0.35f) else colors.primary),
            )
        }
        RunovaText(run.progressLabel, style = RunovaType.small, color = colors.mutedForeground)
    }
}

/** Words the connection swallowed. They stay until they arrive or are thrown away. */
internal fun LazyListScope.unsent(teams: TeamsScreen, intents: TeamIntents) {
    val words = teams.unsent ?: return
    item(key = "unsent") {
        TeamWaiting(TeamTone.WARNING, RunovaIcons.Warning, "This did not reach the computer", "The connection dropped on the way.") {
            RunovaText(words, style = RunovaType.body)
            TeamButtons {
                RunovaButton("Send again", intents.sendAgain, icon = RunovaIcons.Send)
                RunovaButton("Discard", intents.forgetUnsent, kind = ButtonKind.Ghost)
            }
        }
    }
}

// ---- One run ----

/** What is open of Teams, over the tabs. True when it drew something. */
@Composable
fun TeamsOverlay(view: AppView, intents: TeamIntents): Boolean {
    val teams = view.teams
    val log = teams.log
    val start = teams.start
    if (teams.openTask == null && log == null && start == null && teams.openRun == null) return false
    BackHandler(onBack = intents.back)
    // In the order the core leaves them again.
    when {
        teams.openTask != null -> TeamTaskScreen(teams, view.busy, view.error, intents)
        log != null -> TeamLogScreen(log, view.error, intents)
        start != null -> TeamStartScreen(start, view.projects, view.busy, view.error, intents)
        else -> RunScreen(view, intents)
    }
    return true
}

@Composable
private fun RunScreen(view: AppView, intents: TeamIntents) {
    val run = view.teams.run
    RunovaScreen(run?.row?.title ?: "Team", run?.row?.project, intents.back) {
        Box(Modifier.fillMaxSize().imePadding()) {
            if (run == null) LoadingRows() else RunList(view.teams, run, view.busy, intents)
            view.error?.let { ProblemBar(it, Modifier.align(Alignment.BottomCenter).padding(12.dp)) }
        }
    }
}

@Composable
private fun RunList(teams: TeamsScreen, run: TeamRunView, busy: Boolean, intents: TeamIntents) {
    LazyColumn(
        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 14.dp, bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "head") { RunHead(run, intents) }
        unsent(teams, intents)
        items(run.cards, key = { "card-${it.id}" }) { card -> CardThatWaits(card, run.head.name, busy, intents) }
        if (run.timeline.rows.isNotEmpty()) {
            item(key = "timeline") {
                RunovaCard(Modifier.fillMaxWidth(), PaddingValues(12.dp)) {
                    TeamTimeline(run.timeline, intents.openTerminal) { task -> intents.openTask(run.row.id, task) }
                }
            }
        }
        item(key = "tasks-title") { TeamTitle("Tasks", run.row.progressLabel) }
        items(run.tasks, key = { "task-${it.id}" }) { task -> TaskCard(task) { intents.openTask(run.row.id, task.id) } }
        // A run from the past keeps its tasks and its log, and not what was said.
        if (run.canWrite || run.head.talk.isNotEmpty() || run.head.summary != null) {
            item(key = "talk-title") { TeamTitle(run.head.name, run.head.status, live = run.head.live) }
            talk(run, intents)
        }
    }
}

@Composable
internal fun TeamTitle(text: String, detail: String, live: Boolean = false) {
    val colors = RunovaTheme.colors
    Row(
        Modifier.fillMaxWidth().padding(top = 8.dp, start = 2.dp, end = 2.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.Bottom,
    ) {
        RunovaText(text, Modifier.semantics { heading() }, RunovaType.heading)
        if (detail.isNotEmpty()) {
            RunovaText(detail, Modifier.padding(bottom = 2.dp), RunovaType.small, if (live) colors.primary else colors.mutedForeground)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RunHead(run: TeamRunView, intents: TeamIntents) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            TeamStatusBadge(run.row.status)
            RunovaText("${run.row.`when`} · ${run.row.meta}", style = RunovaType.small, color = colors.mutedForeground)
        }
        run.goal?.let { RunovaText(it, style = RunovaType.body) }
        TeamButtons {
            if (run.canPause) RunovaButton("Pause", intents.pause, kind = ButtonKind.Soft)
            // What waits below has its own button for going on, with more to choose from.
            if (run.canResume && run.cards.none { it.kind is TeamCardKind.Paused }) {
                RunovaButton("Go on", { intents.resume(false) }, icon = RunovaIcons.Play)
            }
            if (run.canStop) RunovaButton("Stop", intents.stop, kind = ButtonKind.Soft, icon = RunovaIcons.Stop)
            RunovaButton("Log", { intents.openLog(run.row.id) }, kind = ButtonKind.Soft, icon = RunovaIcons.History)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TeamButtons(content: @Composable () -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { content() }
}

// ---- What waits for the user ----

@Composable
internal fun TeamWaiting(tone: TeamTone, icon: String, title: String, description: String?, content: @Composable () -> Unit) {
    val ink = toneInk(tone)
    val shape = RoundedCornerShape(18.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(ink.copy(alpha = 0.07f))
            .border(1.dp, ink.copy(alpha = 0.3f), shape)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            RunovaIconTile(icon, badgeOf(tone))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                RunovaText(title, Modifier.semantics { heading() }, RunovaType.title)
                description?.let { RunovaText(it, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground) }
            }
        }
        content()
    }
}

@Composable
private fun CardThatWaits(card: TeamCardView, head: String, busy: Boolean, intents: TeamIntents) {
    when (val kind = card.kind) {
        is TeamCardKind.Plan -> PlanCard(card, kind, head, busy, intents)
        is TeamCardKind.Question -> QuestionCard(card, kind, busy, intents)
        is TeamCardKind.Session -> TeamWaiting(card.tone, RunovaIcons.Terminal, card.title, card.description) {
            TeamButtons {
                kind.terminal?.let { terminal ->
                    RunovaButton("Open terminal", { intents.openTerminal(terminal) }, icon = RunovaIcons.Terminal)
                }
                if (kind.canStartAgain) {
                    RunovaButton("Start again", { intents.retry(kind.task, "") }, kind = ButtonKind.Soft, icon = RunovaIcons.Refresh)
                }
            }
        }
        is TeamCardKind.Paused -> TeamWaiting(card.tone, RunovaIcons.Clock, card.title, card.description) {
            Detail(card.detail)
            TeamButtons {
                RunovaButton(kind.action, { intents.resume(false) }, enabled = !busy, icon = RunovaIcons.Play)
                if (kind.withoutTests) {
                    RunovaButton("Go on without checking tests", { intents.resume(true) }, kind = ButtonKind.Soft, enabled = !busy)
                }
            }
        }
        is TeamCardKind.Ready -> TeamWaiting(card.tone, RunovaIcons.Deploy, card.title, card.description) {
            if (kind.refused) card.detail?.let { ProblemBar(it) } else Detail(card.detail)
            TeamButtons { RunovaButton(kind.action, intents.land, enabled = !busy, icon = RunovaIcons.Deploy) }
        }
    }
}

@Composable
private fun Detail(text: String?) {
    if (text != null) RunovaText(text, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)
}

@Composable
private fun QuestionCard(card: TeamCardView, kind: TeamCardKind.Question, busy: Boolean, intents: TeamIntents) {
    var text by rememberSaveable(card.id) { mutableStateOf("") }
    val send = {
        if (text.isNotBlank()) {
            intents.answer(card.id, text.trim())
            text = ""
        }
    }
    TeamWaiting(card.tone, RunovaIcons.Comment, card.title, card.description) {
        card.detail?.let { RunovaText(it, style = RunovaType.body) }
        // One under the other, since an option can be a whole sentence and a thumb needs room.
        if (kind.options.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                kind.options.forEach { option -> Option(option, !busy) { intents.answer(card.id, option) } }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaTextField(
                text,
                { text = it },
                if (kind.options.isEmpty()) "Your answer" else "Or say it yourself",
                Modifier.weight(1f),
                label = "Your answer",
                onDone = send,
            )
            RunovaButton("Answer", send, enabled = text.isNotBlank() && !busy)
        }
    }
}

/** An answer to choose. It is read to its end, however long it is and however large the text. */
@Composable
private fun Option(text: String, enabled: Boolean, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(22.dp)
    Box(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.foreground.copy(alpha = 0.06f))
            .border(1.dp, colors.foreground.copy(alpha = 0.1f), shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .heightIn(min = 44.dp)
            .padding(horizontal = 18.dp, vertical = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        RunovaText(
            text,
            style = RunovaType.labelStrong,
            color = colors.foreground.copy(alpha = if (enabled) 0.9f else 0.5f),
            align = TextAlign.Center,
        )
    }
}

@Composable
private fun PlanCard(card: TeamCardView, kind: TeamCardKind.Plan, head: String, busy: Boolean, intents: TeamIntents) {
    val colors = RunovaTheme.colors
    var changing by rememberSaveable(card.id) { mutableStateOf(false) }
    var note by rememberSaveable(card.id) { mutableStateOf("") }
    TeamWaiting(card.tone, RunovaIcons.Checklist, card.title, card.description) {
        kind.together?.let { together ->
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                RunovaText(together, style = RunovaType.labelStrong)
                kind.why?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
            }
        }
        Column {
            kind.tasks.forEachIndexed { index, task ->
                if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(colors.foreground.copy(alpha = 0.07f)))
                PlanTask(task)
            }
        }
        if (changing) {
            RunovaTextArea(note, { note = it }, "What should change", minHeight = 64.dp)
            TeamButtons {
                RunovaButton(
                    "Send to $head",
                    {
                        intents.rejectPlan(note.trim())
                        note = ""
                        changing = false
                    },
                    enabled = note.isNotBlank() && !busy,
                    icon = RunovaIcons.Send,
                )
                RunovaButton("Cancel", { changing = false }, kind = ButtonKind.Ghost)
            }
        } else {
            TeamButtons {
                RunovaButton("Approve plan", intents.approve, enabled = !busy, icon = RunovaIcons.Check)
                RunovaButton("Ask for changes", { changing = true }, kind = ButtonKind.Soft, icon = RunovaIcons.Edit)
            }
        }
    }
}

@Composable
private fun PlanTask(task: TeamPlanTask) {
    val colors = RunovaTheme.colors
    Column(Modifier.fillMaxWidth().padding(vertical = 9.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        RunovaText("${task.id} ${task.title}", style = RunovaType.labelStrong)
        val why = listOfNotNull(task.after?.replaceFirstChar(Char::uppercase), task.why).joinToString(". ")
        if (why.isNotEmpty()) RunovaText(why, style = RunovaType.small, color = colors.mutedForeground)
        RunovaText(task.who, style = RunovaType.small, color = colors.foreground.copy(alpha = 0.8f))
    }
}

// ---- The tasks ----

@Composable
private fun TaskCard(task: TeamTaskRow, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    Column(
        Modifier.fillMaxWidth().runovaGlass().clickable(role = Role.Button, onClick = onClick).padding(13.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                RunovaText(task.title, style = RunovaType.labelStrong)
                RunovaText(
                    listOf(task.id, task.who).filter { it.isNotEmpty() }.joinToString(" · "),
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                )
            }
            TeamStatusBadge(task.status)
        }
        if (task.steps.isNotEmpty()) Steps(task)
    }
}

/** Tests, build, review and merge, as four parts that fill one after another. */
@Composable
private fun Steps(task: TeamTaskRow) {
    val colors = RunovaTheme.colors
    val inks = listOf(stageColor(TeamStage.TESTS), stageColor(TeamStage.BUILD), stageColor(TeamStage.REVIEW), colors.foreground)
    Row(
        Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = task.stepsLabel },
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        task.steps.forEachIndexed { index, step ->
            val ink = inks.getOrElse(index) { colors.foreground }
            val part = Modifier.weight(1f).height(5.dp).clip(CircleShape)
            Box(
                when (step) {
                    TeamStep.DONE -> part.background(ink)
                    TeamStep.NOW -> part.background(ink.copy(alpha = 0.5f))
                    TeamStep.NEXT -> part.background(colors.foreground.copy(alpha = 0.1f))
                    TeamStep.SKIPPED -> part.border(1.dp, colors.foreground.copy(alpha = 0.16f), CircleShape)
                },
            )
        }
    }
}

// ---- The talk with the head ----

private fun LazyListScope.talk(run: TeamRunView, intents: TeamIntents) {
    val head = run.head
    head.summary?.let { summary -> item(key = "summary") { RunovaText(summary, style = RunovaType.body) } }
    items(head.talk, key = { "talk-${it.id}" }) { line -> Bubble(line) }
    if (run.feed.isNotEmpty()) item(key = "feed") { Feed(run) }
    if (run.canWrite) item(key = "write") { Compose(head, intents) }
}

/** The last few lines of what the agents are doing. */
@Composable
private fun Feed(run: TeamRunView) {
    val colors = RunovaTheme.colors
    val mono = RunovaType.mono.copy(fontSize = RunovaType.caption.fontSize, lineHeight = RunovaType.small.lineHeight)
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.foreground.copy(alpha = 0.04f)).padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        run.feed.forEach { one ->
            Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                RunovaText(one.source, style = mono, color = colors.primary, maxLines = 1)
                RunovaText(one.line, Modifier.weight(1f), mono, colors.mutedForeground, maxLines = 1)
            }
        }
    }
}

@Composable
private fun Bubble(line: TeamTalkLine) {
    val colors = RunovaTheme.colors
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = if (line.mine) Alignment.End else Alignment.Start,
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        RunovaText(
            line.text,
            Modifier
                .widthIn(max = 300.dp)
                .clip(RoundedCornerShape(16.dp))
                .background(if (line.mine) colors.primary.copy(alpha = 0.15f) else colors.foreground.copy(alpha = 0.07f))
                .padding(horizontal = 13.dp, vertical = 9.dp),
            RunovaType.body,
        )
        RunovaText(
            listOfNotNull(line.by, line.`when`, "not read yet".takeIf { line.waiting }).joinToString(" · "),
            Modifier.padding(horizontal = 5.dp),
            RunovaType.caption,
            colors.mutedForeground,
        )
    }
}

@Composable
private fun Compose(head: TeamHeadView, intents: TeamIntents) {
    val colors = RunovaTheme.colors
    var text by rememberSaveable { mutableStateOf("") }
    val send = {
        if (text.isNotBlank()) {
            intents.message(text.trim())
            text = ""
        }
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        RunovaTextField(
            text,
            { text = it },
            "Tell ${head.name} something",
            Modifier.weight(1f),
            label = "Message to ${head.name}",
            onDone = send,
        )
        IconButton(
            RunovaIcons.Send,
            "Send to ${head.name}",
            ink = colors.primaryForeground,
            fill = colors.primary.copy(alpha = if (text.isBlank()) 0.45f else 1f),
            onClick = send,
        )
    }
}

package com.runovahq.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaCard
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaListRow
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaToggle
import com.runovahq.app.design.RunovaTokens
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaType
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.AutoFixSessionView
import uniffi.runova_ffi.PromptOptionsView
import uniffi.runova_ffi.DispatchFormView
import uniffi.runova_ffi.ErrorDetailView
import uniffi.runova_ffi.ErrorExceptionView
import uniffi.runova_ffi.ErrorIssueView
import uniffi.runova_ffi.ErrorLevel
import uniffi.runova_ffi.ErrorsScreen
import uniffi.runova_ffi.JobLogView
import uniffi.runova_ffi.WorkflowInputKind
import uniffi.runova_ffi.MonitorSource
import uniffi.runova_ffi.MonitorState
import uniffi.runova_ffi.MonitorView
import uniffi.runova_ffi.PipelineProjectView
import uniffi.runova_ffi.PipelineRunDetailView
import uniffi.runova_ffi.PipelineRunState
import uniffi.runova_ffi.PipelinesStatusView
import uniffi.runova_ffi.WorkflowView

data class MonitoringIntents(
    val open: (String) -> Unit = {},
    val close: () -> Unit = {},
    val check: (String) -> Unit = {},
    val setPaused: (String, MonitorSource, Boolean) -> Unit = { _, _, _ -> },
    val openErrors: () -> Unit = {},
    val closeErrors: () -> Unit = {},
    val openIssue: (String, String) -> Unit = { _, _ -> },
    val closeIssue: () -> Unit = {},
    val resolveIssue: () -> Unit = {},
    val reopenIssue: () -> Unit = {},
)

data class PipelineIntents(
    val openRun: (Long) -> Unit = {},
    val closeRun: () -> Unit = {},
    val openJob: (Long) -> Unit = {},
    val closeJob: () -> Unit = {},
    val dispatch: (Long) -> Unit = {},
    val submitDispatch: (Map<String, String>) -> Unit = {},
    val closeDispatch: () -> Unit = {},
    val cancel: (Long) -> Unit = {},
    val fixWithAi: (Long, String?, String?, String?) -> Unit = { _, _, _, _ -> },
    val autoFixStart: (Long, String?, String?, String?) -> Unit = { _, _, _, _ -> },
    val autoFixStop: (String) -> Unit = {},
    val autoFixRetry: (String) -> Unit = {},
    val autoFixCommit: (String) -> Unit = {},
    val autoFixDismiss: (String) -> Unit = {},
    val watchAgent: (String) -> Unit = {},
    val showAll: (Boolean) -> Unit = {},
    val openProject: (String) -> Unit = {},
)

private fun monitorBadge(state: MonitorState) = when (state) {
    MonitorState.UP -> "Up" to BadgeTone.Success
    MonitorState.DEGRADED -> "Degraded" to BadgeTone.Warning
    MonitorState.DOWN -> "Down" to BadgeTone.Danger
    MonitorState.PAUSED -> "Paused" to BadgeTone.Neutral
    MonitorState.UNKNOWN -> "Unknown" to BadgeTone.Neutral
}

private fun levelTone(level: ErrorLevel) = when (level) {
    ErrorLevel.FATAL, ErrorLevel.ERROR -> BadgeTone.Danger
    ErrorLevel.WARNING -> BadgeTone.Warning
    ErrorLevel.INFO -> BadgeTone.Primary
    ErrorLevel.DEBUG -> BadgeTone.Neutral
}

internal fun runTone(state: PipelineRunState) = when (state) {
    PipelineRunState.SUCCESS -> BadgeTone.Success
    PipelineRunState.FAILED -> BadgeTone.Danger
    PipelineRunState.RUNNING -> BadgeTone.Primary
    PipelineRunState.QUEUED, PipelineRunState.OTHER -> BadgeTone.Neutral
}

private fun LazyListScope.groupTitle(text: String) {
    item(key = "h/$text") {
        RunovaSectionTitle(text, Modifier.padding(top = 14.dp, bottom = 4.dp))
    }
}

/** The open monitor, or the Errors screens reached from Monitoring, take over the screen. */
@Composable
fun MonitorOverlay(view: AppView, intents: MonitoringIntents): Boolean {
    view.errors.detail?.let {
        IssueDetailPage(it, view.error, intents)
        return true
    }
    if (view.errors.open) {
        IssueListPage(view.errors, view.error, intents)
        return true
    }
    val all = view.monitoring.local + view.monitoring.cloud
    val monitor = all.firstOrNull { it.id == view.monitoring.open } ?: return false
    MonitorScreen(monitor, intents)
    return true
}

@Composable
fun MonitoringTab(view: AppView, intents: MonitoringIntents) {
    val screen = view.monitoring
    if (screen.local.isEmpty() && screen.cloud.isEmpty() && screen.loading) {
        LoadingRows()
        return
    }
    LazyColumn(contentPadding = PaddingValues(16.dp)) {
        // Errors come through the computer, so the row is there only while one is open.
        if (view.connection != null) {
            item(key = "errors") {
                RunovaListRow(
                    title = "Errors",
                    detail = "Issues Sentry reports to this computer",
                    icon = RunovaIcons.Warning,
                    iconTone = BadgeTone.Danger,
                    onClick = intents.openErrors,
                )
            }
        }
        groupTitle("On this computer")
        screen.localNote?.let { note ->
            item(key = "note") {
                RunovaText(note, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)
            }
        }
        items(screen.local, key = { "l/${it.id}" }) { MonitorRow(it, intents) }
        groupTitle("Runova Cloud")
        items(screen.cloud, key = { "c/${it.id}" }) { MonitorRow(it, intents) }
    }
}

@Composable
private fun MonitorRow(monitor: MonitorView, intents: MonitoringIntents) {
    val (text, tone) = monitorBadge(monitor.state)
    RunovaListRow(
        title = monitor.name,
        detail = monitor.detail ?: monitor.latencyLabel,
        icon = if (monitor.source == MonitorSource.CLOUD) RunovaIcons.Cloud else RunovaIcons.Monitoring,
        iconTone = tone,
        onClick = { intents.open(monitor.id) },
        trailing = { RunovaBadge(text, tone, dot = true) },
    )
}

@Composable
private fun MonitorScreen(monitor: MonitorView, intents: MonitoringIntents) {
    val colors = RunovaTheme.colors
    val (text, tone) = monitorBadge(monitor.state)
    RunovaScreen(monitor.name, onBack = intents.close) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            RunovaBadge(text, tone, dot = true)
            monitor.detail?.let { RunovaText(it, color = colors.mutedForeground) }
            RunovaCard(Modifier.fillMaxWidth()) {
                Row {
                    Stat("Latency", monitor.latencyLabel, Modifier.weight(1f))
                    Stat("Uptime, 24 hours", monitor.uptimeLabel, Modifier.weight(1f))
                }
            }
            if (monitor.samples.isNotEmpty()) LatencyBars(monitor.samples)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (monitor.canCheck) {
                    RunovaButton("Check now", onClick = { intents.check(monitor.id) }, Modifier.weight(1f), icon = RunovaIcons.Refresh)
                }
                if (monitor.canPause) {
                    RunovaButton(
                        if (monitor.paused) "Resume" else "Pause",
                        onClick = { intents.setPaused(monitor.id, monitor.source, !monitor.paused) },
                        Modifier.weight(1f),
                        kind = ButtonKind.Soft,
                        icon = if (monitor.paused) RunovaIcons.Play else RunovaIcons.Stop,
                    )
                }
            }
        }
    }
}

@Composable
private fun Stat(label: String, value: String?, modifier: Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        RunovaText(label, style = RunovaType.caption, color = RunovaTheme.colors.mutedForeground)
        RunovaText(value ?: "None", style = RunovaType.title)
    }
}

@Composable
private fun LatencyBars(samples: List<Double>) {
    val colors = RunovaTheme.colors
    val highest = samples.maxOrNull()?.takeIf { it > 0 } ?: 1.0
    Row(
        Modifier.fillMaxWidth().height(80.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        samples.forEach { value ->
            Box(Modifier.weight(1f).fillMaxHeight(), contentAlignment = Alignment.BottomCenter) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .fillMaxHeight((value / highest).toFloat().coerceIn(0.02f, 1f))
                        .clip(RoundedCornerShape(2.dp))
                        .background(colors.primary),
                )
            }
        }
    }
}

@Composable
private fun ProblemLine(message: String) {
    RunovaText(
        message,
        Modifier.padding(16.dp),
        style = RunovaType.small,
        color = RunovaTheme.colors.destructive,
    )
}

@Composable
private fun IssueListPage(screen: ErrorsScreen, error: String?, intents: MonitoringIntents) {
    val muted = RunovaTheme.colors.mutedForeground
    RunovaScreen("Errors", onBack = intents.closeErrors) {
        Box(Modifier.weight(1f)) {
            when {
                screen.issues.isEmpty() && screen.loading -> LoadingRows()
                screen.issues.isEmpty() && screen.problems.isEmpty() ->
                    RunovaEmptyState(RunovaIcons.Warning, screen.note.orEmpty(), "")
                else -> LazyColumn(contentPadding = PaddingValues(16.dp)) {
                    items(screen.problems) {
                        RunovaText(it, Modifier.padding(bottom = 6.dp), RunovaType.small, RunovaTheme.colors.warning)
                    }
                    items(screen.issues, key = { "${it.connectionId}/${it.id}" }) { IssueRow(it, intents) }
                    screen.cutNote?.let { note ->
                        item(key = "cut") {
                            RunovaText(note, Modifier.padding(top = 8.dp), RunovaType.small, muted)
                        }
                    }
                }
            }
        }
        error?.let { ProblemLine(it) }
    }
}

@Composable
private fun IssueRow(issue: ErrorIssueView, intents: MonitoringIntents) {
    RunovaListRow(
        title = issue.title,
        detail = issue.detailLabel,
        icon = RunovaIcons.Warning,
        iconTone = levelTone(issue.level),
        onClick = { intents.openIssue(issue.connectionId, issue.id) },
        trailing = { RunovaBadge(issue.levelLabel, levelTone(issue.level), dot = true) },
    )
}

@Composable
private fun IssueDetailPage(detail: ErrorDetailView, error: String?, intents: MonitoringIntents) {
    val colors = RunovaTheme.colors
    val issue = detail.issue
    RunovaScreen(issue?.shortId ?: "Error", onBack = intents.closeIssue) {
        Box(Modifier.weight(1f)) {
            if (issue == null) {
                LoadingRows()
            } else {
                LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item(key = "summary") { IssueSummary(issue, detail) }
                    if (detail.loading) item(key = "loading") { LoadingRows() }
                    detail.message?.let { message -> item(key = "message") { BasicText(message, style = RunovaType.mono.copy(color = colors.foreground)) } }
                    items(detail.exceptions) { ExceptionCard(it) }
                    detail.request?.let { request ->
                        item(key = "request") { LabelledText("Request", request) }
                    }
                    if (detail.tags.isNotEmpty()) {
                        item(key = "tags") { LabelledText("Tags", detail.tags.joinToString("\n")) }
                    }
                    item(key = "actions") { IssueActions(detail, intents) }
                }
            }
        }
        error?.let { ProblemLine(it) }
    }
}

@Composable
private fun IssueSummary(issue: ErrorIssueView, detail: ErrorDetailView) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            RunovaBadge(issue.levelLabel, levelTone(issue.level), dot = true)
            RunovaBadge(issue.statusLabel)
            issue.newLabel?.let { RunovaBadge(it, BadgeTone.Primary) }
        }
        RunovaText(issue.title, style = RunovaType.title)
        issue.culprit?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
        detail.metaLabel?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
        RunovaText(issue.activityLabel, style = RunovaType.small, color = colors.mutedForeground)
    }
}

@Composable
private fun ExceptionCard(exception: ErrorExceptionView) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            RunovaText(exception.title, style = RunovaType.label)
            if (exception.unhandled) RunovaBadge("Unhandled", BadgeTone.Danger)
            exception.frames.forEach { frame ->
                BasicText(frame, style = RunovaType.mono.copy(color = colors.mutedForeground))
            }
        }
    }
}

@Composable
private fun LabelledText(label: String, text: String) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        RunovaSectionTitle(label)
        RunovaText(text, style = RunovaType.small)
    }
}

@Composable
private fun IssueActions(detail: ErrorDetailView, intents: MonitoringIntents) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (detail.canResolve) RunovaButton("Resolve", onClick = intents.resolveIssue, Modifier.fillMaxWidth(), icon = RunovaIcons.Check)
        if (detail.canReopen) {
            RunovaButton(
                "Reopen",
                onClick = intents.reopenIssue,
                Modifier.fillMaxWidth(),
                kind = ButtonKind.Soft,
                icon = RunovaIcons.Refresh,
            )
        }
        detail.writeNote?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
    }
}

/** A run or its log takes over the screen. */
@Composable
fun PipelineOverlay(view: AppView, intents: PipelineIntents): Boolean {
    view.pipelines.dispatchForm?.let {
        DispatchForm(it, view.pipelines.status?.dispatchLabel ?: "Run workflow", intents)
        return true
    }
    val log = view.pipelines.log
    if (log != null) {
        JobLogScreen(log, intents)
        return true
    }
    val run = view.pipelines.run ?: return false
    RunScreen(run, intents)
    return true
}

@Composable
fun PipelinesTab(view: AppView, intents: PipelineIntents) {
    val selected = view.selectedProject
    val showAll = selected == null || view.pipelines.showAll
    Column(Modifier.fillMaxSize()) {
        if (selected != null) {
            val name = view.projects.firstOrNull { it.id == selected }?.name ?: "This project"
            Row(
                Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp).horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ScopeChip("All projects", RunovaIcons.Pipelines, showAll) { intents.showAll(true) }
                ScopeChip(name, RunovaIcons.Folder, !showAll) { intents.showAll(false) }
            }
        }
        Box(Modifier.weight(1f)) {
            if (showAll) PipelinesOverview(view, intents) else ProjectPipelines(view, intents)
        }
    }
}

@Composable
private fun ScopeChip(text: String, icon: String, on: Boolean, onClick: () -> Unit) {
    RunovaChip(text, onClick, icon = icon, tone = if (on) ChipTone.Primary else ChipTone.Soft)
}

@Composable
private fun PipelinesOverview(view: AppView, intents: PipelineIntents) {
    val overview = view.pipelines.overview
    when {
        overview == null -> LoadingRows()
        overview.problem != null -> RunovaEmptyState(RunovaIcons.Warning, overview.problem!!, "")
        overview.projects.isEmpty() -> RunovaEmptyState(
            RunovaIcons.Pipelines,
            "No projects on GitHub or GitLab",
            "Projects whose code is on GitHub or GitLab show their pipelines here.",
        )
        else -> LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items(overview.projects, key = { it.projectId }) { project ->
                ProjectPipelineCard(project) { intents.openProject(project.projectId) }
            }
        }
    }
}

@Composable
private fun ProjectPipelineCard(project: PipelineProjectView, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    val ci = project.ci
    RunovaCard(
        Modifier.fillMaxWidth().clickable(remember { MutableInteractionSource() }, null, role = Role.Button, onClick = onClick),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                RunovaIconTile(RunovaIcons.Pipelines, ci?.let { runTone(it.state) } ?: BadgeTone.Neutral)
                Column(Modifier.weight(1f)) {
                    RunovaText(project.name, style = RunovaType.title, maxLines = 1)
                    RunovaText(project.summary, style = RunovaType.small, color = colors.mutedForeground, maxLines = 2)
                }
                ci?.let { RunovaBadge(it.label, runTone(it.state), dot = true) }
            }
            project.latest?.let { run ->
                RunovaText(
                    "${run.workflowName}: ${run.title}",
                    style = RunovaType.body,
                    maxLines = 1,
                )
                RunovaText(
                    "${run.detail} · ${run.stateLabel}",
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
private fun ProjectPipelines(view: AppView, intents: PipelineIntents) {
    val status = view.pipelines.status
    when {
        status == null -> LoadingRows()
        status.problem != null -> RunovaEmptyState(RunovaIcons.Warning, status.problem!!, "")
        status.workflows.isEmpty() -> RunovaEmptyState(
            RunovaIcons.Pipelines,
            status.emptyTitle,
            status.emptyBody,
        )
        else -> WorkflowList(status, view.autoFix, view.prompts.options, intents)
    }
}

@Composable
private fun WorkflowList(
    status: PipelinesStatusView,
    sessions: List<AutoFixSessionView>,
    options: PromptOptionsView?,
    intents: PipelineIntents,
) {
    var sheet by remember { mutableStateOf<FixSheet?>(null) }
    Box(Modifier.fillMaxSize()) {
        LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items(status.workflows, key = { it.id }) { WorkflowCard(it, sessions, intents) { sheet = it } }
        }
        sheet?.let { open ->
            val branch = status.workflows.firstOrNull { it.id == open.workflowId }?.run?.branch
            FixAgentSheet(open, branch, options, intents) { sheet = null }
        }
    }
}

@Composable
private fun WorkflowCard(
    workflow: WorkflowView,
    sessions: List<AutoFixSessionView>,
    intents: PipelineIntents,
    onSheet: (FixSheet) -> Unit,
) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                RunovaIconTile(RunovaIcons.Pipelines, workflow.run?.let { runTone(it.state) } ?: BadgeTone.Neutral)
                RunovaText(workflow.name, Modifier.weight(1f), RunovaType.title)
                if (workflow.canDispatch) RunovaChip("Run", { intents.dispatch(workflow.id) }, icon = RunovaIcons.Play, tone = ChipTone.Primary)
            }
            val run = workflow.run
            if (run == null) {
                RunovaText("Never run", style = RunovaType.small, color = colors.mutedForeground)
            } else {
                RunovaListRow(
                    title = run.title,
                    detail = "#${run.number} on ${run.branch}",
                    onClick = { intents.openRun(run.id) },
                    flat = true,
                    trailing = {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            RunovaBadge(run.stateLabel, runTone(run.state), dot = true)
                            if (run.canCancel) RunovaChip("Cancel", { intents.cancel(run.id) }, icon = RunovaIcons.Ban, tone = ChipTone.Danger)
                        }
                    },
                )
            }
            WorkflowFixes(workflow, sessions, intents, onSheet)
        }
    }
}

@Composable
private fun DispatchForm(form: DispatchFormView, runLabel: String, intents: PipelineIntents) {
    val colors = RunovaTheme.colors
    val values = remember(form.workflowId) {
        mutableStateMapOf<String, String>().apply {
            form.inputs.forEach { put(it.name, it.defaultValue) }
        }
    }
    RunovaScreen(form.name, onBack = intents.closeDispatch) {
        LazyColumn(
            Modifier.weight(1f),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            items(form.inputs, key = { it.name }) { input ->
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    RunovaText(if (input.required) "${input.name} (required)" else input.name, style = RunovaType.label)
                    if (input.description.isNotEmpty()) {
                        RunovaText(input.description, style = RunovaType.small, color = colors.mutedForeground)
                    }
                    val value = values[input.name].orEmpty()
                    when (input.kind) {
                        WorkflowInputKind.TEXT -> RunovaTextField(value, { values[input.name] = it }, input.name)
                        WorkflowInputKind.TOGGLE -> RunovaToggle(
                            value == "true",
                            { values[input.name] = it.toString() },
                            input.name,
                        )
                        WorkflowInputKind.CHOICE -> Row(
                            Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            input.options.forEach { option ->
                                if (option == value) {
                                    RunovaBadge(option, BadgeTone.Primary)
                                } else {
                                    RunovaChip(option, { values[input.name] = option })
                                }
                            }
                        }
                    }
                }
            }
        }
        form.error?.let { RunovaText(it, Modifier.padding(horizontal = 16.dp), RunovaType.small, colors.destructive) }
        RunovaButton(
            runLabel,
            onClick = { intents.submitDispatch(values.toMap()) },
            Modifier.fillMaxWidth().padding(16.dp),
            icon = RunovaIcons.Play,
        )
    }
}

@Composable
private fun RunScreen(run: PipelineRunDetailView, intents: PipelineIntents) {
    RunovaScreen("Run", onBack = intents.closeRun) {
        if (run.loading) {
            LoadingRows()
        } else {
            LazyColumn(contentPadding = PaddingValues(16.dp)) {
                items(run.jobs, key = { it.id }) { job ->
                    RunovaListRow(
                        title = job.name,
                        icon = RunovaIcons.Logs,
                        iconTone = runTone(job.state),
                        onClick = { intents.openJob(job.id) },
                        trailing = { RunovaBadge(job.stateLabel, runTone(job.state), dot = true) },
                    )
                }
            }
        }
    }
}

@Composable
private fun JobLogScreen(log: JobLogView, intents: PipelineIntents) {
    val theme = RunovaTokens.Terminal
    RunovaScreen(log.name, onBack = intents.closeJob) {
        if (log.truncated) {
            RunovaText(
                "Only the end of this log is shown.",
                Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
                RunovaType.small,
                RunovaTheme.colors.mutedForeground,
            )
        }
        if (log.loading) {
            LoadingRows()
        } else {
            LazyColumn(Modifier.fillMaxSize().background(theme.background), contentPadding = PaddingValues(10.dp)) {
                items(log.lines) { line ->
                    BasicText(
                        line.text,
                        style = RunovaType.mono.copy(color = if (line.error) theme.red else theme.foreground),
                    )
                }
            }
        }
    }
}

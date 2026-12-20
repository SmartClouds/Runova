package com.runovahq.app.ui

import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.runovahq.app.design.RunovaTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.DispatchFormView
import uniffi.runova_ffi.ErrorDetailView
import uniffi.runova_ffi.ErrorExceptionView
import uniffi.runova_ffi.ErrorIssueView
import uniffi.runova_ffi.ErrorLevel
import uniffi.runova_ffi.ErrorStatus
import uniffi.runova_ffi.ErrorsScreen
import uniffi.runova_ffi.JobLogView
import uniffi.runova_ffi.WorkflowInputKind
import uniffi.runova_ffi.WorkflowInputView
import uniffi.runova_ffi.LogLineView
import uniffi.runova_ffi.MonitorChartView
import uniffi.runova_ffi.MonitorCheckView
import uniffi.runova_ffi.MonitorDetailView
import uniffi.runova_ffi.MonitorFactView
import uniffi.runova_ffi.MonitorFilter
import uniffi.runova_ffi.MonitorGroupView
import uniffi.runova_ffi.MonitorIncidentView
import uniffi.runova_ffi.MonitorServiceView
import uniffi.runova_ffi.MonitorSource
import uniffi.runova_ffi.MonitorState
import uniffi.runova_ffi.MonitorSummaryView
import uniffi.runova_ffi.MonitorView
import uniffi.runova_ffi.MonitoringScreen
import uniffi.runova_ffi.OverviewRunView
import uniffi.runova_ffi.PipelineJobView
import uniffi.runova_ffi.PipelineProjectView
import uniffi.runova_ffi.PipelineRunDetailView
import uniffi.runova_ffi.PipelineRunState
import uniffi.runova_ffi.PipelineRunView
import uniffi.runova_ffi.PipelinesOverviewView
import uniffi.runova_ffi.PipelinesScreen
import uniffi.runova_ffi.PipelinesStatusView
import uniffi.runova_ffi.ProjectCiView
import uniffi.runova_ffi.ProjectView
import uniffi.runova_ffi.Section
import uniffi.runova_ffi.WorkflowView

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val connected = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, null, true, null)

private fun check(state: MonitorState, ms: Double?) = MonitorCheckView(state, ms)

private val apiChecks = List(24) { check(MonitorState.UP, 40.0 + (it % 5) * 6) } +
    listOf(check(MonitorState.DEGRADED, 900.0), check(MonitorState.UP, 52.0), check(MonitorState.DOWN, null), check(MonitorState.UP, 44.0))

private val api = MonitorView(
    "h1", "API", MonitorSource.LOCAL, MonitorState.UP, "Up", "All good", "42 ms", "99.5%", false, true, true,
    listOf(40.0, 60.0), "api.example.com/health", "web-1", "1.4.2", "1m", "Checked 1m ago", "Next check in 1m",
    apiChecks, "Last 28 checks", "3 services, 1 failing",
)
private val shop = MonitorView(
    "m1", "Shop", MonitorSource.CLOUD, MonitorState.DOWN, "Down", "Timed out", null, "90.0%", false, false, true,
    emptyList(), "shop.example.com/health", "Northwind, Production", null, "2m", "Checked 5m ago", "From Frankfurt",
    listOf(check(MonitorState.UP, 120.0), check(MonitorState.DOWN, null)), "Last 2 checks", "1 service, 1 failing",
)

private val summary = MonitorSummaryView("1 monitor down", "94.8%", "Uptime, last 24 hours, 2 of 2 watched", 1u, 0u, 1u, 0u)

private fun fact(label: String, value: String) = MonitorFactView(label, value)

private val apiDetail = MonitorDetailView(
    api,
    listOf(fact("Response time", "42 ms"), fact("Uptime, 24 h", "99.5%"), fact("Average", "78 ms"), fact("Slowest", "900 ms")),
    MonitorChartView(
        List(24) { if (it == 6) null else 40.0 + (it % 7) * 5 },
        List(24) { if (it == 6) null else 90.0 + (it % 4) * 40 },
        500.0, listOf("500 ms", "250 ms", "0"), "Median", "Slowest 5%", "24h ago", "Now",
    ),
    listOf(
        MonitorServiceView("postgres:connection", MonitorState.UP, "Passing", "12 ms", null),
        MonitorServiceView("redis", MonitorState.DOWN, "Failing", null, "Connection refused"),
    ),
    null,
    listOf(
        MonitorIncidentView("Slow answers", MonitorState.DEGRADED, "1m ago", "Still open", true),
        MonitorIncidentView("Redis was down", MonitorState.DOWN, "1h ago", "Lasted 10m", false),
    ),
    listOf(
        fact("Address", "https://api.example.com/health"), fact("Runs on", "web-1"), fact("Checks every", "1m"),
        fact("Last check", "1m ago"), fact("Next check", "in 1m"), fact("HTTP status", "200"), fact("Version", "1.4.2"),
    ),
    null,
    false,
)

private val shopDetail = MonitorDetailView(
    shop,
    listOf(fact("Response time", "None"), fact("Uptime, 24 h", "90.0%"), fact("Average", "120 ms"), fact("Slowest", "120 ms")),
    null,
    listOf(MonitorServiceView("db", MonitorState.DOWN, "Failing", null, "Too many connections")),
    null,
    listOf(MonitorIncidentView("No answer from shop.example.com", MonitorState.DOWN, "2h ago", "Still open", true)),
    listOf(fact("Address", "https://shop.example.com/health"), fact("Checked from", "Frankfurt"), fact("HTTP status", "503")),
    "A change waits for a second check before it counts.",
    false,
)

private fun monitoring(
    local: List<MonitorView> = listOf(api),
    note: String? = null,
    detail: MonitorDetailView? = null,
    filter: MonitorFilter = MonitorFilter.ALL,
    emptyNote: String? = null,
): MonitoringScreen {
    val groups = if (emptyNote != null) {
        emptyList()
    } else {
        listOf(
            MonitorGroupView("On this computer", if (local.isEmpty()) note else null, local),
            MonitorGroupView("Runova Cloud", null, listOf(shop)),
        )
    }
    return MonitoringScreen(local, listOf(shop), false, note, detail?.monitor?.id, summary, filter, groups, emptyNote, detail)
}

private val issue = ErrorIssueView(
    "c1", "42", "WEB-3F", "TypeError: boom", "checkout/index", ErrorLevel.ERROR, "Error",
    ErrorStatus.UNRESOLVED, "Unresolved", "New", "Website, 2h ago, 12 events, 1 user", "12 events, 1 user, 2h ago",
)

private fun errorsList(
    issues: List<ErrorIssueView> = listOf(issue),
    note: String? = null,
    problems: List<String> = emptyList(),
    cutNote: String? = null,
) = ErrorsScreen(true, false, issues, note, problems, cutNote, null)

private fun errorDetail(canResolve: Boolean = true, canReopen: Boolean = false, writeNote: String? = null) = ErrorDetailView(
    "c1", "42", false, issue, "production, release 1.4.2", null,
    listOf(ErrorExceptionView("TypeError: boom", true, listOf("app.ts:7 in run", "lib.ts"))),
    "POST https://x.test/pay", listOf("browser: Chrome"), canResolve, canReopen, writeNote,
)

private val running = PipelineRunView(100, "Fix it", "master", 12u, PipelineRunState.RUNNING, "Running", true)
private val workflows = listOf(
    WorkflowView(7, "CI", true, running, emptyList()),
    WorkflowView(9, "Never", false, null, emptyList()),
)
private val job = PipelineJobView(5, "build", PipelineRunState.FAILED, "Failed")

private fun pipelines(
    problem: String? = null,
    run: PipelineRunDetailView? = null,
    log: JobLogView? = null,
    form: DispatchFormView? = null,
) = PipelinesScreen(PipelinesStatusView(problem, if (problem == null) workflows else emptyList(), "GitHub", "Run workflow", "No workflows", "This repository has no GitHub Actions workflows."), false, run, log, form, null, false, false)

private val overview = PipelinesOverviewView(
    null,
    listOf(
        PipelineProjectView(
            "p2", "API", ProjectCiView(PipelineRunState.FAILED, "Failed"), "3 workflows · 1 failed · 1 running",
            OverviewRunView("CI", "Ship it", "#41 on main", PipelineRunState.RUNNING, "Running"),
        ),
        PipelineProjectView("p3", "Docs", null, "No runs yet", null),
    ),
)

private fun everyProject(overview: PipelinesOverviewView? = null, showAll: Boolean = false) =
    emptyPipelines.copy(overview = overview, showAll = showAll)

private val website = project("p1", "Website", emptyList(), false, true)

private val inputs = listOf(
    WorkflowInputView("version", "Which version", true, WorkflowInputKind.TEXT, "", emptyList()),
    WorkflowInputView("channel", "Where to", false, WorkflowInputKind.CHOICE, "beta", listOf("beta", "stable")),
    WorkflowInputView("dry", "", false, WorkflowInputKind.TOGGLE, "false", emptyList()),
)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class OpsTest {
    @get:Rule val compose = createComposeRule()

    private fun show(view: AppView, tab: String, intents: AppIntents = AppIntents()) {
        compose.setContent { RunovaTheme(dark = true) { AppRoot(view, tab, {}, intents) } }
    }

    /** Brings a row of the open list into view, composing it if it was off screen. */
    private fun scrollTo(text: String) {
        compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText(text))
        compose.onNodeWithText(text).assertExists()
    }

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    @Test
    fun localAndCloudMonitorsAreBothShownAndLabeled() {
        show(appView(connection = connected, monitoring = monitoring()), "monitoring")

        compose.onNodeWithText("ON THIS COMPUTER").assertExists()
        compose.onNodeWithText("RUNOVA CLOUD").assertExists()
        compose.onNodeWithText("API").assertExists()
        compose.onNodeWithText("Shop").assertExists()
        snapshot("monitoring")
    }

    @Test
    fun theSummaryShowsTheDaysUptimeAndHowManyAreInEachState() {
        show(appView(connection = connected, monitoring = monitoring()), "monitoring")

        compose.onNodeWithText("94.8%").assertExists()
        compose.onNodeWithText("Uptime, last 24 hours, 2 of 2 watched").assertExists()
        compose.onNodeWithText("1 monitor down").assertExists()
        compose.onNode(hasContentDescription("Down, 1")).assertExists()
        compose.onNode(hasContentDescription("Degraded, 0")).assertExists()
    }

    @Test
    fun aStateTileNarrowsTheList() {
        val filters = mutableListOf<MonitorFilter>()
        show(
            appView(connection = connected, monitoring = monitoring()),
            "monitoring",
            AppIntents(monitoring = MonitoringIntents(filter = { filters += it })),
        )

        compose.onNode(hasContentDescription("Down, 1")).performClick()

        assertEquals(listOf(MonitorFilter.DOWN), filters)
    }

    @Test
    fun theChosenTileIsMarkedAndTappingItAgainIsSentToTheCore() {
        val filters = mutableListOf<MonitorFilter>()
        show(
            appView(connection = connected, monitoring = monitoring(filter = MonitorFilter.DOWN)),
            "monitoring",
            AppIntents(monitoring = MonitoringIntents(filter = { filters += it })),
        )

        compose.onNode(hasContentDescription("Down, 1")).assertIsSelected().performClick()

        // The core turns a second tap on the chosen state back into every monitor.
        assertEquals(listOf(MonitorFilter.DOWN), filters)
    }

    @Test
    fun aFilterThatLeavesNothingSaysSo() {
        val note = "No monitor is degraded right now."
        show(
            appView(connection = connected, monitoring = monitoring(filter = MonitorFilter.DEGRADED, emptyNote = note)),
            "monitoring",
        )

        compose.onNodeWithText(note).assertExists()
        compose.onNodeWithText("API").assertDoesNotExist()
        snapshot("monitoring-filtered")
    }

    @Test
    fun aCardShowsWhereItIsCheckedAndItsRecentChecks() {
        show(appView(connection = connected, monitoring = monitoring()), "monitoring")

        compose.onNodeWithText("web-1 · api.example.com/health · 1.4.2").assertExists()
        compose.onNode(hasContentDescription("Last 28 checks")).assertExists()
        compose.onNodeWithText("Checked 1m ago · Next check in 1m").assertExists()
        compose.onNodeWithText("3 services, 1 failing").assertExists()
        compose.onNodeWithText("Northwind, Production · shop.example.com/health").assertExists()
    }

    @Test
    fun monitorsAreThereWithNoComputerConnected() {
        val sections = mutableListOf<Section?>()
        val note = "Connect to a computer to see the monitors it runs."
        show(appView(monitoring = monitoring(emptyList(), note)), "monitors", AppIntents(openSection = { sections += it }))

        compose.onNodeWithText("Shop").assertExists()
        compose.onNodeWithText(note).assertExists()
        assertEquals(listOf<Section?>(Section.MONITORING), sections)
        snapshot("monitors-offline")
    }

    @Test
    fun aMonitorOpensAndCanBeCheckedAndPaused() {
        var checked = ""
        var paused: Triple<String, MonitorSource, Boolean>? = null
        show(
            appView(connection = connected, monitoring = monitoring(detail = apiDetail)),
            "monitoring",
            AppIntents(
                monitoring = MonitoringIntents(
                    check = { checked = it },
                    setPaused = { id, source, value -> paused = Triple(id, source, value) },
                ),
            ),
        )
        snapshot("monitor-detail")

        scrollTo("Check now")
        compose.onNodeWithText("Check now").performClick()
        compose.onNodeWithText("Pause").performClick()

        assertEquals("h1", checked)
        assertEquals(Triple("h1", MonitorSource.LOCAL, true), paused)
    }

    @Test
    fun aMonitorShowsItsServicesIncidentsAndDetails() {
        show(appView(connection = connected, monitoring = monitoring(detail = apiDetail)), "monitoring")

        compose.onNodeWithText("Average").assertExists()
        compose.onNodeWithText("900 ms").assertExists()
        compose.onNode(hasContentDescription("Response time over the last day: Median and Slowest 5%.")).assertExists()
        scrollTo("redis")
        compose.onNodeWithText("Connection refused").assertExists()
        scrollTo("Redis was down")
        compose.onNodeWithText("1h ago · Lasted 10m").assertExists()
        scrollTo("HTTP status")
        compose.onNodeWithText("https://api.example.com/health").assertExists()
        snapshot("monitor-detail-more")
    }

    @Test
    fun aCloudMonitorHasNoCheckNow() {
        show(appView(connection = connected, monitoring = monitoring(detail = shopDetail)), "monitoring")

        compose.onNodeWithText("Check now").assertDoesNotExist()
        compose.onNodeWithText("Timed out").assertExists()
        compose.onNodeWithText("A change waits for a second check before it counts.").assertExists()
        snapshot("monitor-detail-cloud")
    }

    @Test
    fun anOlderComputerSaysWhyAMonitorHasNoServices() {
        val note = "Update Runova on this computer to see services and incidents here."
        val bare = apiDetail.copy(chart = null, services = emptyList(), incidents = emptyList(), servicesNote = note)
        show(appView(connection = connected, monitoring = monitoring(detail = bare)), "monitoring")

        scrollTo("No answers to chart yet.")
        scrollTo(note)
    }

    @Test
    fun tappingAMonitorOpensIt() {
        var opened = ""
        show(
            appView(connection = connected, monitoring = monitoring()),
            "monitoring",
            AppIntents(monitoring = MonitoringIntents(open = { opened = it })),
        )

        compose.onNodeWithText("API").performClick()

        assertEquals("h1", opened)
    }

    @Test
    fun errorsAreOneTapFromMonitoring() {
        var opened = false
        show(
            appView(connection = connected, monitoring = monitoring()),
            "monitoring",
            AppIntents(monitoring = MonitoringIntents(openErrors = { opened = true })),
        )

        compose.onNodeWithText("Errors").performClick()

        assertTrue(opened)
    }

    @Test
    fun errorsNeedAComputerToBeOpen() {
        show(appView(monitoring = monitoring()), "monitors")

        compose.onNodeWithText("Errors").assertDoesNotExist()
    }

    @Test
    fun errorsAreListedWithTheirLevelAndOpen() {
        var opened = Pair("", "")
        show(
            appView(connection = connected, monitoring = monitoring(), errors = errorsList()),
            "monitoring",
            AppIntents(monitoring = MonitoringIntents(openIssue = { c, i -> opened = Pair(c, i) })),
        )

        compose.onNodeWithText("Website, 2h ago, 12 events, 1 user").assertExists()
        compose.onNodeWithText("Error").assertExists()
        snapshot("errors")
        compose.onNodeWithText("TypeError: boom").performClick()

        assertEquals(Pair("c1", "42"), opened)
    }

    @Test
    fun anEmptyErrorListSaysWhy() {
        val note = "No unresolved errors in the last 14 days."
        show(
            appView(connection = connected, monitoring = monitoring(), errors = errorsList(emptyList(), note)),
            "monitoring",
        )

        compose.onNodeWithText(note).assertExists()
    }

    @Test
    fun aConnectionItCouldNotReadIsNamedAboveTheList() {
        val screen = errorsList(problems = listOf("Acme: The vault is locked."), cutNote = "Showing the 50 most recent.")
        show(appView(connection = connected, monitoring = monitoring(), errors = screen), "monitoring")

        compose.onNodeWithText("Acme: The vault is locked.").assertExists()
        compose.onNodeWithText("Showing the 50 most recent.").assertExists()
    }

    @Test
    fun anIssueShowsWhatWentWrongAndCanBeResolved() {
        var resolved = false
        show(
            appView(connection = connected, monitoring = monitoring(), errors = errorsList().copy(detail = errorDetail())),
            "monitoring",
            AppIntents(monitoring = MonitoringIntents(resolveIssue = { resolved = true })),
        )

        compose.onNodeWithText("app.ts:7 in run").assertExists()
        compose.onNodeWithText("production, release 1.4.2").assertExists()
        compose.onNodeWithText("Unhandled").assertExists()
        snapshot("error-detail")
        compose.onNodeWithText("Resolve").performClick()

        assertTrue(resolved)
    }

    @Test
    fun aResolvedIssueCanBeReopened() {
        var reopened = false
        val detail = errorDetail(canResolve = false, canReopen = true)
        show(
            appView(connection = connected, monitoring = monitoring(), errors = errorsList().copy(detail = detail)),
            "monitoring",
            AppIntents(monitoring = MonitoringIntents(reopenIssue = { reopened = true })),
        )

        compose.onNodeWithText("Resolve").assertDoesNotExist()
        compose.onNodeWithText("Reopen").performClick()

        assertTrue(reopened)
    }

    @Test
    fun aTokenThatCannotWriteOffersNothingAndSaysWhy() {
        val note = "The Sentry token on this computer can't change issues."
        val detail = errorDetail(canResolve = false, writeNote = note)
        show(appView(connection = connected, monitoring = monitoring(), errors = errorsList().copy(detail = detail)), "monitoring")

        compose.onNodeWithText("Resolve").assertDoesNotExist()
        compose.onNodeWithText("Reopen").assertDoesNotExist()
        compose.onNodeWithText(note).assertExists()
    }

    @Test
    fun withNoProjectChosenPipelinesShowEveryProject() {
        var opened: String? = null
        show(
            appView(connection = connected, pipelines = everyProject(overview)),
            "pipelines",
            AppIntents(pipelines = PipelineIntents(openProject = { opened = it })),
        )

        compose.onNodeWithText("Failed").assertExists()
        compose.onNodeWithText("3 workflows · 1 failed · 1 running").assertExists()
        compose.onNodeWithText("CI: Ship it").assertExists()
        compose.onNodeWithText("No runs yet").assertExists()
        // With nothing chosen there is nothing to switch between.
        compose.onNodeWithText("All projects").assertDoesNotExist()
        snapshot("pipelines-overview")

        compose.onNodeWithText("API").performClick()

        assertEquals("p2", opened)
    }

    @Test
    fun theOverviewSaysWhyItIsEmpty() {
        val problem = "Update Runova on this computer to see every project's pipelines here."
        show(appView(connection = connected, pipelines = everyProject(PipelinesOverviewView(problem, emptyList()))), "pipelines")

        compose.onNodeWithText(problem).assertExists()
    }

    @Test
    fun aChosenProjectCanSwitchToEveryProjectAndBack() {
        val asked = mutableListOf<Boolean>()
        val intents = AppIntents(pipelines = PipelineIntents(showAll = { asked += it }))
        show(appView(connection = connected, projects = listOf(website), selected = "p1", pipelines = pipelines()), "pipelines", intents)

        compose.onNodeWithText("Website").assertExists()
        compose.onNodeWithText("All projects").performClick()

        assertEquals(listOf(true), asked)
    }

    @Test
    fun everyProjectStaysOnShowWithAProjectChosen() {
        val asked = mutableListOf<Boolean>()
        val intents = AppIntents(pipelines = PipelineIntents(showAll = { asked += it }))
        show(
            appView(connection = connected, projects = listOf(website), selected = "p1", pipelines = everyProject(overview, showAll = true)),
            "pipelines",
            intents,
        )

        compose.onNodeWithText("API").assertExists()
        compose.onNodeWithText("Website").performClick()

        assertEquals(listOf(false), asked)
    }

    @Test
    fun workflowsShowTheirLatestRun() {
        val sections = mutableListOf<Section?>()
        show(appView(connection = connected, selected = "p1", pipelines = pipelines()), "pipelines", AppIntents(openSection = { sections += it }))

        compose.onNodeWithText("CI").assertExists()
        compose.onNodeWithText("Running").assertExists()
        compose.onNodeWithText("Never run").assertExists()
        assertEquals(listOf<Section?>(Section.PIPELINES), sections)
        snapshot("pipelines")
    }

    @Test
    fun aComputerWithoutGhSaysSo() {
        val problem = "GitHub CLI isn't signed in on this computer."
        show(appView(connection = connected, selected = "p1", pipelines = pipelines(problem)), "pipelines")

        compose.onNodeWithText(problem).assertExists()
    }

    @Test
    fun aRunOpensAndCanBeCancelled() {
        var opened = 0L
        var cancelled = 0L
        val intents = PipelineIntents(openRun = { opened = it }, cancel = { cancelled = it })
        show(appView(connection = connected, selected = "p1", pipelines = pipelines()), "pipelines", AppIntents(pipelines = intents))

        compose.onNodeWithText("Fix it").performClick()
        compose.onNodeWithText("Cancel").performClick()

        assertEquals(100L, opened)
        assertEquals(100L, cancelled)
    }

    @Test
    fun aWorkflowCanBeRun() {
        var dispatched = 0L
        show(
            appView(connection = connected, selected = "p1", pipelines = pipelines()),
            "pipelines",
            AppIntents(pipelines = PipelineIntents(dispatch = { dispatched = it })),
        )

        compose.onNodeWithText("Run").performClick()

        assertEquals(7L, dispatched)
    }

    @Test
    fun aFormCollectsAWorkflowsInputs() {
        var sent: Map<String, String>? = null
        val form = DispatchFormView(11, "Release", inputs, null)
        show(
            appView(connection = connected, selected = "p1", pipelines = pipelines(form = form)),
            "pipelines",
            AppIntents(pipelines = PipelineIntents(submitDispatch = { sent = it })),
        )

        compose.onNode(hasSetTextAction()).performTextInput("1.2.3")
        compose.onNodeWithText("stable").performClick()
        compose.onNode(hasContentDescription("dry")).performClick()
        snapshot("pipeline-form")
        compose.onNodeWithText("Run workflow").performClick()

        assertEquals(mapOf("version" to "1.2.3", "channel" to "stable", "dry" to "true"), sent)
    }

    @Test
    fun aFormSaysWhatIsMissing() {
        val form = DispatchFormView(11, "Release", inputs, "Fill in version.")
        show(appView(connection = connected, selected = "p1", pipelines = pipelines(form = form)), "pipelines")

        compose.onNodeWithText("Fill in version.").assertExists()
    }

    @Test
    fun aRunListsItsJobs() {
        var opened = 0L
        show(
            appView(connection = connected, selected = "p1", pipelines = pipelines(run = PipelineRunDetailView(100, false, listOf(job)))),
            "pipelines",
            AppIntents(pipelines = PipelineIntents(openJob = { opened = it })),
        )

        compose.onNodeWithText("build").performClick()

        assertEquals(5L, opened)
        snapshot("pipeline-run")
    }

    @Test
    fun aLogShowsItsLinesAndSaysWhenItWasCut() {
        var closed = false
        val log = JobLogView(5, "build", false, true, listOf(LogLineView("boom", true)))
        show(
            appView(connection = connected, selected = "p1", pipelines = pipelines(run = PipelineRunDetailView(100, false, listOf(job)), log = log)),
            "pipelines",
            AppIntents(pipelines = PipelineIntents(closeJob = { closed = true })),
        )

        compose.onNodeWithText("boom").assertExists()
        compose.onNodeWithText("Only the end of this log is shown.").assertExists()
        snapshot("pipeline-log")
        compose.onNode(hasContentDescription("Back")).performClick()

        assertTrue(closed)
    }
}

package com.runovahq.app.ui

import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.isNotSelected
import androidx.compose.ui.test.isSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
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
import uniffi.runova_ffi.AgentState
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.AuthState
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.CursorView
import uniffi.runova_ffi.FrameView
import uniffi.runova_ffi.LineView
import uniffi.runova_ffi.PipelineRunState
import uniffi.runova_ffi.ProjectCiView
import uniffi.runova_ffi.ProjectView
import uniffi.runova_ffi.RunView
import uniffi.runova_ffi.Section
import uniffi.runova_ffi.TerminalItem
import uniffi.runova_ffi.CliFilter
import uniffi.runova_ffi.CliListView
import uniffi.runova_ffi.CliSort
import uniffi.runova_ffi.cliListSample
import uniffi.runova_ffi.TerminalProcessView
import uniffi.runova_ffi.TerminalView

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val connected = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, "483921", true, null)
private val project = project("p1", "Website", listOf("web"), true, true)
private const val MINUTE = 60_000L
private val claude = TerminalItem("t1", "Claude", "p1", "claude-code", AgentState.NEEDS_INPUT, FIXED_NOW - 5 * MINUTE)
private val shell = TerminalItem("t2", "Terminal", null, null, null, FIXED_NOW - 40 * MINUTE)
private val codex = TerminalItem("t3", "Codex", "p1", "codex-cli", AgentState.WORKING, FIXED_NOW - 12 * MINUTE)
private val gemini = TerminalItem("t4", "Gemini", "p1", "gemini-cli", AgentState.DONE, FIXED_NOW - 90 * MINUTE)
private val review = TerminalItem("t5", "Review", null, "claude-code", AgentState.NEEDS_INPUT, FIXED_NOW - 2 * MINUTE)
private val busy = listOf(claude, shell, codex, gemini, review)

private fun run(text: String, fg: UInt? = null, cursor: Boolean = false) =
    RunView(text, fg, null, false, false, false, false, cursor)

private val frame = FrameView(
    40u,
    4u,
    CursorView(2u, 2u),
    listOf(
        LineView(listOf(run("~/website"))),
        LineView(listOf(run("build ", 0x7FD962u), run("passed in 4s"))),
        LineView(listOf(run("$ "), run(" ", cursor = true))),
        LineView(emptyList()),
    ),
)

private fun terminal(scrolled: Boolean = false, ended: Boolean = false, reason: String? = null) =
    TerminalView("t1", "Claude", "Website \u00b7 Claude Code", frame, scrolled, ended, reason)

private fun clis(
    terminals: List<TerminalItem> = busy,
    query: String = "",
    filter: CliFilter = CliFilter.ALL,
    sort: CliSort = CliSort.STATUS,
    selected: String? = null,
) = cliListSample(terminals, listOf(project), selected, query, filter, sort, FIXED_NOW)

private fun view(
    terminals: List<TerminalItem> = listOf(claude, shell),
    terminal: TerminalView? = null,
    processes: List<TerminalProcessView> = emptyList(),
    selected: String? = null,
    cliList: CliListView? = null,
) = appView(
    connection = connected,
    projects = listOf(project),
    selected = selected,
    terminals = terminals,
    cliList = cliList ?: clis(terminals, selected = selected),
    terminal = terminal,
    processes = processes,
)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class DeviceTest {
    @get:Rule val compose = createComposeRule()

    private fun show(view: AppView, tab: String = "clis", intents: AppIntents = AppIntents(), onTab: (String) -> Unit = {}) {
        compose.setContent { RunovaTheme(dark = true) { AppRoot(view, tab, onTab, intents) } }
    }

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    @Test
    fun theListShowsEachCliAndWhatItIsDoing() {
        show(view())

        compose.onNodeWithText("Claude").assertExists()
        compose.onNodeWithText("Needs input").assertExists()
        compose.onNodeWithText("Terminal").assertExists()
        snapshot("clis")
    }

    @Test
    fun theListRefreshesOnlyWhileItIsOnShow() {
        val sections = mutableListOf<Section?>()
        show(view(), intents = AppIntents(openSection = { sections += it }))

        compose.waitForIdle()

        assertEquals(listOf<Section?>(Section.CLIS), sections)
    }

    @Test
    fun aTerminalPausesTheListBehindIt() {
        val sections = mutableListOf<Section?>()
        show(view(terminal = terminal()), intents = AppIntents(openSection = { sections += it }))

        compose.waitForIdle()

        assertEquals(listOf<Section?>(null), sections)
    }

    @Test
    fun tappingACliOpensIt() {
        var opened = ""
        show(view(), intents = AppIntents(openTerminal = { opened = it }))

        compose.onNodeWithText("Claude").performClick()

        assertEquals("t1", opened)
    }

    @Test
    fun anEmptyListSaysSo() {
        show(view(terminals = emptyList()))

        compose.onNodeWithText("No CLIs running").assertExists()
    }

    @Test
    fun theListIsGroupedByStatusWithTabsThatCount() {
        show(view(terminals = busy))

        compose.onNodeWithText("NEEDS INPUT").assertExists()
        compose.onNodeWithText("WORKING").assertExists()
        compose.onNodeWithText("SHELLS").assertExists()
        compose.onNodeWithContentDescription("All, 5").assertExists()
        compose.onNodeWithContentDescription("Needs input, 2").assertExists()
        compose.onNodeWithText("Website \u00b7 Codex").assertExists()
        compose.onNodeWithText("12m ago").assertExists()
        snapshot("clis-grouped")
    }

    @Test
    fun aTabNarrowsTheList() {
        var chosen: CliFilter? = null
        show(view(terminals = busy), intents = AppIntents(clis = ClisIntents(filter = { chosen = it })))

        compose.onNodeWithContentDescription("Working, 1").performClick()

        assertEquals(CliFilter.WORKING, chosen)
    }

    @Test
    fun aChosenTabIsMarkedAndItsListHasNoHeadings() {
        show(view(terminals = busy, cliList = clis(filter = CliFilter.NEEDS_INPUT)))

        compose.onNodeWithContentDescription("Needs input, 2").assert(isSelected())
        compose.onNodeWithText("NEEDS INPUT").assertDoesNotExist()
        compose.onNodeWithText("2 of 5").assertExists()
        // Already showing them, so nothing points there.
        compose.onNodeWithText("2 CLIs need your input").assertDoesNotExist()
        snapshot("clis-needs-input")
    }

    @Test
    fun typingSearchesTheList() {
        val typed = mutableListOf<String>()
        show(view(terminals = busy), intents = AppIntents(clis = ClisIntents(search = { typed += it })))

        compose.onNodeWithContentDescription("Search CLIs").performTextInput("gem")

        assertEquals("gem", typed.last())
    }

    @Test
    fun theSearchCanBeClearedInOneTap() {
        val typed = mutableListOf<String>()
        show(
            view(terminals = busy, cliList = clis(query = "gem")),
            intents = AppIntents(clis = ClisIntents(search = { typed += it })),
        )

        compose.onNodeWithContentDescription("Clear search").performClick()

        assertEquals("", typed.last())
    }

    @Test
    fun nothingFoundSaysSoAndOffersEverythingBack() {
        var cleared = false
        show(
            view(terminals = busy, cliList = clis(query = "zzz")),
            intents = AppIntents(clis = ClisIntents(clearFilters = { cleared = true })),
        )

        compose.onNodeWithText("Nothing matches \u201czzz\u201d.").assertExists()
        compose.onNodeWithText("Show all CLIs").performClick()

        assertTrue(cleared)
        snapshot("clis-no-match")
    }

    @Test
    fun theSortButtonOpensTheOrders() {
        var sorted: CliSort? = null
        show(view(terminals = busy), intents = AppIntents(clis = ClisIntents(sort = { sorted = it })))

        compose.onNodeWithContentDescription("Sort by Name").assertDoesNotExist()
        compose.onNodeWithContentDescription("Sort").performClick()
        compose.onNodeWithContentDescription("Sort by Status").assert(isSelected())
        snapshot("clis-sort")
        compose.onNodeWithContentDescription("Sort by Project").performClick()

        assertEquals(CliSort.PROJECT, sorted)
    }

    @Test
    fun byProjectEachProjectHasItsHeading() {
        show(view(terminals = busy, cliList = clis(sort = CliSort.PROJECT)))

        compose.onNodeWithText("WEBSITE").assertExists()
        compose.onNodeWithText("NO PROJECT").assertExists()
    }

    @Test
    fun theWaitingOnesAreOneTapAway() {
        var shown = false
        show(view(terminals = busy), intents = AppIntents(clis = ClisIntents(showWaiting = { shown = true })))

        compose.onNodeWithText("2 CLIs need your input").performClick()

        assertTrue(shown)
    }

    @Test
    fun theCountShowsOnlyOnceTheListIsNarrowed() {
        show(view(terminals = busy))

        // The All tab says it already.
        compose.onNodeWithText("5 CLIs").assertDoesNotExist()
    }

    @Test
    fun choosingAProjectShowsItsClis() {
        var selected: String? = null
        var tab = ""
        show(
            view(),
            tab = "projects",
            intents = AppIntents(selectProject = { selected = it }),
            onTab = { tab = it },
        )

        compose.onNodeWithText("Website").performClick()

        assertEquals("p1", selected)
        assertEquals("clis", tab)
    }

    @Test
    fun aProjectsPipelineBadgeOpensItsPipelines() {
        var opened: String? = null
        var selected: String? = null
        var tab = ""
        val sections = mutableListOf<Section?>()
        val failing = project.copy(ci = ProjectCiView(PipelineRunState.FAILED, "Failed"))
        show(
            appView(connection = connected, projects = listOf(failing)),
            tab = "projects",
            intents = AppIntents(
                selectProject = { selected = it },
                openSection = { sections += it },
                pipelines = PipelineIntents(openProject = { opened = it }),
            ),
            onTab = { tab = it },
        )

        compose.onNodeWithContentDescription("Pipelines Failed").performClick()

        assertEquals("p1", opened)
        assertEquals("pipelines", tab)
        // The badge is its own target; the row behind it does not open the project's CLIs.
        assertEquals(null, selected)
        // The list keeps its badges fresh while it is on show.
        assertEquals(listOf<Section?>(Section.PROJECTS), sections)
        snapshot("projects-badges")
    }

    @Test
    fun aChosenProjectFiltersTheListAndCanBeCleared() {
        var selected: String? = "p1"
        show(view(selected = "p1"), intents = AppIntents(selectProject = { selected = it }))

        compose.onNodeWithText("Claude").assertExists()
        compose.onNodeWithText("Terminal").assertDoesNotExist()
        compose.onNodeWithContentDescription("Show every project's CLIs, not only Website").performClick()

        assertEquals(null, selected)
    }

    @Test
    fun aTerminalDrawsItsScreen() {
        show(view(terminal = terminal()))

        compose.onNodeWithText("~/website").assertExists()
        compose.onNodeWithText("build passed in 4s").assertExists()
        snapshot("terminal")
    }

    @Test
    fun aKeyIsSentAsItsBytes() {
        var sent = ""
        show(view(terminal = terminal()), intents = AppIntents(terminalInput = { sent = it }))

        compose.onNodeWithText("Ctrl C").performClick()

        assertEquals("\u0003", sent)
    }

    @Test
    fun aTypedCommandIsSentWithEnter() {
        var sent = ""
        show(view(terminal = terminal()), intents = AppIntents(terminalInput = { sent = it }))

        compose.onNode(hasSetTextAction()).performTextInput("ls")
        compose.onNodeWithContentDescription("Send").performClick()

        assertEquals("ls\r", sent)
    }

    @Test
    fun sendingAnEmptyLinePressesEnter() {
        var sent = ""
        show(view(terminal = terminal()), intents = AppIntents(terminalInput = { sent = it }))

        compose.onNodeWithContentDescription("Send").performClick()

        assertEquals("\r", sent)
    }

    @Test
    fun anArrowKeyIsNamedForScreenReadersAndSendsItsEscape() {
        var sent = ""
        show(view(terminal = terminal()), intents = AppIntents(terminalInput = { sent = it }))

        compose.onNodeWithContentDescription("Up").performClick()

        assertEquals("\u001b[A", sent)
    }

    @Test
    fun theTerminalSaysWhichProjectAndCliItIs() {
        show(view(terminal = terminal()))

        compose.onNodeWithText("Website \u00b7 Claude Code").assertExists()
    }

    @Test
    fun theTextCanBeMadeLargerAndBackToFitting() {
        show(view(terminal = terminal()))

        val size = compose.onNodeWithContentDescription("Text size")
        size.assert(isNotSelected())
        size.performClick()
        size.assert(isSelected())
        snapshot("terminal-larger")
        size.performClick()
        size.performClick()
        size.assert(isNotSelected())
    }

    @Test
    fun backLeavesTheTerminal() {
        var closed = false
        show(view(terminal = terminal()), intents = AppIntents(closeTerminal = { closed = true }))

        compose.onNodeWithText("Claude").assertExists()
        compose.onNode(androidx.compose.ui.test.hasContentDescription("Back")).performClick()

        assertTrue(closed)
    }

    @Test
    fun readingHistoryOffersAWayBack() {
        var scrolled = 0
        show(view(terminal = terminal(scrolled = true)), intents = AppIntents(terminalScroll = { scrolled = it }))

        compose.onNodeWithText("Back to live").performClick()

        assertTrue(scrolled < 0)
        snapshot("terminal-history")
    }

    @Test
    fun anEndedTerminalSaysWhyAndTakesNoInput() {
        show(view(terminal = terminal(ended = true, reason = "That terminal has closed.")))

        compose.onNodeWithText("That terminal has closed.").assertExists()
        compose.onNodeWithContentDescription("Send").assertDoesNotExist()
        snapshot("terminal-ended")
    }

    @Test
    fun anEndedTerminalLeadsBackToTheList() {
        var closed = false
        show(
            view(terminal = terminal(ended = true, reason = "That terminal has closed.")),
            intents = AppIntents(closeTerminal = { closed = true }),
        )

        compose.onNodeWithText("Back to CLIs").performClick()

        assertTrue(closed)
    }

    @Test
    fun processesOpenFromTheTerminal() {
        var asked = ""
        val process = TerminalProcessView("node", 12.5, 2048uL, "12.5%", "2 KB")
        show(
            view(terminal = terminal(), processes = listOf(process)),
            intents = AppIntents(loadProcesses = { asked = it }),
        )

        compose.onNodeWithContentDescription("Processes").performClick()

        assertEquals("t1", asked)
        compose.onNodeWithText("node").assertExists()
        compose.onNodeWithText("12.5% CPU, 2 KB").assertExists()
        snapshot("terminal-processes")
    }
}

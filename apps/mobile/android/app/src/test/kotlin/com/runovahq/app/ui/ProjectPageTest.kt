package com.runovahq.app.ui

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.runovahq.app.design.RunovaTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.runova_ffi.AgentState
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.CliChoiceView
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.NewCliView
import uniffi.runova_ffi.PipelineRunState
import uniffi.runova_ffi.ProjectCiView
import uniffi.runova_ffi.ProjectSection
import uniffi.runova_ffi.Section
import uniffi.runova_ffi.TerminalItem

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val connected = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, "483921", true, null)
private val shop = project(
    "shop", "northwind-shop", listOf("web"), pinned = true, iconBgColor = "#2563ebff", iconColor = "#ffffffff",
    description = "The storefront and checkout",
    ci = ProjectCiView(PipelineRunState.FAILED, "Failed"),
)
private val api = project(
    "api", "northwind-api", listOf("api"), pinned = true, iconBgColor = "#16a34aff", iconColor = "#ffffffff",
    agentType = "codex", agentLabel = "Codex",
)
private val notes = project("notes", "design-notes", hasRepository = false, iconBgColor = "#ea580cff", iconColor = "#ffffffff")
private const val MINUTE = 60_000L
private val running = listOf(
    TerminalItem("t1", "Claude", "shop", "claude-code", AgentState.NEEDS_INPUT, FIXED_NOW - 5 * MINUTE),
    TerminalItem("t2", "Codex", "shop", "codex-cli", AgentState.WORKING, FIXED_NOW - 12 * MINUTE),
    TerminalItem("t3", "Terminal", "shop", null, null, FIXED_NOW - 40 * MINUTE),
    TerminalItem("t4", "Gemini", "api", "gemini-cli", AgentState.WORKING, FIXED_NOW - 2 * MINUTE),
    TerminalItem("t5", "Loose", null, null, null, FIXED_NOW - MINUTE),
)

private fun view(selected: String? = "shop") = appView(
    connection = connected,
    projects = listOf(shop, api, notes),
    selected = selected,
    terminals = running,
)

private fun choosing(
    loading: Boolean = false,
    choices: List<CliChoiceView> = listOf(
        CliChoiceView("claude-code", "Claude Code CLI", true),
        CliChoiceView("codex-cli", "Codex CLI", false),
        CliChoiceView("gemini-cli", "Gemini CLI", false),
    ),
    starting: String? = null,
    message: String? = null,
): AppView = view().let {
    it.copy(cliList = it.cliList.copy(newCli = NewCliView("shop", "northwind-shop", loading, choices, starting, message)))
}

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class ProjectPageTest {
    @get:Rule val compose = createComposeRule()

    private fun show(view: AppView, tab: String = PROJECT_TAB, intents: AppIntents = AppIntents(), onTab: (String) -> Unit = {}) {
        compose.setContent { RunovaTheme(dark = true) { AppRoot(view, tab, onTab, intents) } }
    }

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    @Test
    fun aProjectOpensOnItsClisWithItsTabsAndNameOnTop() {
        show(view())

        compose.onNodeWithText("northwind-shop").assertExists()
        compose.onNodeWithText("Sam's desk \u00b7 Claude Code").assertExists()
        compose.onNodeWithContentDescription("CLIs, 3 CLIs, 1 needs your input").assertIsSelected()
        compose.onNodeWithContentDescription("Git").assertExists()
        compose.onNodeWithContentDescription("Pipelines, Failed").assertExists()
        compose.onNodeWithContentDescription("Tasks").assertExists()
        // Only its own CLIs, and no chip to widen the list: the page is the project.
        compose.onNodeWithText("Claude").assertExists()
        compose.onNodeWithText("Gemini").assertDoesNotExist()
        compose.onNodeWithContentDescription("Show every project's CLIs, not only northwind-shop").assertDoesNotExist()
        snapshot("project-page")
    }

    @Test
    fun aNewCliIsOneTapAwayOnAProjectsPage() {
        var asked = 0
        show(view(), intents = AppIntents(clis = ClisIntents(new = { asked++ })))

        compose.onNodeWithContentDescription("New CLI").performClick()

        assertEquals(1, asked)
    }

    @Test
    fun aProjectWithNothingRunningOffersToStartOne() {
        var asked = 0
        show(view("notes"), intents = AppIntents(clis = ClisIntents(new = { asked++ })))

        compose.onNodeWithText("No CLIs running").assertExists()
        compose.onNodeWithText("New CLI").performClick()

        assertEquals(1, asked)
        snapshot("project-page-no-clis")
    }

    @Test
    fun theListOfEveryProjectsClisHasNoProjectToStartOneIn() {
        show(view(null), "clis")

        compose.onNodeWithText("Gemini").assertExists()
        compose.onNodeWithContentDescription("New CLI").assertDoesNotExist()
    }

    @Test
    fun theInstalledClisAreOfferedAndTheOnePickedStarts() {
        val started = mutableListOf<String>()
        show(choosing(), intents = AppIntents(clis = ClisIntents(start = { started += it })))

        compose.onNodeWithText("Starts in northwind-shop on this computer and opens here.").assertExists()
        compose.onNodeWithText("Default").assertExists()
        snapshot("new-cli")
        compose.onNodeWithText("Codex CLI").performClick()

        assertEquals(listOf("codex-cli"), started)
    }

    @Test
    fun whileOneStartsNoOtherCanBePicked() {
        show(choosing(starting = "codex-cli"))

        compose.onNodeWithText("Starting").assertExists()
        compose.onNodeWithText("Codex CLI").assertIsNotEnabled()
        compose.onNodeWithText("Gemini CLI").assertIsNotEnabled()
    }

    @Test
    fun whyOneDidNotStartIsSaidAboveTheChoices() {
        show(choosing(message = "The terminal could not start."))

        compose.onNodeWithText("The terminal could not start.").assertExists()
        compose.onNodeWithText("Codex CLI").assertExists()
        snapshot("new-cli-failed")
    }

    @Test
    fun theChoicesClose() {
        var closed = 0
        show(choosing(), intents = AppIntents(clis = ClisIntents(closeNew = { closed++ })))

        compose.onNodeWithContentDescription("Close").performClick()

        assertEquals(1, closed)
    }

    @Test
    fun eachTabKeepsItsOwnPartFresh() {
        val sections = mutableListOf<Section?>()
        show(view(), "project/pipelines", AppIntents(openSection = { sections += it }))

        compose.waitForIdle()

        assertEquals(listOf<Section?>(Section.PIPELINES), sections)
        compose.onNodeWithContentDescription("Pipelines, Failed").assertIsSelected()
    }

    @Test
    fun aTabOfThePageStaysOnThePage() {
        val tabs = mutableListOf<String>()
        val opened = mutableListOf<String?>()
        show(view(), intents = AppIntents(openProject = { opened += it }), onTab = { tabs += it })

        compose.onNodeWithContentDescription("Git").performClick()
        compose.onNodeWithContentDescription("Pipelines, Failed").performClick()

        assertEquals(listOf("project/git", "project/pipelines"), tabs)
        assertEquals(emptyList<String?>(), opened)
    }

    @Test
    fun gitSitsUnderTheProjectsName() {
        show(view(), "project/git")

        compose.onNodeWithText("northwind-shop").assertExists()
        compose.onNodeWithContentDescription("Git").assertIsSelected()
    }

    @Test
    fun theOlderGitAndTasksTabsOpenTheirTabsOfThePage() {
        assertEquals(ProjectSection.GIT, projectSectionOf("git"))
        assertEquals(ProjectSection.TASKS, projectSectionOf("tasks"))
        assertEquals(ProjectSection.CLIS, projectSectionOf("project"))
        assertEquals(ProjectSection.PIPELINES, projectSectionOf("project/pipelines"))
        assertEquals(null, projectSectionOf("clis"))
        assertEquals("project/tasks", projectTab(ProjectSection.TASKS))
    }

    @Test
    fun aProjectWithoutARepositoryHasNoPipelinesAndFallsBackToItsClis() {
        show(view("notes"), "project/pipelines")

        compose.onNodeWithContentDescription("Pipelines, Failed").assertDoesNotExist()
        compose.onNodeWithContentDescription("CLIs").assertIsSelected()
    }

    @Test
    fun backAndTheBarLeaveThePageAndLetTheProjectGo() {
        val tabs = mutableListOf<String>()
        val opened = mutableListOf<String?>()
        show(view(), intents = AppIntents(openProject = { opened += it }), onTab = { tabs += it })

        compose.onNodeWithContentDescription("Back to projects").performClick()
        compose.onNodeWithText("CLIs").performClick()

        assertEquals(listOf("projects", "clis"), tabs)
        assertEquals(listOf<String?>(null, null), opened)
    }

    @Test
    fun theSwitcherOpensAnotherProjectOnTheSameTab() {
        val tabs = mutableListOf<String>()
        val opened = mutableListOf<String?>()
        show(view(), "project/git", AppIntents(openProject = { opened += it }), onTab = { tabs += it })

        compose.onNodeWithContentDescription("northwind-shop, switch project").performClick()
        compose.onNodeWithText("Switch project").assertExists()
        compose.onNodeWithContentDescription("1 CLI").assertExists()
        snapshot("project-switcher")
        compose.onNodeWithText("northwind-api").performClick()

        assertEquals(listOf<String?>("api"), opened)
        assertEquals(emptyList<String>(), tabs)
        compose.onNodeWithText("Switch project").assertDoesNotExist()
    }

    @Test
    fun theBarHasNoGitAndOffersTheInbox() {
        show(view(selected = null), "clis")

        compose.onNodeWithText("Inbox").assertExists()
        compose.onNodeWithText("Git").assertDoesNotExist()
        // The CLIs tab is every project's again.
        compose.onNodeWithText("Gemini").assertExists()
    }

    @Test
    fun aProjectNotLoadedYetShowsTheList() {
        show(appView(connection = connected, projects = listOf(shop), selected = null), PROJECT_TAB)

        compose.onNodeWithContentDescription("More for northwind-shop").assertExists()
    }
}

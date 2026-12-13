package com.runovahq.app.ui

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import androidx.test.ext.junit.runners.AndroidJUnit4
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
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.ProjectView
import uniffi.runova_ffi.TeamOption
import uniffi.runova_ffi.TeamSample
import uniffi.runova_ffi.TeamsScreen
import uniffi.runova_ffi.demoTeamsSample

/** A task's story, the log and starting a team on Android (E171), as the core has the demo's team. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class TeamsMoreTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private val computer = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, "483921", true, null)
    private val projects = listOf("northwind-shop", "northwind-api")
        .map { ProjectView(it, it, emptyList(), true, true, null, null, null) }
    private val asked = mutableListOf<String>()
    private var screen by mutableStateOf(demoTeamsSample(TeamSample.EMPTY))

    private val intents = TeamIntents(
        open = { asked += "open $it" },
        back = { asked += "back" },
        answer = { id, text -> asked += "answer $id $text" },
        retry = { id, note -> asked += "retry $id $note" },
        skip = { asked += "skip $it" },
        openTerminal = { asked += "terminal $it" },
        openTask = { run, task -> asked += "task $run $task" },
        openLog = { asked += "log $it" },
        logFilter = { asked += "filter $it" },
        logSearch = { asked += "search $it" },
        logPerson = { asked += "person $it" },
        logProject = { asked += "project $it" },
        logMore = { asked += "more" },
        openStart = { asked += "start in $it" },
        startProject = { asked += "project $it" },
        startTeam = { asked += "team $it" },
        startFromTasks = { asked += "tasks $it" },
        startTask = { asked += "pick $it" },
        startOption = { option, on -> asked += "$option $on" },
        startParallel = { asked += "at most $it" },
        start = { asked += "start $it" },
    )

    private fun show(teams: TeamsScreen, dark: Boolean = true, size: Float = 1f) {
        screen = teams
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, size)) {
                RunovaTheme(dark) {
                    AppRoot(appView(connection = computer, projects = projects, teams = screen), "teams", {}, AppIntents(teams = intents))
                }
            }
        }
    }

    private fun show(sample: TeamSample, dark: Boolean = true, size: Float = 1f) = show(demoTeamsSample(sample), dark, size)

    private fun snapshot(name: String) {
        compose.waitForIdle()
        compose.onRoot().captureRoboImage(
            "src/test/snapshots/$name.png",
            RoborazziOptions(compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f)),
        )
    }

    private fun list() = compose.onAllNodes(hasScrollToNodeAction()).onFirst()
    private fun scrollTo(text: String) = list().performScrollToNode(hasText(text))
    private fun tap(text: String) {
        scrollTo(text)
        compose.onAllNodesWithText(text).onFirst().performClick()
    }

    private fun isMissing(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isEmpty()

    // ---- Getting there ----

    @Test
    fun aTaskOpensFromItsCard() {
        show(TeamSample.QUESTION)
        tap("Take card payments")
        assertEquals(listOf("task pay-by-card T013"), asked)
    }

    @Test
    fun aRunLeadsToItsLogAndTheListToAllOfThem() {
        show(TeamSample.QUESTION)
        compose.onNodeWithText("Log").performClick()
        screen = demoTeamsSample(TeamSample.RUNS)
        compose.onNodeWithText("History").performClick()
        compose.onNodeWithText("Start a team").performClick()
        assertEquals(listOf("log pay-by-card", "log null", "start in null"), asked)
    }

    @Test
    fun aPastRunStillHasItsLog() {
        show(TeamSample.PAST)
        compose.onNodeWithText("Log").performClick()
        assertEquals(listOf("log search-filters"), asked)
    }

    @Test
    fun theFirstTeamCanBeStartedRightAway() {
        show(TeamSample.EMPTY)
        compose.onNodeWithText("Start a team").performClick()
        assertEquals(listOf("start in null"), asked)
        assertTrue(isMissing("History"))
    }

    // ---- A task ----

    @Test
    fun aTaskTellsItsWholeStory() {
        show(TeamSample.TASK)
        snapshot("teams-task")
        for (text in listOf("Planned by", "Tests by", "Built by", "Tester 2", "Sonnet 2")) {
            compose.onAllNodesWithText(text).onFirst().assertExists()
        }
        compose.onNodeWithText("Sent back").assertExists()
        compose.onNodeWithText("Accepted").assertExists()
        scrollTo("Keep the higher count of each product")
        snapshot("teams-task-more")
        compose.onNodeWithContentDescription("Back").performClick()
        compose.activity.onBackPressedDispatcher.onBackPressed()
        assertEquals(listOf("back", "back"), asked)
    }

    @Test
    fun aFinishedTaskIsOpenedAgainWithWhatIsWrong() {
        show(TeamSample.TASK)
        tap("Open again")
        compose.onNodeWithContentDescription("What is wrong with it").performTextInput("It breaks on Safari")
        compose.onAllNodesWithText("Open again").onLast().performClick()
        assertEquals(listOf("retry T012 It breaks on Safari"), asked)
    }

    @Test
    fun anAnswerOfTheHeadCanBeChanged() {
        show(TeamSample.TASK_ASKED)
        scrollTo("Change this answer")
        snapshot("teams-task-asked")
        compose.onNodeWithText("Should a declined card keep the order or drop it?").assertExists()
        compose.onNodeWithText("Change this answer").performClick()
        compose.onNodeWithText("Send").assertIsNotEnabled()
        compose.onNodeWithContentDescription("The new answer").performTextInput("Drop it")
        snapshot("teams-task-correct")
        compose.onNodeWithText("Send").performClick()
        assertEquals(listOf("answer Q1 Drop it"), asked)
        // The box is put away, and the old answer stays until the computer sends the new one.
        compose.onNodeWithText("Change this answer").assertExists()
    }

    @Test
    fun aStuckTaskIsTriedAgainOrSetAside() {
        show(TeamSample.TASK_STUCK)
        snapshot("teams-task-stuck")
        compose.onNodeWithText("The reviewer sent it back three times", substring = true).assertExists()
        compose.onNodeWithText("Open terminal").performClick()
        compose.onNodeWithContentDescription("What to do differently").performTextInput("Wait for the bank")
        compose.onNodeWithText("Try again").performClick()
        compose.onNodeWithText("Set aside").performClick()
        assertEquals(listOf("terminal term-shop-claude", "retry T014 Wait for the bank", "skip T014"), asked)
    }

    @Test
    fun aTaskThatLoadsHasAWayBack() {
        val task = demoTeamsSample(TeamSample.TASK)
        show(task.copy(task = null))
        compose.onNodeWithContentDescription("Back").performClick()
        assertEquals(listOf("back"), asked)
    }

    // ---- The log ----

    @Test
    fun theLogIsFilteredSearchedAndReadOn() {
        val sample = demoTeamsSample(TeamSample.LOG)
        show(sample.copy(log = sample.log!!.copy(more = true)))
        snapshot("teams-log")
        compose.onNodeWithText("Reviews").performClick()
        compose.onNodeWithContentDescription("Search the log").performTextInput("cart")
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        assertEquals(listOf("filter reviews", "search cart"), asked)
        tap("Older entries")
        assertEquals("more", asked.last())
    }

    @Test
    fun theLogIsOfOnePersonOrOneProject() {
        show(TeamSample.LOG)
        compose.onNodeWithText("Anyone").performClick()
        snapshot("teams-log-people")
        compose.onAllNodesWithText("Sonnet 1").onLast().performClick()
        compose.onNodeWithText("All projects").performClick()
        compose.onAllNodesWithText("northwind-api").onLast().performClick()
        assertEquals(listOf("person Sonnet 1", "project northwind-api"), asked)

        val picked = demoTeamsSample(TeamSample.LOG)
        screen = picked.copy(log = picked.log!!.copy(person = "Sonnet 1"))
        compose.onNodeWithText("Anyone").assertDoesNotExist()
        // The chip that names them, before the entries that do.
        compose.onAllNodesWithText("Sonnet 1").onFirst().performClick()
        compose.onNodeWithText("Anyone").performClick()
        assertEquals("person null", asked.last())
    }

    @Test
    fun anEntryOpensItsTaskAndShowsMoreOfItself() {
        show(TeamSample.LOG)
        val entries = screen.log!!.entries
        val withTask = entries.first { it.task != null }
        compose.onAllNodesWithText(withTask.summary).onFirst().performClick()
        assertEquals("task ${withTask.run} ${withTask.task}", asked.last())

        val long = entries.first { it.detail != null }
        list().performScrollToNode(hasText(long.summary))
        assertTrue(isMissing(long.detail!!))
        compose.onNodeWithContentDescription("More about: ${long.summary}").performClick()
        compose.onNodeWithText(long.detail!!).assertExists()
    }

    @Test
    fun aSearchThatFindsNothingSaysSo() {
        val sample = demoTeamsSample(TeamSample.LOG)
        show(sample.copy(log = sample.log!!.copy(entries = emptyList(), text = "unicorn")))
        snapshot("teams-log-nothing")
        compose.onNodeWithText("Nothing found").assertExists()
        assertTrue(isMissing("Older entries"))
    }

    @Test
    fun theLogInTheLight() {
        show(TeamSample.LOG, dark = false)
        snapshot("teams-log-light")
    }

    // ---- Starting a team ----

    @Test
    fun aTeamStartsOnAGoal() {
        show(TeamSample.START_GOAL)
        snapshot("teams-start")
        compose.onNodeWithText("Start team").assertIsNotEnabled()
        compose.onNodeWithContentDescription("What should be there when the team is done?").performTextInput("A gift shop")
        tap("Full team")
        list().performScrollToNode(hasContentDescription("Show me the plan first"))
        snapshot("teams-start-options")
        compose.onNodeWithContentDescription("Show me the plan first").performClick()
        compose.onNodeWithContentDescription("Land by itself").performClick()
        compose.onNodeWithContentDescription("One more at the same time").performClick()
        compose.onNodeWithText("Start team").assertIsEnabled()
        compose.onNodeWithText("Start team").performClick()
        assertEquals(
            listOf("team preset-full-team", "APPROVE_PLAN false", "AUTO_LAND true", "at most 4", "start A gift shop"),
            asked,
        )
    }

    @Test
    fun aTeamTakesOpenTasks() {
        show(TeamSample.START_TASKS)
        snapshot("teams-start-tasks")
        compose.onNodeWithText("3 of 3 open tasks").assertExists()
        tap("Send a receipt by email")
        compose.onNodeWithText("A goal").performClick()
        compose.onNodeWithText("Start team").performClick()
        assertEquals(listOf("pick T014", "tasks false", "start null"), asked)
    }

    @Test
    fun aTaskSaysWhetherItIsTaken() {
        show(TeamSample.START_TASKS)
        val row = compose.onNode(hasText("Send a receipt by email"))
        val state = row.fetchSemanticsNode().config.getOrNull(SemanticsProperties.ToggleableState)
        assertEquals(androidx.compose.ui.state.ToggleableState.On, state)
    }

    @Test
    fun theProjectIsChosenFirstAndWhatToKnowIsRead() {
        val sample = demoTeamsSample(TeamSample.START_GOAL)
        val start = sample.start!!
        show(sample.copy(start = start.copy(project = null, projectName = "", teams = emptyList(), canStart = false)))
        snapshot("teams-start-no-project")
        assertTrue(isMissing("Start team"))
        compose.onNodeWithText("Choose a project").performClick()
        compose.onNodeWithText("northwind-api").performClick()
        assertEquals(listOf("project northwind-api"), asked)

        screen = sample.copy(
            start = start.copy(
                notes = listOf("The team starts from your last commit, so it does not see 1 changed file (a.ts)."),
                parallel = false,
                parallelBlocker = "This project is not a git repository.",
            ),
        )
        scrollTo("This project is not a git repository.")
        snapshot("teams-start-notes")
        compose.onNodeWithContentDescription("Let the head decide what runs in parallel").assertIsNotEnabled()
        scrollTo("The team starts from your last commit, so it does not see 1 changed file (a.ts).")
        assertTrue(isMissing("At most at the same time"))
    }

    @Test
    fun allOfItIsThereInLargeText() {
        show(TeamSample.TASK, size = 2f)
        snapshot("teams-task-large")
        screen = demoTeamsSample(TeamSample.START_TASKS)
        snapshot("teams-start-large")
        scrollTo("Full team")
        screen = demoTeamsSample(TeamSample.LOG)
        snapshot("teams-log-large")
        compose.onNodeWithText("Reviews").assertExists()
    }
}

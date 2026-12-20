package com.runovahq.app.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.activity.ComponentActivity
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.runovahq.app.design.RunovaTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.NotificationDestination
import uniffi.runova_ffi.Section
import uniffi.runova_ffi.TeamSample
import uniffi.runova_ffi.TeamsScreen
import uniffi.runova_ffi.demoTeamsSample

/** Teams of agents on Android (E170), drawn from the demo's team as the core has it. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class TeamsTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private val computer = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, "483921", true, null)
    private val asked = mutableListOf<String>()
    private val opened = mutableListOf<Section?>()
    private var screen by mutableStateOf(demoTeamsSample(TeamSample.EMPTY))
    private var problem by mutableStateOf<String?>(null)

    private val intents = TeamIntents(
        open = { asked += "open $it" },
        back = { asked += "back" },
        answer = { id, text -> asked += "answer $id $text" },
        message = { asked += "message $it" },
        rejectPlan = { asked += "reject $it" },
        approve = { asked += "approve" },
        land = { asked += "land" },
        pause = { asked += "pause" },
        resume = { asked += "resume $it" },
        stop = { asked += "stop" },
        retry = { id, note -> asked += "retry $id$note" },
        openTerminal = { asked += "terminal $it" },
        sendAgain = { asked += "again" },
        forgetUnsent = { asked += "forget" },
    )

    private fun show(sample: TeamSample, dark: Boolean = true, size: Float = 1f, tab: String = "teams") =
        show(demoTeamsSample(sample), dark, size, tab)

    private fun show(teams: TeamsScreen, dark: Boolean = true, size: Float = 1f, tab: String = "teams") {
        screen = teams
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, size)) {
                RunovaTheme(dark) {
                    AppRoot(
                        appView(connection = computer, teams = screen, error = problem),
                        tab,
                        { asked += "tab $it" },
                        AppIntents(teams = intents, openSection = { opened += it }),
                    )
                }
            }
        }
    }

    private fun snapshot(name: String) {
        compose.waitForIdle()
        compose.onRoot().captureRoboImage(
            "src/test/snapshots/$name.png",
            RoborazziOptions(compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f)),
        )
    }

    private fun scrollTo(text: String) =
        compose.onAllNodes(hasScrollToNodeAction()).onFirst().performScrollToNode(hasText(text))

    private fun tap(text: String) {
        scrollTo(text)
        compose.onNodeWithText(text).performClick()
    }

    // ---- The runs ----

    @Test
    fun theRunsSayWhatWaitsAndOpen() {
        show(TeamSample.RUNS)
        snapshot("teams-runs")
        compose.onNodeWithText("1 thing waits for you").assertExists()
        compose.onNodeWithText("2 of 5 tasks done").assertExists()
        compose.onNodeWithText("Let customers pay by card").performClick()
        assertEquals(listOf("open pay-by-card"), asked)
        assertEquals(Section.TEAMS, opened.first())
    }

    @Test
    fun theRunsInTheLight() {
        show(TeamSample.RUNS, dark = false)
        snapshot("teams-runs-light")
    }

    @Test
    fun withoutRunsItSaysWhatATeamIsAndWhereToStart() {
        show(TeamSample.EMPTY)
        snapshot("teams-empty")
        compose.onNodeWithText("No teams yet").assertExists()
    }

    @Test
    fun anOldComputerSaysWhatToDo() {
        show(TeamSample.UNAVAILABLE)
        snapshot("teams-unavailable")
        compose.onNodeWithText("Update Runova on this computer to follow its teams from here.").assertExists()
        assertTrue(compose.onAllNodesWithText("No teams yet").fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun wordsThatDidNotArriveCanBeSentAgainOrLeft() {
        show(TeamSample.UNSENT)
        snapshot("teams-unsent")
        compose.onNodeWithText("orders@northwind.example", substring = true).assertExists()
        compose.onNodeWithText("Send again").performClick()
        compose.onNodeWithText("Discard").performClick()
        assertEquals(listOf("again", "forget"), asked)
    }

    // ---- What waits for the user ----

    @Test
    fun aQuestionIsAnsweredWithAnOptionOrInWords() {
        show(TeamSample.QUESTION)
        snapshot("teams-question")
        compose.onNodeWithText("hello@northwind.example").performClick()
        compose.onNodeWithText("Answer").assertIsNotEnabled()
        compose.onNodeWithContentDescription("Your answer").performTextInput("shop@northwind.example")
        compose.onNodeWithText("Answer").performClick()
        assertEquals(
            listOf("answer Q2 hello@northwind.example", "answer Q2 shop@northwind.example"),
            asked,
        )
        // What was typed is gone from the box, so it is not sent twice.
        compose.onNodeWithText("Answer").assertIsNotEnabled()
    }

    @Test
    fun aQuestionInTheLight() {
        show(TeamSample.QUESTION, dark = false)
        snapshot("teams-question-light")
    }

    @Test
    fun aPlanIsApprovedOrSentBackWithAWish() {
        show(TeamSample.PLAN)
        snapshot("teams-plan")
        assertEquals(2, compose.onAllNodesWithText("After T013. Reads the payment.").fetchSemanticsNodes().size)
        scrollTo("Approve plan")
        compose.onNodeWithText("Approve plan").performClick()
        tap("Ask for changes")
        compose.onNodeWithText("Send to Opus").assertIsNotEnabled()
        compose.onNodeWithContentDescription("What should change").performTextInput("Keep T014 for last")
        tap("Send to Opus")
        assertEquals(listOf("approve", "reject Keep T014 for last"), asked)
    }

    @Test
    fun anAgentThatWaitsInItsTerminalLeadsThere() {
        show(TeamSample.SESSION)
        snapshot("teams-session")
        compose.onNodeWithText("Open terminal").performClick()
        compose.onNodeWithText("Start again").performClick()
        assertEquals(listOf("terminal term-shop-claude", "retry T014"), asked)
    }

    @Test
    fun aPausedRunSaysWhyAndHowToGoOn() {
        show(TeamSample.PAUSED)
        snapshot("teams-paused")
        compose.onNodeWithText("Try again").performClick()
        compose.onNodeWithText("Go on without checking tests").performClick()
        assertEquals(listOf("resume false", "resume true"), asked)
    }

    @Test
    fun finishedWorkIsLandedAndARefusalIsRead() {
        show(TeamSample.READY)
        snapshot("teams-ready")
        compose.onNodeWithText("Land the work").performClick()
        assertEquals(listOf("land"), asked)

        screen = demoTeamsSample(TeamSample.REFUSED)
        snapshot("teams-refused")
        compose.onNodeWithText("You have uncommitted changes", substring = true).assertExists()
    }

    // ---- The rest of a run ----

    @Test
    fun theTimelineReadsOutWhoDidWhat() {
        show(TeamSample.QUESTION)
        val sonnet = screen.run!!.timeline.rows.first { it.name == "Sonnet 2" }
        // What waits comes before it, and the head of the run before that.
        compose.onAllNodes(hasScrollToNodeAction()).onFirst().performScrollToIndex(2)
        snapshot("teams-timeline")
        assertWhole("Waits for an answer")
        compose.onNodeWithContentDescription(sonnet.spoken).assertExists()
        assertTrue(sonnet.spoken, sonnet.spoken.contains("Build T012"))
        compose.onNodeWithContentDescription("Open the terminal of Sonnet 2").performClick()
        assertEquals(listOf("terminal term-shop-claude"), asked)
    }

    @Test
    fun theTasksSayHowFarTheyAre() {
        show(TeamSample.QUESTION)
        scrollTo("Show the order on the account page")
        snapshot("teams-tasks")
        // T014 waits for an answer in the middle of it, and T015 is being built.
        val under = compose.onAllNodes(hasContentDescription("Tests done, build under way, review and merge to come"), useUnmergedTree = true)
        assertEquals(2, under.fetchSemanticsNodes().size)
        compose.onNode(hasContentDescription("Tests left out, build, review and merge to come"), useUnmergedTree = true).assertExists()
    }

    @Test
    fun theHeadCanBeWrittenTo() {
        show(TeamSample.QUESTION)
        scrollTo("Noted. I told Sonnet 1, and the tests check for plain text only.")
        compose.onAllNodes(hasScrollToNodeAction()).onFirst()
            .performScrollToNode(hasContentDescription("Message to Opus"))
        compose.onNodeWithContentDescription("Message to Opus").performTextInput("Hurry")
        snapshot("teams-talk")
        compose.onNodeWithContentDescription("Send to Opus").performClick()
        assertEquals(listOf("message Hurry"), asked)
    }

    @Test
    fun aRunCanBePausedStoppedAndLeft() {
        show(TeamSample.QUESTION)
        compose.onNodeWithText("Pause").performClick()
        compose.onNodeWithText("Stop").performClick()
        compose.onNodeWithContentDescription("Back").performClick()
        assertEquals(listOf("pause", "stop", "back"), asked)
        // The phone's own way back does the same.
        compose.activity.onBackPressedDispatcher.onBackPressed()
        compose.waitForIdle()
        assertEquals("back", asked.last())
        assertEquals(4, asked.size)
    }

    @Test
    fun aRunFromThePastHasNothingToPress() {
        show(TeamSample.PAST)
        snapshot("teams-past")
        for (button in listOf("Pause", "Stop", "Answer", "Land the work")) {
            assertTrue(button, compose.onAllNodesWithText(button).fetchSemanticsNodes().isEmpty())
        }
        assertTrue(compose.onAllNodes(hasContentDescription("Message to Opus")).fetchSemanticsNodes().isEmpty())
        // Nothing was said, so there is no heading over nothing, and no chart without a line on it.
        assertTrue(compose.onAllNodesWithText("Opus").fetchSemanticsNodes().isEmpty())
        assertTrue(compose.onAllNodesWithText("Tests pass").fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun aRefusalIsReadOverTheRunToo() {
        problem = "The plan changed since you opened it. Look at it again."
        show(TeamSample.PLAN)
        compose.onNodeWithText(problem!!).assertExists()
    }

    @Test
    fun everythingIsStillThereInLargeText() {
        show(TeamSample.QUESTION, size = 2f)
        snapshot("teams-question-large")
        assertWhole("Working")
        // The bar with the title is as high as its two lines need.
        assertWhole("northwind-shop")
        scrollTo("hello@northwind.example")
        // An answer nobody can read to the end is one nobody can choose.
        assertWhole("orders@northwind.example")
        tap("orders@northwind.example")
        assertEquals(listOf("answer Q2 orders@northwind.example"), asked)
        compose.onAllNodes(hasScrollToNodeAction()).onFirst().performScrollToIndex(2)
        snapshot("teams-timeline-large")
    }

    /** The text is drawn from its first letter to its last. */
    private fun assertWhole(text: String) {
        val results = mutableListOf<TextLayoutResult>()
        compose.onNodeWithText(text, useUnmergedTree = true)
            .performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(results) }
        val layout = results.single()
        // A whole pixel, since a text is measured in fractions and laid out in pixels.
        val size = "${layout.size} for ${layout.multiParagraph.width} x ${layout.multiParagraph.height}"
        assertTrue("$text is cut off: $size", layout.size.height + 1 >= layout.multiParagraph.height)
        assertTrue("$text is cut off: $size", (0 until layout.lineCount).all { layout.getLineRight(it) <= layout.size.width + 1 })
        assertFalse("$text is shortened", (0 until layout.lineCount).any(layout::isLineEllipsized))
    }

    // ---- Getting there ----

    @Test
    fun itIsInTheMenu() {
        show(TeamSample.RUNS, tab = "projects")
        compose.onNodeWithContentDescription("Menu").performClick()
        compose.onNodeWithText("Teams").performClick()
        assertEquals(listOf("tab teams"), asked)
    }

    @Test
    fun aNotificationLeadsThereWhenAComputerIsOpen() {
        assertEquals("teams", tabFor(NotificationDestination.TEAMS, connected = true))
        assertEquals("inbox", tabFor(NotificationDestination.TEAMS, connected = false))
    }
}

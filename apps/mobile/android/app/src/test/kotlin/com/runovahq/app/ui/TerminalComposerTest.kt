package com.runovahq.app.ui

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasSetTextAction
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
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
import uniffi.runova_ffi.MessageFileState
import uniffi.runova_ffi.MessageFileView
import uniffi.runova_ffi.CursorView
import uniffi.runova_ffi.FrameView
import uniffi.runova_ffi.LineView
import uniffi.runova_ffi.RunView
import uniffi.runova_ffi.TerminalView

@OptIn(ExperimentalRoborazziApi::class)
private val COMPOSER_SHOTS = RoborazziOptions(compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f))

private fun line(text: String, cursor: Boolean = false) =
    LineView(listOf(RunView(text, null, null, false, false, false, false, cursor)))

private val screen = FrameView(40u, 3u, CursorView(2u, 2u), listOf(line("Welcome back, Sam"), line(""), line("> ", true)))

private val picture = MessageFileView("1", "checkout.png", "586 KB", "h1", MessageFileState.Ready)
private val going = MessageFileView("2", "server.log", "3 MB", "h2", MessageFileState.Sending(42u))
private val failed = MessageFileView("3", "notes.pdf", "9 MB", "h3", MessageFileState.Failed("This computer could not keep the file."))

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w393dp-h852dp-xxhdpi")
class TerminalComposerTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val asked = mutableListOf<String>()
    private var shown by mutableStateOf(terminal())

    private fun terminal(vararg files: MessageFileView, hold: String? = null) =
        TerminalView("t1", "Claude", "Website \u00b7 Claude Code", screen, false, false, null, files.toList(), hold)

    private fun show(terminal: TerminalView = terminal()) {
        shown = terminal
        val intents = AppIntents(
            terminalInput = { asked += "key $it" },
            composer = ComposerIntents(
                send = { asked += "send $it" },
                pickPhotos = { asked += "photos $it" },
                pickFiles = { asked += "files $it" },
                detach = { asked += "detach $it" },
                retry = { asked += "retry $it" },
                picture = { Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888).apply { eraseColor(0xFF2E7D5B.toInt()) } },
            ),
        )
        compose.setContent {
            RunovaTheme(dark = true) {
                // What the app itself draws behind every page.
                Box(Modifier.background(RunovaTheme.colors.card)) { TerminalScreen(shown, emptyList(), null, intents) }
            }
        }
    }

    private fun field() = compose.onNode(hasSetTextAction())

    private fun tap(name: String) = compose.onNodeWithContentDescription(name).performClick()

    @OptIn(ExperimentalRoborazziApi::class)
    private fun snapshot(name: String) {
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", COMPOSER_SHOTS)
    }

    @Test
    fun aMessageIsSentAsItWasWritten() {
        show()

        field().performTextInput("fix the tests")
        tap("Send")

        assertEquals(listOf("send fix the tests"), asked)
        compose.onNodeWithText("fix the tests").assertDoesNotExist()
    }

    @Test
    fun theKeyboardsSendKeySendsFromTheSmallBox() {
        show()

        field().performTextInput("ls")
        field().performImeAction()

        assertEquals(listOf("send ls"), asked)
    }

    @Test
    fun theSmallBoxGrowsWithTheTextAndLeavesRoomForTheTerminal() {
        show()
        val before = field().getUnclippedBoundsInRoot()

        field().performTextInput("one\ntwo\nthree\nfour")
        val four = field().getUnclippedBoundsInRoot()
        field().performTextInput("\nfive\nsix\nseven\neight\nnine\nten\neleven\ntwelve")
        val twelve = field().getUnclippedBoundsInRoot()

        assertTrue(four.bottom - four.top > before.bottom - before.top + 40.dp)
        assertTrue(twelve.bottom - twelve.top < 200.dp)
    }

    @Test
    fun theBoxOpensToTheWholeScreenWithTheSameTextReadyToType() {
        show()
        field().performTextInput("A long story ")

        tap("Open the full-screen editor")
        compose.waitForIdle()

        field().assertIsFocused().assertHeightIsAtLeast(500.dp)
        field().performTextInput("goes on")
        field().assertTextContains("A long story goes on")
    }

    @Test
    fun enterStartsANewLineInTheFullScreenEditor() {
        show()
        tap("Open the full-screen editor")

        field().performTextInput("one\ntwo")
        compose.onNodeWithText("Send").performClick()

        assertEquals(listOf("send one\ntwo"), asked)
        // Back on the terminal, to watch what the CLI makes of it.
        compose.onNodeWithText("Welcome back, Sam").assertExists()
    }

    @Test
    fun theBackKeyMakesTheEditorSmallAgainAndKeepsTheText() {
        show()
        tap("Open the full-screen editor")
        field().performTextInput("half a thought")

        compose.pressBack()

        compose.onNodeWithText("Welcome back, Sam").assertExists()
        field().assertTextContains("half a thought")
    }

    @Test
    fun photosAndFilesAreTwoTapsAway() {
        show()

        tap("Attach")
        compose.onNodeWithText("Photos").performClick()
        tap("Attach")
        compose.onNodeWithText("Files").performClick()

        assertEquals(listOf("photos t1", "files t1"), asked)
        // The keys are back once something was picked.
        compose.onNodeWithText("Esc").assertExists()
    }

    @Test
    fun theFullScreenEditorAttachesInOneTap() {
        show()
        tap("Open the full-screen editor")

        compose.onNodeWithText("Photos").performClick()
        compose.onNodeWithText("Files").performClick()

        assertEquals(listOf("photos t1", "files t1"), asked)
    }

    @Test
    fun whatIsAttachedShowsAndCanBeTakenOff() {
        show(terminal(picture))

        compose.onNodeWithText("checkout.png").assertExists()
        compose.onNodeWithText("586 KB").assertExists()
        tap("Remove checkout.png")

        assertEquals(listOf("detach 1"), asked)
    }

    @Test
    fun sendWaitsForAFileOnItsWay() {
        show(terminal(going, hold = "Sending server.log\u2026"))
        field().performTextInput("read this")

        compose.onNodeWithText("42%").assertExists()
        compose.onNodeWithText("Sending server.log\u2026").assertExists()
        compose.onNodeWithContentDescription("Send").assertIsNotEnabled()
        field().performImeAction()
        assertEquals(emptyList<String>(), asked)
        field().assertTextContains("read this")

        shown = terminal(going.copy(state = MessageFileState.Ready))
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Send").assertIsEnabled()
    }

    @Test
    fun aFileThatFailedSaysWhyAndCanBeTriedAgain() {
        show(terminal(failed, hold = "notes.pdf was not sent. Try again or remove it."))

        compose.onNodeWithText("This computer could not keep the file.").assertExists()
        tap("Try notes.pdf again")

        assertEquals(listOf("retry 3"), asked)
    }

    @Test
    fun theSmallBoxWithFiles() {
        show(terminal(picture, going, hold = "Sending server.log\u2026"))
        field().performTextInput("The total is wrong on this page.\nThe log is from the same minute.")
        snapshot("terminal-composer")
    }

    @Test
    fun theAttachChoices() {
        show()
        tap("Attach")
        snapshot("terminal-composer-attach")
    }

    @Test
    fun theFullScreenEditor() {
        show(terminal(picture, failed, hold = "notes.pdf was not sent. Try again or remove it."))
        tap("Open the full-screen editor")
        field().performTextInput("The total on the checkout page is wrong when a discount code is used.\n\n1. Add two shirts\n2. Use SUMMER10\n3. The total still shows the full price")
        snapshot("terminal-editor")
    }

    @Test
    fun theEmptyFullScreenEditor() {
        show()
        tap("Open the full-screen editor")
        snapshot("terminal-editor-empty")
    }
}

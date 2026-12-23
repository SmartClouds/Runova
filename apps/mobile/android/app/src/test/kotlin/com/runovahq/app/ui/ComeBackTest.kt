package com.runovahq.app.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.runovahq.app.design.RunovaTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.FrameView
import uniffi.runova_ffi.TerminalView

/** What was typed on a screen is still there after the lock, and after its computer was reached again. */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class ComeBackTest {
    @get:Rule val compose = createComposeRule()

    private val connected = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, "483921", true, null)
    private val reaching = ConnectionView(1, "Sam's desk", ConnectionPhase.REQUESTING, null, null, null)
    private val terminal =
        TerminalView("t1", "Claude", null, FrameView(80u, 24u, null, emptyList()), false, false, null)
    private val inTerminal = appView(connection = connected, terminal = terminal)

    private var view by mutableStateOf(inTerminal)

    private fun typeHalfACommand() {
        compose.setContent { RunovaTheme(dark = true) { AppRoot(view, "clis", {}, AppIntents()) } }
        compose.onNode(hasSetTextAction()).performTextInput("git sta")
    }

    @Test
    fun theLockKeepsWhatWasTyped() {
        typeHalfACommand()

        view = appView(connection = connected, terminal = terminal, lock = locked())
        compose.onNodeWithText("git sta").assertDoesNotExist()
        view = inTerminal

        compose.onNodeWithText("git sta").assertExists()
    }

    @Test
    fun reachingTheComputerAgainKeepsWhatWasTyped() {
        typeHalfACommand()

        view = appView(connection = reaching)
        compose.onNodeWithText("Reaching Sam's desk").assertExists()
        view = inTerminal

        compose.onNodeWithText("git sta").assertExists()
    }

    @Test
    fun leavingTheComputerForgetsIt() {
        typeHalfACommand()

        view = appView()
        compose.onNodeWithText("git sta").assertDoesNotExist()
        view = inTerminal

        compose.onNodeWithText("git sta").assertDoesNotExist()
    }
}

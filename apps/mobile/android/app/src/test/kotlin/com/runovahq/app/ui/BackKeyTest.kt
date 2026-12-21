package com.runovahq.app.ui

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.runovahq.app.design.RunovaTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.AuthState
import uniffi.runova_ffi.ConfirmView
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.CursorView
import uniffi.runova_ffi.FrameView
import uniffi.runova_ffi.IncomingOfferView
import uniffi.runova_ffi.LineView
import uniffi.runova_ffi.OfferFileView
import uniffi.runova_ffi.QrSignInView
import uniffi.runova_ffi.RunView
import uniffi.runova_ffi.StepUpView
import uniffi.runova_ffi.SystemView
import uniffi.runova_ffi.TerminalProcessView
import uniffi.runova_ffi.TerminalView

/**
 * The phone's back key must go back one step from every page, and only leave the app from the
 * first one. Before, most pages drew an arrow but let the key fall through, which closed the app.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class BackKeyTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private val asked = mutableListOf<String>()
    private var tab by mutableStateOf("systems")

    private val desk = SystemView(1, "111222333", "Sam's desk", "windows", true, true, true)
    private val connected = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, "483921", true, null)
    private val website = project("p1", "Website", listOf("web"), true, true)

    /** The tab a computer opens on, and where the key goes back to. */
    private val home = DeviceTabs.first().id

    private fun show(view: AppView, start: String = "systems", intents: AppIntents = AppIntents()) {
        tab = start
        compose.setContent {
            CompositionLocalProvider(LocalMotion provides false) {
                RunovaTheme(dark = true) { AppRoot(view, tab, { tab = it }, intents) }
            }
        }
    }

    private fun terminalSample() = TerminalView(
        "t1", "Claude", "Website \u00b7 Claude Code",
        FrameView(
            40u, 2u, CursorView(0u, 0u),
            listOf(
                LineView(listOf(RunView("~/website", null, null, false, false, false, false, false))),
                LineView(emptyList()),
            ),
        ),
        false, false, null,
    )

    private fun pressBack() = compose.pressBack()

    private fun interceptsBack() = compose.answersBack()

    private fun goTo(next: String) {
        compose.runOnUiThread { tab = next }
        compose.waitForIdle()
    }

    // ---- The first pages leave the key to Android ----

    @Test
    fun theComputersListIsWhereTheKeyLeavesTheApp() {
        show(appView(systems = listOf(desk)))

        assertFalse(interceptsBack())
    }

    @Test
    fun theSignInScreenLeavesTheKeyToAndroid() {
        show(appView(AuthState.SIGNED_OUT))

        assertFalse(interceptsBack())
    }

    @Test
    fun theLockScreenLeavesTheKeyToAndroid() {
        show(appView(lock = locked()))

        assertFalse(interceptsBack())
    }

    // ---- Tabs ----

    @Test
    fun everyOtherTabGoesBackToTheComputersFirst() {
        show(appView(systems = listOf(desk)))

        for (other in listOf("boards", "vault", "monitors", "inbox", "account")) {
            goTo(other)
            assertTrue("$other should answer the key", interceptsBack())
            pressBack()
            assertEquals("back from $other", "systems", tab)
        }
        assertFalse(interceptsBack())
    }

    @Test
    fun onAComputerEveryOtherTabGoesBackToTheFirst() {
        show(appView(connection = connected, projects = listOf(website)), home)

        // The rest of the bar, then the sections that only the side menu opens.
        for (other in (DeviceTabs.drop(1) + MenuSections).map { it.id }) {
            goTo(other)
            pressBack()
            assertEquals("back from $other", home, tab)
        }
    }

    @Test
    fun onAComputersFirstTabTheKeyDisconnectsLikeTheArrow() {
        show(
            appView(connection = connected, projects = listOf(website)),
            home,
            AppIntents(disconnect = { asked += "disconnect" }),
        )

        pressBack()

        assertEquals(listOf("disconnect"), asked)
    }

    @Test
    fun whileConnectingTheKeyCancelsLikeTheArrow() {
        val connecting = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTING, null, null, null)
        show(appView(connection = connecting), intents = AppIntents(disconnect = { asked += "disconnect" }))

        pressBack()

        assertEquals(listOf("disconnect"), asked)
    }

    // ---- Over a page ----

    @Test
    fun aQuestionOverAPageIsAnsweredBeforeThePage() {
        show(
            appView(
                systems = listOf(desk),
                confirm = ConfirmView("Discard these changes?", "a.ts goes back.", "Discard", true),
            ),
            intents = AppIntents(dismissConfirm = { asked += "dismiss" }, confirm = { asked += "confirm" }),
        )

        pressBack()

        assertEquals(listOf("dismiss"), asked)
    }

    @Test
    fun theStepUpIsCancelledByTheKey() {
        val stepUp = StepUpView("End all other sessions?", "Enter your password.", null)
        show(
            appView(account = emptyAccount.copy(stepUp = stepUp)),
            "account",
            AppIntents(account = AccountIntents(cancelStepUp = { asked += "cancel" })),
        )

        pressBack()

        assertEquals(listOf("cancel"), asked)
    }

    @Test
    fun incomingFilesAreTurnedAwayByTheKeyAndNeverTakenByIt() {
        val offer = IncomingOfferView(
            "r1", "Sam's desk", "Sam", "Sam's desk wants to send you a file", "1 file, 3 MB", null,
            listOf(OfferFileView("deck.pdf", null, "3 MB")), 0u,
        )
        show(
            appView(systems = listOf(desk), receive = noReceives.copy(offers = listOf(offer))),
            intents = AppIntents(receive = ReceiveIntents(answer = { id, yes -> asked += "$id $yes" })),
        )

        pressBack()

        assertEquals(listOf("r1 false"), asked)
    }

    @Test
    fun theAccountSheetClosesOnTheKeyAndTheKeyThenLeaves() {
        show(appView(systems = listOf(desk), accounts = twoAccounts))
        compose.onNodeWithContentDescription("Switch account").performClick()
        compose.onNodeWithText("Add another account").assertExists()

        pressBack()

        compose.onNodeWithText("Add another account").assertDoesNotExist()
        assertFalse(interceptsBack())
    }

    @Test
    fun theLockQuestionIsCancelledByTheKey() {
        show(
            appView(lock = locked(confirmForgot = true)),
            intents = AppIntents(lock = LockIntents(forgotConfirm = { asked += "forgot $it" })),
        )

        pressBack()

        assertEquals(listOf("forgot false"), asked)
    }

    // ---- Signing in ----

    @Test
    fun theScannerClosesOnTheKeyAndShowsTheSignInScreen() {
        show(appView(AuthState.SIGNED_OUT))
        compose.onNodeWithText("Scan QR code").performClick()
        compose.onNodeWithText("Scan to sign in").assertExists()

        pressBack()

        compose.onNodeWithText("Scan QR code").assertExists()
        assertFalse(interceptsBack())
    }

    @Test
    fun theWaitingCodeIsCancelledByTheKey() {
        show(
            appView(AuthState.SIGNED_OUT, qrSignIn = QrSignInView("0420")),
            intents = AppIntents(cancelQrSignIn = { asked += "cancel" }),
        )

        pressBack()

        assertEquals(listOf("cancel"), asked)
    }

    @Test
    fun addingAnAccountIsCancelledByTheKey() {
        show(
            appView(accounts = twoAccounts.copy(adding = true)),
            intents = AppIntents(accounts = AccountsIntents(cancelAdd = { asked += "cancel" })),
        )

        pressBack()

        assertEquals(listOf("cancel"), asked)
    }

    // ---- The terminal ----

    @Test
    fun theProcessListGoesBackToTheTerminalBeforeTheTerminalCloses() {
        val process = TerminalProcessView("node", 12.5, 2048uL, "12.5%", "2 KB")
        show(
            appView(connection = connected, projects = listOf(website), terminal = terminalSample(), processes = listOf(process)),
            "clis",
            AppIntents(closeTerminal = { asked += "close" }),
        )
        compose.onNodeWithContentDescription("Processes").performClick()
        compose.onNodeWithText("node").assertExists()

        pressBack()

        compose.onNodeWithText("node").assertDoesNotExist()
        assertEquals(emptyList<String>(), asked)
        pressBack()
        assertEquals(listOf("close"), asked)
    }
}

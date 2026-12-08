package com.runovahq.app.ui

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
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
import uniffi.runova_ffi.DeployScreen
import uniffi.runova_ffi.DeployServerView
import uniffi.runova_ffi.ServerDetailView
import uniffi.runova_ffi.SshAddressView
import uniffi.runova_ffi.SshBlockView
import uniffi.runova_ffi.SshGuardScreen
import uniffi.runova_ffi.SshSignInView
import uniffi.runova_ffi.SshTileView
import uniffi.runova_ffi.SshUserView

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val connected = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, null, true, null)
private val servers = listOf(DeployServerView("srv1", "Prod", "10.0.0.1", "Online", true, null))
private val server = ServerDetailView("srv1", "Prod", false, null, emptyList(), emptyList(), emptyList(), null)

private fun ssh(canAdmin: Boolean = true, warning: Boolean = true, signIns: Boolean = true) = SshGuardScreen(
    serverId = "srv1",
    serverName = "Prod",
    loading = false,
    problem = null,
    canAdmin = canAdmin,
    tiles = listOf(
        SshTileView("Last 24 hours", "1,214", "wrong passwords"),
        SshTileView("Last 7 days", "1,893", "wrong passwords"),
        SshTileView("Flags an address", "10 in 10m", "Auto-block is off. An Owner can turn it on on the computer."),
    ),
    passwordsWarning = if (warning) "sshd on Prod still accepts passwords, so any of these guesses could get in." else null,
    notices = emptyList(),
    addresses = listOf(
        SshAddressView("198.51.100.24", "12 wrong passwords", "Netherlands, last 2m ago", null, canAdmin),
        SshAddressView("198.51.100.25", "1 wrong password", "last 3h ago", "Blocked, lifted in 59m", false),
    ),
    users = listOf(SshUserView("root", "1,200"), SshUserView("oracle", "13")),
    blocks = listOf(
        SshBlockView(7, "198.51.100.25", "Guessed 11 SSH passwords", "Auto-block, 2h ago, port 22. Lifted in 59m.", canAdmin),
    ),
    empty = null,
    blocksEmpty = null,
    signIns = if (signIns) {
        listOf(
            SshSignInView("deploy", "192.0.2.77", "🇧🇷", "Password, Brazil, 5m ago", "New place", true),
            SshSignInView("deploy", "198.51.100.24", "🇳🇱", "Key, Netherlands, 2h ago", null, false),
        )
    } else {
        emptyList()
    },
    signInsEmpty = if (signIns) null else "No SSH sign-ins yet. They show up here as sshd accepts them.",
)

private fun view(screen: SshGuardScreen?) = appView(
    connection = connected,
    deploy = DeployScreen(servers, false, server, null, null, screen),
)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class SshTest {
    @get:Rule val compose = createComposeRule()

    private fun show(view: AppView, ssh: SshIntents = SshIntents()) {
        compose.setContent {
            RunovaTheme(dark = true) { AppRoot(view, "deploy", {}, AppIntents(deploy = DeployIntents(ssh = ssh))) }
        }
    }

    @Test
    fun aServerOpensItsSshSignIns() {
        var opened = false
        show(view(null), SshIntents(open = { opened = true }))

        compose.onNodeWithText("SSH sign-in attempts").performScrollTo().performClick()

        assertTrue(opened)
    }

    @Test
    fun theScreenShowsTheCountsAddressesUserNamesAndBlocks() {
        show(view(ssh()))

        compose.onNodeWithText("SSH sign-ins").assertExists()
        compose.onNodeWithText("1,214").assertExists()
        compose.onNodeWithText("sshd on Prod still accepts passwords, so any of these guesses could get in.").assertExists()
        compose.onNodeWithText("12 wrong passwords").assertExists()
        compose.onNodeWithText("Blocked, lifted in 59m").assertExists()
        compose.onNodeWithText("root").performScrollTo().assertExists()
        compose.onNodeWithText("Auto-block, 2h ago, port 22. Lifted in 59m.").performScrollTo().assertExists()
    }

    @Test
    fun theNewestSignInsShowWithANewPlaceMarked() {
        show(view(ssh()))

        compose.onNodeWithText("RECENT SIGN-INS").assertExists()
        compose.onNodeWithText("🇧🇷 192.0.2.77").assertExists()
        compose.onNodeWithText("Password, Brazil, 5m ago").assertExists()
        compose.onNodeWithText("New place").assertExists()
    }

    @Test
    fun noSignInsSaySo() {
        show(view(ssh(signIns = false)))

        compose.onNodeWithText("No SSH sign-ins yet. They show up here as sshd accepts them.").assertExists()
    }

    @Test
    fun theScreenLooksRight() {
        show(view(ssh()))

        compose.onRoot().captureRoboImage("src/test/snapshots/deploy-ssh.png", SCREENSHOTS)
    }

    @Test
    fun noWarningOncePasswordsAreOff() {
        show(view(ssh(warning = false)))

        compose.onNodeWithText("sshd on Prod still accepts passwords, so any of these guesses could get in.").assertDoesNotExist()
    }

    @Test
    fun anAdminBlocksAndUnblocks() {
        val blocked = mutableListOf<String>()
        val unblocked = mutableListOf<Long>()
        show(view(ssh()), SshIntents(block = { blocked += it }, unblock = { unblocked += it }))

        compose.onNodeWithContentDescription("Block 198.51.100.24").performClick()
        compose.onNodeWithContentDescription("Unblock 198.51.100.25").performScrollTo().performClick()

        assertEquals(listOf("198.51.100.24"), blocked)
        assertEquals(listOf(7L), unblocked)
    }

    @Test
    fun aViewerSeesNoBlockOrUnblock() {
        show(view(ssh(canAdmin = false)))

        compose.onNodeWithContentDescription("Block 198.51.100.24").assertDoesNotExist()
        compose.onNodeWithContentDescription("Unblock 198.51.100.25").assertDoesNotExist()
    }

    @Test
    fun backClosesTheScreen() {
        var closed = false
        show(view(ssh()), SshIntents(close = { closed = true }))

        compose.onNodeWithContentDescription("Back").performClick()

        assertTrue(closed)
    }
}

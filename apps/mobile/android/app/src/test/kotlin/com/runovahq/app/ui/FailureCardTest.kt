package com.runovahq.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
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
import uniffi.runova_ffi.AuthState
import uniffi.runova_ffi.SystemView

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private const val RAW_DNS =
    "could not reach the hub: IO error: failed to lookup address information: No address associated with hostname"
private const val RAW_REQUEST = "error sending request for url (https://runovahq.com/api/v1/remote-devices)"

private val desk = SystemView(1, "111222333", "CYRUS-LAPTOP", "windows", true, true, true)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class FailureCardTest {
    @get:Rule val compose = createComposeRule()

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    @Test
    fun aNetworkFailureOnTheComputersListIsToldInPlainWords() {
        var refreshed = 0
        var dismissed = 0
        val intents = AppIntents(refresh = { refreshed++ }, dismissError = { dismissed++ })
        compose.setContent {
            RunovaTheme(dark = true) {
                AppRoot(appView(AuthState.SIGNED_IN, listOf(desk), error = RAW_DNS), "systems", {}, intents)
            }
        }

        compose.onNodeWithText("No connection").assertExists()
        compose.onNodeWithText(
            "Runova can't be reached right now. Check your internet connection and try again.",
        ).assertExists()
        compose.onNodeWithText(RAW_DNS, substring = true).assertDoesNotExist()
        snapshot("failure-offline")

        // A small chip under the words, not a full-size button.
        val retry = compose.onNodeWithText("Try again").getUnclippedBoundsInRoot()
        assertTrue("height ${retry.height}", retry.height <= 30.5.dp)
        assertTrue("width ${retry.width}", retry.width <= 110.dp)
        compose.onNodeWithText("Try again").performClick()
        assertEquals(1, refreshed)
        compose.onNodeWithContentDescription("Dismiss").performClick()
        assertEquals(1, dismissed)
    }

    @Test
    fun aFailureBeforeAnyComputerLoadsTakesThePlaceOfTheList() {
        compose.setContent {
            RunovaTheme(dark = true) {
                AppRoot(appView(AuthState.SIGNED_IN, emptyList(), error = RAW_REQUEST), "systems", {}, AppIntents())
            }
        }

        compose.onNodeWithText("No connection").assertExists()
        compose.onNodeWithText("https://", substring = true).assertDoesNotExist()
        compose.onNodeWithText("No computers yet").assertDoesNotExist()
        snapshot("failure-offline-empty")
    }

    @Test
    fun aServerFailureBlamesTheServer() {
        compose.setContent {
            RunovaTheme(dark = true) {
                Box(Modifier.background(RunovaTheme.colors.background).padding(16.dp)) {
                    FailureCard("HTTP status server error (502 Bad Gateway)", onDismiss = {}, onRetry = {})
                }
            }
        }

        compose.onNodeWithText("Runova is having trouble").assertExists()
        compose.onNodeWithText("502", substring = true).assertDoesNotExist()
        snapshot("failure-server")
    }

    @Test
    fun aRefusalInPlainWordsIsKeptAndHasNoRetry() {
        compose.setContent {
            RunovaTheme(dark = true) {
                Box(Modifier.background(RunovaTheme.colors.background).padding(16.dp)) {
                    FailureCard("That project is no longer on this computer.", onDismiss = {})
                }
            }
        }

        compose.onNodeWithText("Something went wrong").assertExists()
        compose.onNodeWithText("That project is no longer on this computer.").assertExists()
        compose.onNodeWithText("Try again").assertDoesNotExist()
        snapshot("failure-general")
    }

    @Test
    fun theCardReadsWellInTheLightTheme() {
        compose.setContent {
            RunovaTheme(dark = false) {
                AppRoot(appView(AuthState.SIGNED_IN, listOf(desk), error = RAW_DNS), "systems", {}, AppIntents())
            }
        }

        compose.onNodeWithText("No connection").assertExists()
        snapshot("failure-offline-light")
    }
}

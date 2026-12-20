package com.runovahq.app.design

import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Text anti-aliasing differs a little between the computers that run this. */
@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class KitTest {
    @get:Rule val compose = createComposeRule()

    @Test
    fun buttonRunsItsAction() {
        var taps = 0
        compose.setContent { RunovaTheme(dark = true) { RunovaButton("Connect", onClick = { taps++ }) } }

        compose.onNodeWithText("Connect").performClick()

        assertEquals(1, taps)
    }

    @Test
    fun disabledButtonDoesNothing() {
        var taps = 0
        compose.setContent {
            RunovaTheme(dark = true) { RunovaButton("Connect", onClick = { taps++ }, enabled = false) }
        }

        compose.onNodeWithText("Connect").assertIsNotEnabled()
        assertEquals(0, taps)
    }

    @Test
    fun textFieldReportsWhatIsTyped() {
        var text by mutableStateOf("")
        compose.setContent {
            RunovaTheme(dark = true) {
                RunovaTextField(value = text, onValueChange = { text = it }, placeholder = "Search")
            }
        }

        compose.onNodeWithText("Search").performTextInput("web")

        assertEquals("web", text)
    }

    @Test
    fun bottomBarSelectsATab() {
        var chosen = ""
        compose.setContent {
            RunovaTheme(dark = true) { RunovaBottomBar(GalleryTabs, "systems") { chosen = it } }
        }

        compose.onNodeWithText("Alerts").performClick()

        assertEquals("alerts", chosen)
    }

    @Test
    fun backButtonIsNamedForScreenReaders() {
        var back = false
        compose.setContent { RunovaTheme(dark = true) { RunovaTopBar("Git", onBack = { back = true }) } }

        compose.onNodeWithContentDescription("Back").performClick()

        assertTrue(back)
    }

    @Test
    fun iconLabelIsReadOut() {
        compose.setContent {
            RunovaTheme(dark = true) {
                RunovaIcon(RunovaIcons.Warning, Modifier.size(20.dp), label = "Needs attention")
            }
        }

        compose.onNodeWithContentDescription("Needs attention").assertExists()
    }

    @Test
    fun darkAndLightPalettesAreTheDesktops() {
        assertEquals(0xFF00E673.toInt(), RunovaTokens.Dark.primary.value.shr(32).toInt())
        assertEquals(0xFF00753B.toInt(), RunovaTokens.Light.primary.value.shr(32).toInt())
    }

    @Test
    fun segmentedSwitchesToTheTappedPart() {
        var picked = -1
        compose.setContent {
            RunovaTheme(dark = true) {
                RunovaSegmented(listOf("Changes", "History", "Branches"), selected = 0, onSelect = { picked = it })
            }
        }

        compose.onNodeWithText("History").performClick()

        assertEquals(1, picked)
        compose.onNodeWithText("Changes").assertIsSelected()
        compose.onNodeWithText("Branches").assertIsNotSelected()
    }

    @Test
    fun sheetShowsItsContentAndCloses() {
        var closed = 0
        compose.setContent {
            RunovaTheme(dark = true) {
                RunovaSheet("Commit", onClose = { closed++ }) { RunovaText("Message") }
            }
        }

        compose.onNodeWithText("Message").assertExists()
        compose.onNodeWithContentDescription("Close").performClick()

        assertEquals(1, closed)
    }

    @Test
    fun snackbarOffersItsActionAndCanBeWavedAway() {
        var undone = 0
        var waved = 0
        compose.setContent {
            RunovaTheme(dark = true) {
                RunovaSnackbar("Discarded 2 files", action = "Undo", onAction = { undone++ }, onDismiss = { waved++ })
            }
        }

        compose.onNodeWithText("Discarded 2 files").assertExists()
        compose.onNodeWithText("Undo").performClick()
        compose.onNodeWithContentDescription("Dismiss").performClick()

        assertEquals(1, undone)
        assertEquals(1, waved)
    }

    @Test
    fun diffStatSaysWhatChanged() {
        compose.setContent { RunovaTheme(dark = true) { RunovaDiffStat(additions = 12, deletions = 3) } }

        compose.onNodeWithText("+12").assertExists()
        compose.onNodeWithText("-3").assertExists()
        compose.onNodeWithContentDescription("12 lines added, 3 removed").assertExists()
    }

    @Test
    fun diffStatLeavesOutASideWithNoLines() {
        compose.setContent { RunovaTheme(dark = true) { RunovaDiffStat(additions = 0, deletions = 41) } }

        compose.onNodeWithText("-41").assertExists()
        compose.onNodeWithText("+0").assertDoesNotExist()
        compose.onNodeWithContentDescription("0 lines added, 41 removed").assertExists()
    }

    @Test
    fun galleryDark() {
        compose.setContent { RunovaTheme(dark = true) { KitGallery() } }
        compose.onRoot().captureRoboImage("src/test/snapshots/kit-dark.png", SCREENSHOTS)
    }

    @Test
    fun galleryLight() {
        compose.setContent { RunovaTheme(dark = false) { KitGallery() } }
        compose.onRoot().captureRoboImage("src/test/snapshots/kit-light.png", SCREENSHOTS)
    }
}

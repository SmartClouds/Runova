package com.runovahq.app.design

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class SwipeTest {
    @get:Rule val compose = createComposeRule()

    /** Past the moment a done swipe waits for whatever it does to take the row away. */
    private fun settle() {
        compose.mainClock.advanceTimeBy(2_000)
        compose.waitForIdle()
    }

    @Composable
    private fun row(toRight: RunovaSwipe?, toLeft: RunovaSwipe?) {
        RunovaSwipeRow(toRight, toLeft) { RunovaText("A message", Modifier.fillMaxWidth().height(72.dp)) }
    }

    @Test
    fun aSwipeFarEnoughRunsAndTheRowComesBack() {
        var runs = 0
        compose.setContent { RunovaTheme(dark = true) { row(RunovaSwipe(RunovaIcons.EnvelopeOpen, "Read", Color.Blue) { runs++ }, null) } }
        val before = compose.onNodeWithText("A message").getBoundsInRoot()

        compose.onNodeWithText("A message").performTouchInput { swipeRight() }
        settle()

        assertEquals(1, runs)
        assertEquals(before, compose.onNodeWithText("A message").getBoundsInRoot())
    }

    @Test
    fun theRowComesBackWhenItsSwipeTookTheSwipeAway() {
        // Marking one read leaves it nothing more to swipe, as a read message has nothing to mark.
        var read by mutableStateOf(false)
        compose.setContent {
            RunovaTheme(dark = true) {
                row(if (read) null else RunovaSwipe(RunovaIcons.EnvelopeOpen, "Read", Color.Blue) { read = true }, null)
            }
        }
        val before = compose.onNodeWithText("A message").getBoundsInRoot()

        compose.onNodeWithText("A message").performTouchInput { swipeRight() }
        settle()

        assertEquals(true, read)
        assertEquals(before, compose.onNodeWithText("A message").getBoundsInRoot())
    }

    @Test
    fun aSwipeToASideWithNothingThereComesBack() {
        compose.setContent { RunovaTheme(dark = true) { row(RunovaSwipe(RunovaIcons.EnvelopeOpen, "Read", Color.Blue) {}, null) } }
        val before = compose.onNodeWithText("A message").getBoundsInRoot()

        compose.onNodeWithText("A message").performTouchInput { swipeLeft() }
        settle()

        assertEquals(before, compose.onNodeWithText("A message").getBoundsInRoot())
    }
}

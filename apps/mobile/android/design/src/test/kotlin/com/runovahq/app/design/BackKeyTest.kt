package com.runovahq.app.design

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The phone's back key (or the back gesture) and the arrow drawn on a page must do the same
 * thing. Without this the key falls through to Android, which closes the app from any page.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class BackKeyTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private fun pressBack() {
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }

    private fun interceptsBack() = compose.activity.onBackPressedDispatcher.hasEnabledCallbacks()

    @Test
    fun aTopBarWithAnArrowAnswersTheBackKey() {
        var backs = 0
        compose.setContent { RunovaTheme(dark = true) { RunovaTopBar("Deploy", onBack = { backs++ }) } }

        assertTrue(interceptsBack())
        pressBack()

        assertEquals(1, backs)
    }

    @Test
    fun aTopBarWithoutAnArrowLeavesTheKeyToAndroid() {
        compose.setContent { RunovaTheme(dark = true) { RunovaTopBar("Systems") } }

        assertFalse(interceptsBack())
    }

    @Test
    fun aWholePageAnswersTheBackKeyLikeItsArrow() {
        var backs = 0
        compose.setContent { RunovaTheme(dark = true) { RunovaScreen("Vault entry", onBack = { backs++ }) {} } }

        pressBack()

        assertEquals(1, backs)
    }

    @Test
    fun aPageThatHasNoWayBackStopsAnsweringWhenItGoes() {
        var open by mutableStateOf(true)
        compose.setContent {
            RunovaTheme(dark = true) { if (open) RunovaTopBar("Deploy", onBack = { open = false }) }
        }

        pressBack()

        assertFalse(open)
        assertFalse(interceptsBack())
    }

    @Test
    fun aSheetClosesOnTheBackKey() {
        var closed = 0
        compose.setContent { RunovaTheme(dark = true) { RunovaSheet("Stash changes", { closed++ }) { RunovaText("x") } } }

        assertTrue(interceptsBack())
        pressBack()

        assertEquals(1, closed)
    }

    @Test
    fun aSheetOverAPageGetsTheKeyFirstAndThePageThenGetsIt() {
        val pressed = mutableListOf<String>()
        var sheet by mutableStateOf(true)
        compose.setContent {
            RunovaTheme(dark = true) {
                RunovaTopBar("Git", onBack = { pressed += "page" })
                if (sheet) RunovaSheet("Commit", { pressed += "sheet"; sheet = false }) { RunovaText("x") }
            }
        }

        pressBack()
        pressBack()

        assertEquals(listOf("sheet", "page"), pressed)
    }
}

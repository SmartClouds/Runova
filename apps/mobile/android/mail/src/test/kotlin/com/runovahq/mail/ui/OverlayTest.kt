package com.runovahq.mail.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.click
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import org.junit.Test

class OverlayTest : ScreenTest() {
    @Composable
    private fun Owner() {
        var what by remember { mutableStateOf<String?>(null) }
        var count by remember { mutableIntStateOf(0) }
        Column { RunovaText("Ask", Modifier.clickable { what = "one" }) }
        val said = "Said $count times"
        MailSheet(what, "A sheet", { what = null }) {
            SheetRow(said, { count += 1 })
            SheetRow("Close", { what = null })
        }
    }

    private fun open(place: @Composable (@Composable () -> Unit) -> Unit) {
        compose.setContent {
            val overlays = remember { Overlays() }
            RunovaTheme(true) {
                CompositionLocalProvider(LocalOverlays provides overlays) {
                    Box {
                        Box(Modifier.covered(overlays.isOpen)) { place { Owner() } }
                        overlays.Host()
                    }
                }
            }
        }
        tap("Ask")
    }

    private fun asksAndCloses(place: @Composable (@Composable () -> Unit) -> Unit) {
        open(place)
        compose.onNodeWithText("Ask").assertDoesNotExist()
        tap("Said 0 times")
        tap("Said 1 times")
        compose.onNodeWithText("Said 2 times").assertExists()

        tap("Close")
        compose.waitForIdle()

        compose.onNodeWithText("Close").assertDoesNotExist()
        compose.onNodeWithText("Ask").assertExists()
    }

    @Test
    fun aTapBesideItClosesIt() {
        open { it() }
        compose.onNodeWithText("A sheet").performTouchInput { click() }
        compose.waitForIdle()
        compose.onNodeWithText("A sheet").assertExists()
        compose.onRoot().performTouchInput { click(Offset(40f, 40f)) }
        compose.waitForIdle()
        compose.onNodeWithText("A sheet").assertDoesNotExist()
    }

    @Test
    fun itFollowsItsOwner() = asksAndCloses { it() }

    @Test
    fun itFollowsAnOwnerThatIsMeasuredOnItsOwn() = asksAndCloses { BoxWithConstraints { it() } }

    @Test
    fun itFollowsAnOwnerInAList() = asksAndCloses { owner -> LazyColumn { item { owner() } } }
}

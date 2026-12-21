package com.runovahq.app.design

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class GaugesTest {
    @get:Rule val compose = createComposeRule()

    @Test
    fun aRingSaysWhatItShowsAndHowFull() {
        compose.setContent {
            RunovaTheme(dark = true) {
                RunovaRing(0.42f, RingTone.Calm, "CPU 42%") { RunovaText("42%") }
            }
        }

        compose.onNodeWithContentDescription("CPU 42%")
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.ProgressBarRangeInfo, ProgressBarRangeInfo(0.42f, 0f..1f)))
        compose.onNodeWithText("42%").assertExists()
    }

    @Test
    fun aRingNeverGoesPastFull() {
        compose.setContent {
            RunovaTheme(dark = true) { RunovaRing(1.7f, RingTone.Hot, "GPU") {} }
        }

        compose.onNodeWithContentDescription("GPU")
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.ProgressBarRangeInfo, ProgressBarRangeInfo(1f, 0f..1f)))
    }

    @Test
    fun theToneOfARingIsTheProgressBarsColour() {
        var colors: RunovaPalette? = null
        compose.setContent {
            RunovaTheme(dark = true) {
                colors = RunovaTheme.colors
            }
        }
        compose.waitForIdle()

        val palette = colors!!
        assertEquals(palette.primary, RingTone.Calm.color(palette))
        assertEquals(palette.warning, RingTone.Busy.color(palette))
        assertEquals(palette.destructive, RingTone.Hot.color(palette))
    }

    @Test
    fun aSparklineCanBeReadOut() {
        compose.setContent {
            RunovaTheme(dark = true) {
                RunovaSparkline(listOf(0.1f, 0.5f, 0.3f), "CPU over the last 2 minutes", Modifier.fillMaxWidth().height(80.dp))
            }
        }

        compose.onNodeWithContentDescription("CPU over the last 2 minutes").assertExists()
    }

    @Test
    fun ringsAndSparklinesLookRight() {
        compose.setContent {
            RunovaTheme(dark = true) {
                val colors = RunovaTheme.colors
                Column(
                    Modifier.background(colors.background).padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                        RunovaRing(0.38f, RingTone.Calm, "CPU") { RunovaText("38%", style = RunovaType.title) }
                        RunovaRing(0.8f, RingTone.Busy, "Memory") { RunovaText("80%", style = RunovaType.title) }
                        RunovaRing(0.93f, RingTone.Hot, "GPU") { RunovaText("93%", style = RunovaType.title) }
                    }
                    RunovaSparkline(
                        listOf(0.2f, 0.35f, 0.3f, 0.55f, 0.42f, 0.6f, 0.48f, 0.7f, 0.52f, 0.4f),
                        "CPU",
                        Modifier.fillMaxWidth().height(90.dp),
                        second = listOf(0.05f, 0.1f, 0.08f, 0.2f, 0.12f, 0.15f, 0.1f, 0.22f, 0.18f, 0.1f),
                    )
                    RunovaSparkline(emptyList(), "Nothing yet", Modifier.fillMaxWidth().height(40.dp))
                }
            }
        }

        compose.onRoot().captureRoboImage("src/test/snapshots/kit-gauges.png", SCREENSHOTS)
    }
}

package com.runovahq.app.ui

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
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
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val desk = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, "483921", false, null)

/** A row of the side menu, so a section's name in the page under it is not taken for it. */
private fun inMenu(text: String) =
    hasText(text) and hasAnyAncestor(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, "Menu"))

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class DeviceMenuTest {
    @get:Rule val compose = createComposeRule()

    private val tabs = mutableListOf<String>()

    private fun show(tab: String = "projects", intents: AppIntents = AppIntents()) {
        compose.setContent { RunovaTheme(dark = true) { AppRoot(appView(connection = desk), tab, { tabs += it }, intents) } }
    }

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    private fun openMenu() = compose.onNodeWithContentDescription("Menu").performClick()

    // ---- The bar ----

    @Test
    fun theBarEndsWithPipelinesWhereMoreWas() {
        show()

        compose.onNodeWithText("More").assertDoesNotExist()
        compose.onNodeWithContentDescription("Menu").assertIsDisplayed()
        snapshot("device-bar")
        compose.onNode(hasText("Pipelines") and inBar).performClick()

        assertEquals(listOf("pipelines"), tabs)
    }

    @Test
    fun pipelinesIsMarkedInTheBarWhileItIsOpen() {
        show(tab = "pipelines")

        compose.onNode(hasText("Pipelines") and inBar).assertIsSelected()
        compose.onNode(hasText("Projects") and inBar).assertIsNotSelected()
    }

    // ---- Opening and closing the menu ----

    @Test
    fun theMenuIsClosedAtFirst() {
        show()

        compose.onNode(inMenu("Vault")).assertDoesNotExist()
    }

    @Test
    fun theButtonAtTheTopOpensTheMenu() {
        show()

        openMenu()

        compose.onNode(inMenu("Vault")).assertIsDisplayed()
        compose.onNode(inMenu("Forget this phone")).assertIsDisplayed()
        compose.onNode(inMenu("About Runova")).assertIsDisplayed()
        snapshot("device-menu")
    }

    @Test
    fun aSwipeTowardsTheMiddleOpensTheMenu() {
        show()

        compose.onRoot().performTouchInput { swipeLeft(startX = right - 60f, endX = centerX - 200f) }

        compose.onNode(inMenu("Vault")).assertIsDisplayed()
    }

    @Test
    fun pushingTheMenuBackClosesIt() {
        show()
        openMenu()

        compose.onNode(inMenu("Studio")).performTouchInput { swipeRight() }

        compose.onNode(inMenu("Studio")).assertDoesNotExist()
    }

    @Test
    fun aTapBesideTheMenuClosesIt() {
        show()
        openMenu()

        compose.onNodeWithContentDescription("Close the menu").performClick()

        compose.onNode(inMenu("Studio")).assertDoesNotExist()
    }

    // ---- What it holds ----

    @Test
    fun choosingASectionGoesThereAndClosesTheMenu() {
        show()
        openMenu()

        compose.onNode(inMenu("Vault")).performClick()

        assertEquals(listOf("vault"), tabs)
        compose.onNode(inMenu("Studio")).assertDoesNotExist()
    }

    @Test
    fun everySectionTheBarHasNoRoomForIsInIt() {
        show()
        openMenu()

        for (name in listOf("Studio", "Prompt Builder", "Teams", "Boards", "Status", "Vault", "Deploy", "Cloudflare", "Monitoring", "Remote")) {
            compose.onNode(inMenu(name)).assertExists()
        }
        compose.onNode(inMenu("Pipelines")).assertDoesNotExist()
    }

    @Test
    fun theOpenSectionIsMarkedInTheMenu() {
        show(tab = "vault")
        openMenu()

        compose.onNode(inMenu("Vault")).assertIsSelected()
        compose.onNode(inMenu("Deploy")).assertIsNotSelected()
        snapshot("device-menu-open-section")
    }

    @Test
    fun forgetThisPhoneIsInTheMenu() {
        var forgot = false
        show(intents = AppIntents(forgetThisPhone = { forgot = true }))
        openMenu()

        compose.onNode(inMenu("Forget this phone")).performClick()

        assertTrue(forgot)
    }

    @Test
    fun theMenuSaysWhichComputerItIsFor() {
        show()
        openMenu()

        compose.onNode(inMenu("Sam's desk")).assertExists()
    }
}

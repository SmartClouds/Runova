package com.runovahq.app.ui

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.runovahq.app.design.RunovaTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.NotificationDestination
import uniffi.runova_ffi.NotificationItemView
import uniffi.runova_ffi.NotificationPreferenceView
import uniffi.runova_ffi.NotificationsScreen
import uniffi.runova_ffi.Section

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val computer = ConnectionView(1, "CYRUS-LAPTOP", ConnectionPhase.CONNECTED, "178214", false, null)
private val agent = NotificationItemView(3, "Claude Code finished in Runova", "", "agent-finished", NotificationDestination.CLIS, false, "p1", "2m ago")
private val deploy = NotificationItemView(1, "Deploy failed on prod", "", "deploys", NotificationDestination.INBOX, false, null, "1h ago")
private val monitor = NotificationItemView(2, "Shop is down", "Checked from 3 places.", "monitors", NotificationDestination.MONITORS, true, null, "3d ago")
/** One that has just come in, as a banner shows it. */
private val outage = NotificationItemView(4, "Shop is down", "Checked from 3 places. The last answer was a 502.", "monitors", NotificationDestination.MONITORS, false, null, "just now")
private val preferences = listOf(
    NotificationPreferenceView("deploys", "Deploys", true),
    NotificationPreferenceView("monitors", "Monitors", false),
)

private fun inbox(
    items: List<NotificationItemView> = listOf(agent, deploy, monitor),
    unread: UInt = 2u,
    settings: Boolean = false,
    banner: NotificationItemView? = null,
) = NotificationsScreen(items, unread, false, preferences, settings, banner)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class InboxTest {
    @get:Rule val compose = createComposeRule()

    private fun show(screen: NotificationsScreen, intents: NotificationIntents = NotificationIntents(), app: AppIntents = AppIntents(notifications = intents), tab: String = "inbox", onTab: (String) -> Unit = {}) {
        compose.setContent { RunovaTheme(dark = true) { AppRoot(appView(notifications = screen), tab, onTab, app) } }
    }

    /** The inbox of an open computer, as the bar's Inbox tab shows it. */
    private fun showOnComputer(screen: NotificationsScreen = inbox(), intents: NotificationIntents = NotificationIntents(), onTab: (String) -> Unit = {}) {
        val app = AppIntents(notifications = intents)
        compose.setContent {
            RunovaTheme(dark = true) { AppRoot(appView(connection = computer, notifications = screen), "notifications", onTab, app) }
        }
    }

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    @Test
    fun theInboxShowsWhatArrived() {
        show(inbox())

        compose.onNodeWithText("Deploy failed on prod").assertExists()
        compose.onNodeWithText("2m ago").assertExists()
        compose.onNodeWithText("Checked from 3 places.").assertExists()
        snapshot("inbox")
    }

    @Test
    fun markAllReadSitsOnTheSettingsRowAtTheStart() {
        showOnComputer()

        val mark = compose.onNodeWithText("Mark all read").getBoundsInRoot()
        val settings = compose.onNodeWithText("Settings").getBoundsInRoot()

        assertEquals(settings.top.value, mark.top.value, 1f)
        assertTrue(mark.right < settings.left)
        assertTrue(mark.left < 40.dp)
        snapshot("inbox-computer")
    }

    @Test
    fun withNothingUnreadOnlySettingsStays() {
        showOnComputer(inbox(listOf(monitor), 0u))

        compose.onNodeWithText("Mark all read").assertDoesNotExist()
        compose.onNodeWithText("Settings").assertExists()
    }

    @Test
    fun aProjectsNotificationSaysWhereItGoes() {
        showOnComputer()

        compose.onNodeWithText("Open CLIs").assertExists()
    }

    @Test
    fun tappingWhatAnAgentDidOpensItsProject() {
        var opened = 0L
        var tab = ""
        showOnComputer(intents = NotificationIntents(open = { opened = it }), onTab = { tab = it })

        compose.onNodeWithText("Claude Code finished in Runova").performClick()

        assertEquals(3L, opened)
        assertEquals("project", tab)
    }

    @Test
    fun aSwipeLeavesTheRowWhereItIs() {
        var opened = 0L
        var tab = ""
        showOnComputer(intents = NotificationIntents(open = { opened = it }), onTab = { tab = it })
        val row = compose.onNodeWithText("Claude Code finished in Runova")
        val before = row.getBoundsInRoot()

        row.performTouchInput { swipeRight() }
        row.performTouchInput { swipeLeft() }
        compose.waitForIdle()

        assertEquals(before, row.getBoundsInRoot())
        assertEquals(0L, opened)
        assertEquals("", tab)
    }

    @Test
    fun aScreenReaderOnlyGetsTheTap() {
        showOnComputer()

        val row = compose.onNodeWithText("Claude Code finished in Runova").fetchSemanticsNode()

        assertEquals(null, row.config.getOrNull(SemanticsActions.CustomActions))
    }

    @Test
    fun aProjectsPageNeedsTheComputer() {
        assertEquals("project", tabFor(NotificationDestination.CLIS, connected = true))
        assertEquals("project/pipelines", tabFor(NotificationDestination.PIPELINES, connected = true))
        assertEquals("project/tasks", tabFor(NotificationDestination.TASKS, connected = true))
        assertEquals("inbox", tabFor(NotificationDestination.CLIS, connected = false))
        assertEquals("inbox", tabFor(NotificationDestination.TASKS, connected = false))
    }

    @Test
    fun itRefreshesOnlyWhileOnShow() {
        val sections = mutableListOf<Section?>()
        show(inbox(), app = AppIntents(openSection = { sections += it }))

        compose.waitForIdle()

        assertEquals(listOf<Section?>(Section.NOTIFICATIONS), sections)
    }

    @Test
    fun anEmptyInboxSaysSo() {
        show(inbox(emptyList(), 0u))

        compose.onNodeWithText("Nothing new").assertExists()
    }

    @Test
    fun openingOneMarksItAndGoesWhereItIsAbout() {
        var opened = 0L
        var tab = ""
        show(inbox(), NotificationIntents(open = { opened = it }), onTab = { tab = it })

        compose.onNodeWithText("Shop is down").performClick()

        assertEquals(2L, opened)
        assertEquals("monitors", tab)
    }

    @Test
    fun allCanBeMarkedRead() {
        var marked = false
        show(inbox(), NotificationIntents(markAllRead = { marked = true }))

        compose.onNodeWithText("Mark all read").performClick()

        assertTrue(marked)
    }

    @Test
    fun settingsOpenFromTheInbox() {
        var opened = false
        show(inbox(), NotificationIntents(openSettings = { opened = true }))

        compose.onNodeWithText("Settings").performClick()

        assertTrue(opened)
    }

    @Test
    fun eachCategoryCanBeSwitched() {
        var switched: Pair<String, Boolean>? = null
        show(inbox(settings = true), NotificationIntents(setEnabled = { category, on -> switched = category to on }))

        compose.onNode(hasContentDescription("Monitors")).performClick()

        assertEquals("monitors" to true, switched)
        snapshot("inbox-settings")
    }

    @Test
    fun aBannerAppearsOverAnyScreenAndOpens() {
        var opened = 0L
        var tab = ""
        show(inbox(banner = outage), NotificationIntents(open = { opened = it }), tab = "systems", onTab = { tab = it })

        compose.onNodeWithText("Shop is down").performClick()

        assertEquals(4L, opened)
        assertEquals("monitors", tab)
    }

    @Test
    fun aBannerSaysWhatHappenedWhenAndWhereItGoes() {
        show(inbox(banner = outage), tab = "systems")

        compose.onNodeWithText("Shop is down").assertExists()
        compose.onNodeWithText("Checked from 3 places. The last answer was a 502.").assertExists()
        compose.onNodeWithText("just now").assertExists()
        compose.onNodeWithText("Open monitors").assertExists()
        snapshot("inbox-banner")
    }

    @Test
    fun aBannerSitsBelowTheStatusBarAtTheTop() {
        show(inbox(banner = outage), tab = "systems")

        val title = compose.onNodeWithText("Shop is down").getBoundsInRoot()

        assertTrue(title.top < 120.dp)
    }

    @Test
    fun aBannerCanBePutAway() {
        var dismissed = false
        show(inbox(banner = outage), NotificationIntents(dismissBanner = { dismissed = true }), tab = "systems")

        compose.onNode(hasContentDescription("Dismiss")).performClick()

        assertTrue(dismissed)
    }

    @Test
    fun aBannerPushedBackUpGoes() {
        var dismissed = false
        show(inbox(banner = outage), NotificationIntents(dismissBanner = { dismissed = true }), tab = "systems")

        compose.onNodeWithText("Shop is down").performTouchInput { swipeUp(startY = centerY, endY = centerY - 300f) }

        assertTrue(dismissed)
    }

    @Test
    fun aBannerNudgedALittleStays() {
        var dismissed = false
        show(inbox(banner = outage), NotificationIntents(dismissBanner = { dismissed = true }), tab = "systems")

        compose.onNodeWithText("Shop is down").performTouchInput { swipeUp(startY = centerY, endY = centerY - 20f) }

        assertFalse(dismissed)
    }

    @Test
    fun aBannerGoesByItselfAfterAWhile() {
        var dismissed = false
        compose.mainClock.autoAdvance = false
        show(inbox(banner = outage), NotificationIntents(dismissBanner = { dismissed = true }), tab = "systems")

        compose.mainClock.advanceTimeBy(BANNER_SHOWN_MS - 1_000)
        assertFalse(dismissed)

        compose.mainClock.advanceTimeBy(2_000)
        assertTrue(dismissed)
    }

    @Test
    fun aBannerCanBeDismissedFromAScreenReader() {
        var dismissed = false
        show(inbox(banner = outage), NotificationIntents(dismissBanner = { dismissed = true }), tab = "systems")

        val actions = compose.onNodeWithText("Shop is down").fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions)
        actions!!.single { it.label == "Dismiss" }.action()

        assertTrue(dismissed)
    }
}

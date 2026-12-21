package com.runovahq.app.ui

import android.content.ClipboardManager
import android.content.Context
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.core.app.ApplicationProvider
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
import uniffi.runova_ffi.AddressView
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.DashboardAgentsView
import uniffi.runova_ffi.DashboardHeroView
import uniffi.runova_ffi.DashboardNetworkView
import uniffi.runova_ffi.DashboardScreen
import uniffi.runova_ffi.DashboardTokensView
import uniffi.runova_ffi.DiskView
import uniffi.runova_ffi.GaugeTone
import uniffi.runova_ffi.GaugeView
import uniffi.runova_ffi.PingQuality
import uniffi.runova_ffi.PingView
import uniffi.runova_ffi.Section
import uniffi.runova_ffi.TokenBarView
import uniffi.runova_ffi.TokenShareView
import uniffi.runova_ffi.TrendView

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val desk = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, null, true, null)

private val hero = DashboardHeroView(
    "studio-pc",
    "windows",
    "Windows 11 · x64",
    "10.0.26100",
    "Up 3 days, 4 hours",
    "AMD Ryzen 9 7950X · 16 cores · 32 GB",
)

private val gauges = listOf(
    GaugeView("cpu", "CPU", 38.0, "38%", "58 °C", GaugeTone.CALM, "CPU 38%, 58 °C"),
    GaugeView("memory", "Memory", 81.0, "81%", "26 of 32 GB", GaugeTone.BUSY, "Memory 81%, 26 of 32 GB"),
    GaugeView("gpu", "GPU", 93.0, "93%", "6.4 of 16 GB", GaugeTone.HOT, "GPU 93%, 6.4 of 16 GB"),
)

private val wave = listOf(0.22, 0.31, 0.27, 0.42, 0.38, 0.51, 0.46, 0.62, 0.55, 0.41, 0.36, 0.48, 0.58, 0.44, 0.39, 0.52, 0.61, 0.47, 0.35, 0.38)

private val trends = listOf(
    TrendView("cpu", "CPU", "38%", wave, emptyList(), "100%", "Average 44%, peak 62%"),
    TrendView("memory", "Memory", "81%", wave.map { 0.7 + it / 10 }, emptyList(), "100%", "Average 79%, peak 81%"),
    TrendView("network", "Network", "↓ 2.3 MB/s", wave.map { it * 1.4 }, wave.map { it / 4 }, "3.1 MB/s", "Peak 2.9 MB/s down, 340 KB/s up"),
)

private val network = DashboardNetworkView(
    "2.3 MB/s",
    "340 KB/s",
    "203.0.113.24",
    "Netherlands",
    "🇳🇱",
    listOf(AddressView("Ethernet", "192.168.1.42"), AddressView("vEthernet (WSL)", "172.24.160.1")),
    listOf(
        PingView("1.1.1.1", "14 ms", PingQuality.GOOD),
        PingView("github.com", "96 ms", PingQuality.FAIR),
        PingView("10.0.0.9", "No reply", PingQuality.DOWN),
    ),
)

private val days = listOf(0.34, 0.51, 0.27, 0.79, 0.93, 0.46, 0.16, 0.4, 0.61, 0.85, 0.68, 1.0, 0.73, 0.76)

private val tokens = DashboardTokensView(
    "1.8M",
    "$4.12",
    "11.2M",
    "$26.80",
    "43.9M",
    "$98.45",
    days.mapIndexed { i, value ->
        val axis = when (val back = days.size - 1 - i) {
            0 -> "Today"
            1 -> "Yesterday"
            else -> "$back days ago"
        }
        TokenBarView(value, axis, "$axis: 1.2M tokens")
    },
    "Average 1.5M a day",
    listOf(
        TokenShareView("claude-code", "Claude Code", "#D97757", 0.65, "65%", "7.3M"),
        TokenShareView("codex", "Codex", "#10A37F", 0.26, "26%", "3M"),
        TokenShareView("gemini-cli", "Gemini CLI", "#4F9DFF", 0.09, "9%", "960K"),
    ),
    false,
)

private val disks = listOf(
    DiskView("C:", "18 MB/s", "4 MB/s", "41 °C"),
    DiskView("D:", "512 KB/s", "0 B/s", null),
)

private val full = DashboardScreen(
    false,
    null,
    hero,
    gauges,
    listOf(0.31, 0.12, 0.44, 0.08, 0.19, 0.27, 0.62, 0.15, 0.09, 0.22, 0.37, 0.11, 0.18, 0.26, 0.41, 0.13),
    trends,
    network,
    tokens,
    disks,
    DashboardAgentsView(2u, 1u),
)

private fun view(screen: DashboardScreen = full) = appView(
    connection = desk,
    dashboard = screen,
    projects = listOf(project("p1", "northwind-shop"), project("p2", "api"), project("p3", "docs")),
)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class DashboardTest {
    @get:Rule val compose = createComposeRule()

    private val tabs = mutableListOf<String>()

    private fun show(view: AppView = view(), tab: String = "dashboard", intents: AppIntents = AppIntents(), dark: Boolean = true) {
        compose.setContent { RunovaTheme(dark = dark) { AppRoot(view, tab, { tabs += it }, intents) } }
    }

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    private fun scrollTo(text: String) {
        compose.onNode(hasScrollAction()).performScrollToNode(hasText(text))
    }

    @Test
    fun aComputerOpensOnItsDashboard() {
        val sections = mutableListOf<Section?>()
        // The app remembers the tab it had before connecting, which is no tab of the device screen.
        show(tab = "systems", intents = AppIntents(openSection = { sections += it }))
        compose.waitForIdle()

        compose.onNodeWithText("Up 3 days, 4 hours").assertExists()
        compose.onNode(hasText("Dashboard") and inBar).assertIsSelected()
        assertEquals(listOf<Section?>(Section.DASHBOARD), sections)
    }

    @Test
    fun theBarStartsWithTheDashboardAndStatusHasLeftIt() {
        show()

        compose.onNode(hasText("Dashboard") and inBar).assertExists()
        compose.onNode(hasText("Projects") and inBar).assertExists()
        compose.onNode(hasText("Status") and inBar).assertDoesNotExist()
        snapshot("dashboard")
    }

    @Test
    fun theHeroSaysWhichComputerAndWhatItRuns() {
        show()

        compose.onNodeWithText("Windows 11 · x64").assertExists()
        compose.onNodeWithText("AMD Ryzen 9 7950X · 16 cores · 32 GB").assertExists()
        compose.onNodeWithText("Live").assertExists()
    }

    @Test
    fun eachRingReadsOutItsNumber() {
        show()

        compose.onNodeWithContentDescription("CPU 38%, 58 °C").assertExists()
        compose.onNodeWithContentDescription("Memory 81%, 26 of 32 GB").assertExists()
        compose.onNodeWithContentDescription("GPU 93%, 6.4 of 16 GB").assertExists()
    }

    @Test
    fun theActivityChartSwitchesBetweenItsLines() {
        show()
        scrollTo("Average 44%, peak 62%")

        compose.onNodeWithText("Network").performClick()

        compose.onNodeWithText("Peak 2.9 MB/s down, 340 KB/s up").assertExists()
        compose.onNodeWithText("↓ 2.3 MB/s").assertExists()
    }

    @Test
    fun tappingAnAddressCopiesIt() {
        show()
        scrollTo("192.168.1.42")

        compose.onNodeWithContentDescription("Copy 192.168.1.42").performClick()

        val clipboard = ApplicationProvider.getApplicationContext<Context>().getSystemService(ClipboardManager::class.java)
        assertEquals("192.168.1.42", clipboard.primaryClip?.getItemAt(0)?.text.toString())
        compose.onNodeWithText("Copied").assertExists()
    }

    @Test
    fun theNetworkShowsThePublicAddressWithItsCountry() {
        show()
        scrollTo("203.0.113.24")
        snapshot("dashboard-network")

        compose.onNodeWithText("Public address · Netherlands").assertExists()
        compose.onNodeWithText("vEthernet (WSL)").assertExists()
        compose.onNodeWithText("No reply").assertExists()
    }

    @Test
    fun theTokensShowTodayTheWeekAndTheMonthByProvider() {
        show()
        scrollTo("Claude Code")
        snapshot("dashboard-tokens")

        compose.onNodeWithText("1.8M").assertExists()
        compose.onNodeWithText("11.2M").assertExists()
        compose.onNodeWithText("$98.45").assertExists()
        compose.onNodeWithText("65%").assertExists()
    }

    @Test
    fun theTokensOpenStatusWhereTheLimitsAre() {
        show()
        scrollTo("See limits")

        compose.onNodeWithText("See limits").performClick()

        assertEquals(listOf("status"), tabs)
    }

    @Test
    fun aQuietWeekSaysSo() {
        show(view(full.copy(tokens = tokens.copy(empty = true, providers = emptyList(), bars = emptyList()))))
        scrollTo("No AI tokens this week")
    }

    @Test
    fun theTilesOpenProjectsAndClis() {
        show()
        scrollTo("2 working, 1 waiting")

        compose.onNode(hasText("Projects") and !inBar).performClick()
        compose.onNodeWithText("2 working, 1 waiting").performClick()

        assertEquals(listOf("projects", "clis"), tabs)
    }

    @Test
    fun disksShowWhatTheyReadAndWrite() {
        show()
        scrollTo("D:")
        snapshot("dashboard-bottom")

        compose.onNodeWithText("41 °C").assertExists()
    }

    @Test
    fun anOlderComputerAsksToBeUpdated() {
        val older = DashboardScreen(
            false,
            "Update Runova on this computer to see its whole dashboard. Until then only its processor and memory show.",
            null,
            gauges.take(2),
            emptyList(),
            trends.take(2),
            null,
            null,
            emptyList(),
            null,
        )
        show(view(older))
        snapshot("dashboard-outdated")

        compose.onNodeWithText(older.outdated!!).assertExists()
        compose.onNodeWithContentDescription("CPU 38%, 58 °C").assertExists()
    }

    @Test
    fun itShowsItIsLoading() {
        show(view(emptyDashboard.copy(loading = true)))
        snapshot("dashboard-loading")

        compose.onNodeWithText("CPU").assertDoesNotExist()
    }

    @Test
    fun itLooksRightInTheLight() {
        show(dark = false)

        compose.onNodeWithText("studio-pc").assertExists()
        snapshot("dashboard-light")
    }

    @Test
    fun statusIsInTheSideMenu() {
        show()
        compose.onNodeWithContentDescription("Menu").performClick()

        compose.onNode(hasText("Status") and !inBar).performClick()

        assertTrue(tabs.contains("status"))
    }
}

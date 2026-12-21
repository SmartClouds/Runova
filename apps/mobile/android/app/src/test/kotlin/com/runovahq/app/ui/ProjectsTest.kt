package com.runovahq.app.ui

import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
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
import uniffi.runova_ffi.AgentState
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.PipelineRunState
import uniffi.runova_ffi.ProjectAgentView
import uniffi.runova_ffi.ProjectCiView
import uniffi.runova_ffi.ProjectView
import uniffi.runova_ffi.TerminalItem
import java.io.ByteArrayOutputStream

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val connected = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, "483921", true, null)

private val shop = project(
    "shop", "northwind-shop", listOf("web"), pinned = true, iconBgColor = "#2563ebff", iconColor = "#ffffffff",
    description = "The storefront and checkout", icon = "bag",
    ci = ProjectCiView(PipelineRunState.SUCCESS, "Passing"),
)
private val api = project(
    "api", "northwind-api", listOf("api"), pinned = true, iconBgColor = "#16a34aff", iconColor = "#ffffffff",
    description = "Orders, stock and payments", agentType = "codex", agentLabel = "Codex",
    ci = ProjectCiView(PipelineRunState.FAILED, "Failed"),
)
private val site = project("site", "marketing-site", listOf("web"), iconBgColor = "#db2777ff", iconColor = "#ffffffff", description = "Landing pages and the blog")
private val infra = project("infra", "infra", listOf("ops"), agentType = "gemini", agentLabel = "Gemini CLI")
private val notes = project("notes", "design-notes", hasRepository = false, iconBgColor = "#ea580cff", iconColor = "#ffffffff", agentType = "generic", agentLabel = "Generic")
private val spring = project("spring", "spring-campaign", listOf("web"), archived = true, iconBgColor = "#0891b2ff", iconColor = "#ffffffff", description = "Last spring's sale pages")
private val legacy = project("legacy", "legacy-admin", listOf("php"), archived = true, agentType = "generic", agentLabel = "Generic")

private val active = listOf(shop, api, site, infra, notes)
private val archive = listOf(spring, legacy)
private val agents = listOf(
    ProjectAgentView("claude-code", "Claude Code", 2u, false),
    ProjectAgentView("gemini", "Gemini CLI", 1u, false),
    ProjectAgentView("codex", "Codex", 1u, false),
    ProjectAgentView("generic", "Generic", 1u, false),
)

/** The picture of every test, so what one test decoded never changes another's screen. */
private val bagIcon: (String) -> ByteArray? = { if (it == "bag") bagPng else null }

/** A small picture, as a project's own icon arrives from the core. */
private val bagPng: ByteArray by lazy {
    val bitmap = android.graphics.Bitmap.createBitmap(48, 48, android.graphics.Bitmap.Config.ARGB_8888)
    val canvas = android.graphics.Canvas(bitmap)
    val paint = android.graphics.Paint().apply { color = android.graphics.Color.WHITE; isAntiAlias = true }
    canvas.drawRoundRect(10f, 18f, 38f, 42f, 5f, 5f, paint)
    paint.style = android.graphics.Paint.Style.STROKE
    paint.strokeWidth = 4f
    canvas.drawCircle(24f, 18f, 8f, paint)
    ByteArrayOutputStream().also { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
}

private fun view(
    showArchived: Boolean = false,
    query: String = "",
    agent: String? = null,
    noMatch: String? = null,
    moving: List<String> = emptyList(),
    notice: String? = null,
    projects: List<ProjectView> = active,
    archived: List<ProjectView> = archive,
    terminals: List<TerminalItem> = emptyList(),
): AppView = appView(
    connection = connected,
    projects = projects,
    terminals = terminals,
    archivedProjects = archived,
    projectList = projectList(
        projects,
        archived,
        showArchived = showArchived,
        query = query,
        agents = if (showArchived) emptyList() else agents.map { it.copy(chosen = it.agentType == agent) },
        agent = agent,
        noMatch = noMatch,
        moving = moving,
    ),
    notice = notice,
)



@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class ProjectsTest {
    @get:Rule val compose = createComposeRule()

    private fun show(view: AppView, intents: ProjectIntents = ProjectIntents(icon = bagIcon), app: AppIntents = AppIntents(), onTab: (String) -> Unit = {}, dark: Boolean = true) {
        compose.setContent { RunovaTheme(dark = dark) { AppRoot(view, "projects", onTab, app.copy(projects = intents)) } }
    }

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    @Test
    fun coloursComeFromTheDesktopsHexWithTheirOpacity() {
        // The desktop keeps the opacity it was given, and the core hands every colour over as
        // eight digits. A tile tinted at a quarter must not come out solid, or as the theme green.
        assertEquals(androidx.compose.ui.graphics.Color(0xEA, 0xB3, 0x08, 0x40), projectColor("#eab30840"))
        assertEquals(androidx.compose.ui.graphics.Color(0x25, 0x63, 0xEB), projectColor("#2563EBff"))
        for (bad in listOf("2563ebff", "#2563eb", "#25", "#zzzzzzzz", "#+2563eb4", "#-2563eb4", "")) {
            assertEquals(bad, null, projectColor(bad))
        }
        assertEquals(null, projectColor(null))
    }

    @Test
    fun pinnedProjectsComeFirstUnderTheirOwnHeading() {
        show(view())

        compose.onNodeWithText("PINNED").assertExists()
        compose.onNodeWithText("ALL PROJECTS").assertExists()
        compose.onNodeWithText("northwind-shop").assertExists()
        compose.onNodeWithText("The storefront and checkout").assertExists()
        compose.onNodeWithText("5 projects").assertExists()
        snapshot("projects-list")
    }

    @Test
    fun theListLooksRightInTheLightToo() {
        show(view(), dark = false)

        snapshot("projects-list-light")
    }

    @Test
    fun aProjectsOwnIconIsAskedForByItsKey() {
        val asked = mutableListOf<String>()
        // A key no other test draws, since a picture once decoded is kept for the whole app.
        val own = shop.copy(icon = "only-here")
        show(view(projects = listOf(own, site)), ProjectIntents(icon = { asked += it; bagPng }))

        compose.waitForIdle()

        assertEquals(listOf("only-here"), asked)
    }

    @Test
    fun typingSearchesTheList() {
        val searched = mutableListOf<String>()
        show(view(), ProjectIntents(search = { searched += it }, icon = bagIcon))

        compose.onNode(hasSetTextAction()).performTextInput("shop")

        assertEquals("shop", searched.last())
    }

    @Test
    fun anAgentNarrowsTheListAndTappedAgainLetsGo() {
        val chosen = mutableListOf<String?>()
        show(view(agent = "codex"), ProjectIntents(agent = { chosen += it }, icon = bagIcon))

        compose.onNodeWithText("Codex").assertIsSelected()
        compose.onNodeWithText("Gemini CLI").performClick()
        compose.onNodeWithText("Codex").performClick()
        compose.onNodeWithText("All agents").performClick()

        assertEquals(listOf<String?>("gemini", null, null), chosen)
        snapshot("projects-agent")
    }

    @Test
    fun theArchiveOpensFromItsButton() {
        var archived: Boolean? = null
        show(view(), ProjectIntents(showArchived = { archived = it }, icon = bagIcon))

        compose.onNodeWithContentDescription("Show archived projects, 2").performClick()

        assertEquals(true, archived)
    }

    @Test
    fun withNothingArchivedThereIsNoArchiveButton() {
        show(view(archived = emptyList()))

        compose.onNodeWithContentDescription("Show archived projects, 0").assertDoesNotExist()
    }

    @Test
    fun theArchiveSaysWhatItIsAndLeadsBack() {
        var archived: Boolean? = null
        show(view(showArchived = true), ProjectIntents(showArchived = { archived = it }, icon = bagIcon))

        compose.onNodeWithText("spring-campaign").assertExists()
        compose.onNodeWithText("northwind-shop").assertDoesNotExist()
        compose.onNodeWithText("Archived projects stay out of the way. Restore one to work on it again.").assertExists()
        snapshot("projects-archive")
        compose.onNodeWithContentDescription("Back to active projects").performClick()

        assertEquals(false, archived)
    }

    @Test
    fun aProjectsMenuArchivesIt() {
        val calls = mutableListOf<Pair<String, Boolean>>()
        show(view(), ProjectIntents(setArchived = { id, on -> calls += id to on }, icon = bagIcon))

        compose.onNodeWithContentDescription("More for marketing-site").performClick()
        compose.onNodeWithText("Off the list and unpinned. Nothing in its folder changes.").assertExists()
        snapshot("projects-menu")
        compose.onNodeWithText("Archive project").performClick()

        assertEquals(listOf("site" to true), calls)
        compose.onNodeWithText("Archive project").assertDoesNotExist()
    }

    @Test
    fun theMenuOpensTheProjectsPage() {
        val opened = mutableListOf<String?>()
        val tabs = mutableListOf<String>()
        show(view(), app = AppIntents(openProject = { opened += it }), onTab = { tabs += it })

        compose.onNodeWithContentDescription("More for northwind-api").performClick()
        compose.onNode(hasText("Pipelines") and !inBar).performClick()
        compose.onNodeWithContentDescription("More for northwind-api").performClick()
        compose.onNodeWithText("Git").performClick()
        compose.onNodeWithContentDescription("More for northwind-api").performClick()
        compose.onNodeWithText("Open project").performClick()

        assertEquals(listOf<String?>("api", "api", "api"), opened)
        assertEquals(listOf("project/pipelines", "project/git", "project"), tabs)
    }

    @Test
    fun aProjectWithNoRepositoryOffersNoPipelines() {
        show(view())

        compose.onNodeWithContentDescription("More for design-notes").performClick()

        compose.onNode(hasText("Pipelines") and !inBar).assertDoesNotExist()
    }

    @Test
    fun anArchivedProjectIsRestoredFromItsMenu() {
        val calls = mutableListOf<Pair<String, Boolean>>()
        show(view(showArchived = true), ProjectIntents(setArchived = { id, on -> calls += id to on }, icon = bagIcon))

        compose.onNodeWithContentDescription("More for spring-campaign").performClick()
        compose.onNodeWithText("Restore project").performClick()

        assertEquals(listOf("spring" to false), calls)
    }

    @Test
    fun aProjectOnItsWaySaysSoAndHasNoMenu() {
        show(view(moving = listOf("site")))

        compose.onNodeWithText("Archiving…").assertExists()
        compose.onNodeWithContentDescription("More for marketing-site").assertDoesNotExist()
    }

    @Test
    fun aSearchThatFindsNothingSaysSoAndClears() {
        var cleared = false
        show(
            view(query = "billing", noMatch = "Nothing matches \u201cbilling\u201d."),
            ProjectIntents(clearFilters = { cleared = true }, icon = bagIcon),
        )

        compose.onNodeWithText("No matching projects").assertExists()
        compose.onNodeWithText("Nothing matches \u201cbilling\u201d.").assertExists()
        snapshot("projects-no-match")
        compose.onNodeWithText("Clear filters").performClick()

        assertTrue(cleared)
    }

    @Test
    fun tappingAProjectOpensItsPage() {
        var opened: String? = null
        var tab = ""
        show(view(), app = AppIntents(openProject = { opened = it }), onTab = { tab = it })

        compose.onNodeWithText("infra").performClick()

        assertEquals("infra", opened)
        assertEquals(PROJECT_TAB, tab)
    }

    @Test
    fun aFailingBadgeOpensThePagesPipelines() {
        var opened: String? = null
        var tab = ""
        show(view(), app = AppIntents(openProject = { opened = it }), onTab = { tab = it })

        compose.onNodeWithContentDescription("Pipelines Failed").performClick()

        assertEquals("api", opened)
        assertEquals("project/pipelines", tab)
    }

    @Test
    fun aRowSaysWhatRunsInItInPlaceOfItsDescription() {
        val running = listOf(
            TerminalItem("t1", "Claude", "shop", "claude-code", AgentState.NEEDS_INPUT, FIXED_NOW),
            TerminalItem("t2", "Codex", "api", "codex-cli", AgentState.WORKING, FIXED_NOW),
            TerminalItem("t3", "Shell", "api", null, null, FIXED_NOW),
        )
        show(view(terminals = running))

        compose.onNodeWithText("1 needs input").assertExists()
        compose.onNodeWithContentDescription("2 CLIs").assertExists()
        compose.onNodeWithText("The storefront and checkout").assertDoesNotExist()
        compose.onNodeWithText("Landing pages and the blog").assertExists()
        snapshot("projects-activity")
    }

    @Test
    fun theListAsksForAFreshCopyWhenItShows() {
        var refreshed = 0
        show(view(), ProjectIntents(refresh = { refreshed++ }, icon = bagIcon))

        compose.waitForIdle()

        assertEquals(1, refreshed)
    }
}

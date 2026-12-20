package com.runovahq.app.ui

import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.runovahq.app.design.RunovaTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.GitBranchGroupView
import uniffi.runova_ffi.GitBranchView
import uniffi.runova_ffi.GitScreen
import uniffi.runova_ffi.GitStashView
import uniffi.runova_ffi.GitStateView
import uniffi.runova_ffi.GitTab
import uniffi.runova_ffi.GitWorktreeView

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val connected = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, null, true, null)

private val state = GitStateView(
    true, "feat/cart", false, "origin/feat/cart", 2u, 0u, true, null, emptyList(), false, "GitHub", "Pull request",
    syncLabel = "Push 2",
    syncDetail = "2 to push",
    canSync = true,
)

private fun branch(
    name: String,
    detail: String,
    current: Boolean = false,
    local: Boolean = true,
    remote: Boolean = true,
    isDefault: Boolean = false,
    worktree: String? = null,
) = GitBranchView(
    name, current, local,
    remote = remote,
    isDefault = isDefault,
    upstream = null,
    ahead = 0u,
    behind = 0u,
    gone = false,
    worktree = worktree,
    detail = detail,
)

private val cart = branch("feat/cart", "origin/feat/cart · 2 to push", current = true)
private val main = branch("main", "origin/main · 3 to pull", isDefault = true)
private val old = branch("fix/old", "origin/fix/old was deleted", remote = false)
private val tax = branch("fix/tax", "Open in shop-fix-tax · Only on this computer", remote = false, worktree = "shop-fix-tax")
private val search = branch("feat/search", "origin/feat/search · Up to date")
private val release = branch("release", "Only on the remote", local = false)

private val groups = listOf(
    GitBranchGroupView("Pinned", listOf(cart, main)),
    GitBranchGroupView("On this computer", listOf(search, old, tax)),
    GitBranchGroupView("Only on the remote", listOf(release)),
)

private val worktrees = listOf(
    GitWorktreeView("w1", "shop-fix-tax", "fix/tax", "fix/tax", "main", false, false, "2 changes · 3 ahead of main · 1 behind", true),
    GitWorktreeView("w2", "shop-spike", "spike", "spike", "main", true, false, "Its folder is gone", false),
)

private fun screen(
    groups: List<GitBranchGroupView> = com.runovahq.app.ui.groups,
    query: String = "",
    worktrees: List<GitWorktreeView> = com.runovahq.app.ui.worktrees,
    stashes: List<GitStashView> = emptyList(),
) = GitScreen(
    state, false, null, groups.flatMap { it.branches }, stashes, GitTab.BRANCHES, null, null, null, null, null,
    branchQuery = query,
    branchGroups = groups,
    worktrees = worktrees,
)

private fun view(git: GitScreen = screen()) = appView(connection = connected, selected = "p1", git = git)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class GitBranchesTest {
    @get:Rule val compose = createComposeRule()

    private fun show(view: AppView, git: GitIntents = GitIntents()) {
        compose.setContent { RunovaTheme(dark = true) { AppRoot(view, "git", {}, AppIntents(git = git)) } }
    }

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    private fun scrollTo(text: String) {
        compose.onNode(hasTestTag("git-branches")).performScrollToNode(hasText(text))
    }

    @Test
    fun branchesComePinnedThenGroupedWithHowTheyStand() {
        show(view())

        compose.onNodeWithText("PINNED").assertExists()
        compose.onNodeWithText("ON THIS COMPUTER").assertExists()
        compose.onNodeWithText("origin/main · 3 to pull").assertExists()
        compose.onNodeWithText("Current").assertExists()
        compose.onNodeWithText("Default").assertExists()
        snapshot("git-branches-groups")
    }

    @Test
    fun typingSearchesTheBranches() {
        var searched = ""
        show(view(), GitIntents(searchBranches = { searched = it }))

        compose.onNode(hasSetTextAction() and hasText("Search branches")).performTextInput("fix")

        assertEquals("fix", searched)
    }

    @Test
    fun aSearchThatFindsNothingSaysSo() {
        show(view(screen(groups = emptyList(), query = "zzz")))

        compose.onNodeWithText("No branch matches “zzz”").assertExists()
    }

    @Test
    fun tappingABranchSwitchesToIt() {
        var switched = ""
        show(view(), GitIntents(checkout = { switched = it }))

        compose.onNodeWithText("feat/search").performClick()

        assertEquals("feat/search", switched)
    }

    @Test
    fun aBranchOffersWhatFitsIt() {
        var deleted: Pair<String, Boolean>? = null
        var defaulted = ""
        show(
            view(),
            GitIntents(deleteBranch = { name, remote -> deleted = name to remote }, setDefaultBranch = { defaulted = it }),
        )

        compose.onNodeWithContentDescription("More for feat/search").performClick()
        compose.onNodeWithText("Switch to feat/search").assertExists()
        compose.onNodeWithText("Rename").assertExists()
        compose.onNodeWithText("Open in a new worktree").assertExists()
        snapshot("git-branch-sheet")
        compose.onNodeWithText("Delete here and on the remote").performClick()
        assertEquals("feat/search" to true, deleted)

        compose.onNodeWithContentDescription("More for feat/search").performClick()
        compose.onNodeWithText("Make it the default").performClick()
        assertEquals("feat/search", defaulted)
    }

    @Test
    fun theCurrentAndTheDefaultBranchCannotBeDeleted() {
        show(view())

        compose.onNodeWithContentDescription("More for main").performClick()

        compose.onNodeWithText("Delete", substring = false).assertDoesNotExist()
        compose.onNodeWithText("Make it the default").assertDoesNotExist()
        compose.onNodeWithText("Rename").assertExists()
    }

    @Test
    fun aBranchIsRenamedInPlace() {
        var renamed: Triple<String, String, Boolean>? = null
        show(view(), GitIntents(renameBranch = { from, to, remote -> renamed = Triple(from, to, remote) }))

        compose.onNodeWithContentDescription("More for feat/search").performClick()
        compose.onNodeWithText("Rename").performClick()
        compose.onNode(hasSetTextAction() and hasText("feat/search")).performTextClearance()
        compose.onNode(hasSetTextAction() and hasText("New name")).performTextInput("feat/find")
        compose.onNodeWithContentDescription("Rename it on the remote too").performClick()
        compose.onNodeWithText("Rename branch").performClick()

        assertEquals(Triple("feat/search", "feat/find", true), renamed)
    }

    @Test
    fun aNewBranchCanStartInItsOwnWorktree() {
        var created = ""
        var worktree: Pair<String, String?>? = null
        show(
            view(),
            GitIntents(createBranch = { created = it }, createWorktree = { name, base -> worktree = name to base }),
        )

        compose.onNodeWithText("New branch").performClick()
        compose.onNode(hasSetTextAction() and hasText("Branch name")).performTextInput("feat/gift")
        snapshot("git-new-branch")
        compose.onNodeWithText("Create in a new worktree").performClick()
        assertEquals("feat/gift" to "main", worktree)

        compose.onNodeWithText("New branch").performClick()
        compose.onNode(hasSetTextAction() and hasText("Branch name")).performTextInput("feat/wrap")
        compose.onNodeWithText("Create branch").performClick()
        assertEquals("feat/wrap", created)
    }

    @Test
    fun worktreesMergeCatchUpAndClearTheGoneOnes() {
        var merged = ""
        var updated = ""
        var pruned = false
        show(
            view(screen(groups = listOf(GitBranchGroupView("Pinned", listOf(cart, main))))),
            GitIntents(mergeWorktree = { merged = it }, updateWorktree = { updated = it }, pruneWorktrees = { pruned = true }),
        )

        compose.onNodeWithText("2 changes · 3 ahead of main · 1 behind").assertExists()
        compose.onNodeWithText("Its folder is gone").assertExists()
        snapshot("git-worktrees")
        compose.onNodeWithText("Merge into main").performClick()
        compose.onNodeWithText("Bring in main").performClick()
        compose.onNodeWithText("Clear gone ones").performClick()

        assertEquals("w1", merged)
        assertEquals("w1", updated)
        assertEquals(true, pruned)
    }

    @Test
    fun removingAWorktreeAsksWhetherItsBranchGoesToo() {
        var removed: Pair<String, Boolean>? = null
        show(
            view(screen(groups = listOf(GitBranchGroupView("Pinned", listOf(cart, main))))),
            GitIntents(removeWorktree = { id, branch -> removed = id to branch }),
        )

        compose.onNodeWithContentDescription("Remove shop-fix-tax").performClick()
        compose.onNodeWithText("Keep the branch fix/tax").assertExists()
        compose.onNodeWithText("Remove fix/tax too").performClick()

        assertEquals("w1" to true, removed)
    }

    @Test
    fun withNoWorktreesTheSectionSaysWhatTheyAreFor() {
        show(view(screen(groups = listOf(GitBranchGroupView("Pinned", listOf(cart))), worktrees = emptyList())))

        scrollTo("Worktrees let you work on two branches at once. Start one from New branch.")
    }
}

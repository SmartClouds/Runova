package com.runovahq.app.ui

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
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
import uniffi.runova_ffi.DiffLineKind
import uniffi.runova_ffi.DiffLineView
import uniffi.runova_ffi.GitActivityView
import uniffi.runova_ffi.GitBranchGroupView
import uniffi.runova_ffi.GitBranchView
import uniffi.runova_ffi.GitCommitFileView
import uniffi.runova_ffi.GitCommitRowView
import uniffi.runova_ffi.GitCommitView
import uniffi.runova_ffi.GitDiffView
import uniffi.runova_ffi.GitGroup
import uniffi.runova_ffi.GitHistoryView
import uniffi.runova_ffi.GitScreen
import uniffi.runova_ffi.GitStashView
import uniffi.runova_ffi.GitStateView
import uniffi.runova_ffi.GitTab

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val connected = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, null, true, null)

private val state = GitStateView(
    true, "feature/gift-cards", false, "origin/feature/gift-cards", 0u, 0u, true, null, emptyList(), false,
    "GitHub", "Pull request",
)

private const val HASH = "7d2e4f1a9b3c5d6e7f8091a2b3c4d5e6f7081920"

private fun row(hash: String, subject: String, author: String, whenLabel: String, tags: List<String> = emptyList(), merge: Boolean = false) =
    GitCommitRowView(hash, hash.take(7), subject, author, whenLabel, tags, merge)

/** Twelve weeks with a busy last fortnight, the way a real branch looks. */
private val levels = ByteArray(84) { day ->
    when {
        day > 70 -> listOf(0, 2, 3, 1, 4, 2, 0)[day % 7]
        day % 5 == 0 -> 1
        day % 11 == 0 -> 2
        else -> 0
    }.toByte()
}

private fun history(
    branch: String = "feature/gift-cards",
    current: Boolean = true,
    more: Boolean = true,
    loadingMore: Boolean = false,
    problem: String? = null,
) = GitHistoryView(
    branch,
    current,
    false,
    loadingMore,
    if (problem != null) emptyList() else listOf(
        row(HASH, "Count gift cards in the cart total", "Sam Doe", "3h ago"),
        row("4a8b1c2d3e4f5061728394a5b6c7d8e9f0a1b2c3", "Merge branch 'fix/rounding' into feature/gift-cards", "Ana Ruiz", "19h ago", merge = true),
        row("9e1f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b", "Round totals to whole cents", "Ana Ruiz", "21h ago"),
        row("2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e", "Show the gift card balance on checkout", "Sam Doe", "2d ago", tags = listOf("v2.3.0")),
        row("5f6a7b8c9d0e1f2a3b4c5d6e7f8091a2b3c4d5e6", "Bump the payments SDK to 4.2", "Lee Park", "3d ago"),
    ),
    more,
    if (problem != null) null else GitActivityView(levels, "41 commits in the last 12 weeks"),
    problem,
)

private fun file(path: String, status: String, additions: Int, deletions: Int, origPath: String? = null, binary: Boolean = false) =
    GitCommitFileView(
        path,
        path.substringAfterLast('/'),
        path.substringBeforeLast('/', "").ifEmpty { null },
        origPath,
        status,
        additions.toUInt(),
        deletions.toUInt(),
        binary,
    )

private fun commit(stash: String? = null) = GitCommitView(
    HASH,
    if (stash != null) "On feature/gift-cards: half done balance tooltip" else "Commit 7d2e4f1",
    "7d2e4f1",
    "Count gift cards in the cart total",
    "A gift card now comes off the total before tax, the way the shop's terms say it should.\n\nCloses #212.",
    "Sam Doe",
    "sam@example.com",
    "3h ago",
    "20 Dec 2026 at 09:41",
    listOf("1f3c9a7"),
    listOf("v2.4.0"),
    listOf(
        file("src/cart/total.ts", "M", 4, 1),
        file("src/cart/total.test.ts", "M", 18, 0),
        file("src/cart/cards.ts", "R", 0, 0, origPath = "src/cart/giftCards.ts"),
        file("public/gift-card.png", "A", 0, 0, binary = true),
    ),
    22u,
    1u,
    "4 files changed",
    false,
    false,
    stash,
)

private fun view(
    tab: GitTab = GitTab.HISTORY,
    history: GitHistoryView? = history(),
    commit: GitCommitView? = null,
    diff: GitDiffView? = null,
    branches: List<GitBranchView> = emptyList(),
    stashes: List<GitStashView> = emptyList(),
): AppView = appView(
    connection = connected,
    selected = "p1",
    git = GitScreen(
        state, false, diff, branches, stashes, tab = tab, history = history, commit = commit,
        branchGroups = if (branches.isEmpty()) emptyList() else listOf(GitBranchGroupView("Pinned", branches)),
    ),
)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class GitHistoryTest {
    @get:Rule val compose = createComposeRule()

    private fun show(view: AppView, git: GitIntents = GitIntents()) {
        compose.setContent { RunovaTheme(dark = true) { AppRoot(view, "git", {}, AppIntents(git = git)) } }
    }

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    @Test
    fun theHistoryTabListsCommitsUnderTheirActivity() {
        var opened: String? = null
        show(view(), GitIntents(openCommit = { opened = it }))
        snapshot("git-history")

        compose.onNodeWithText("History").assertExists()
        compose.onNodeWithText("41 commits in the last 12 weeks").assertExists()
        compose.onNodeWithText("Count gift cards in the cart total").assertExists()
        compose.onNodeWithText("Sam Doe · 3h ago", substring = true).assertExists()
        compose.onNodeWithText("v2.3.0").assertExists()
        compose.onNodeWithText("Merge").assertExists()

        compose.onNodeWithText("Count gift cards in the cart total").performClick()
        assertEquals(HASH, opened)
    }

    @Test
    fun moreHistoryLoadsAtTheEnd() {
        var more = 0
        show(view(), GitIntents(historyMore = { more++ }))

        compose.onNodeWithTag("git-history").performScrollToNode(hasText("Show older commits"))
        compose.onNodeWithText("Show older commits").performClick()
        assertEquals(1, more)
    }

    @Test
    fun theEndOfTheHistorySaysSo() {
        show(view(history = history(more = false)))

        compose.onNodeWithTag("git-history").performScrollToNode(hasText("That's the first commit."))
        compose.onNodeWithText("Show older commits").assertDoesNotExist()
    }

    @Test
    fun anotherBranchsHistoryCanGoBackToTheCurrentOne() {
        var shown: String? = "unset"
        show(view(history = history(branch = "dev", current = false)), GitIntents(showHistory = { shown = it }))

        compose.onNodeWithText("History of dev").assertExists()
        compose.onNodeWithText("Show feature/gift-cards").performClick()
        assertEquals(null, shown)
    }

    @Test
    fun aHistoryThatCannotBeReadSaysWhy() {
        show(view(history = history(problem = "Check out a branch to see its history.")))

        compose.onNodeWithText("Check out a branch to see its history.").assertExists()
    }

    @Test
    fun aCommitShowsItsMessageWhoMadeItAndItsFiles() {
        var file: String? = null
        var closed = 0
        show(view(commit = commit()), GitIntents(openCommitFile = { file = it }, closeCommit = { closed++ }))
        snapshot("git-commit-detail")

        compose.onNodeWithText("Commit 7d2e4f1").assertExists()
        compose.onNodeWithText("Count gift cards in the cart total").assertExists()
        compose.onNodeWithText("Closes #212.", substring = true).assertExists()
        compose.onNodeWithText("Sam Doe").assertExists()
        compose.onNodeWithText("20 Dec 2026 at 09:41").assertExists()
        compose.onNodeWithText("1f3c9a7").assertExists()
        compose.onNodeWithText("v2.4.0").assertExists()
        compose.onNodeWithText("4 files changed").assertExists()
        compose.onNodeWithText("From giftCards.ts", substring = true).assertExists()
        compose.onNodeWithContentDescription("Copy the commit id").assertExists()

        compose.onNodeWithText("total.test.ts").performClick()
        assertEquals("src/cart/total.test.ts", file)
        compose.onNodeWithContentDescription("Back").performClick()
        assertEquals(1, closed)
    }

    @Test
    fun aStashOffersWhatCanBeDoneWithIt() {
        var applied: String? = null
        var popped: String? = null
        var dropped: String? = null
        show(
            view(tab = GitTab.BRANCHES, commit = commit(stash = "stash@{0}")),
            GitIntents(stashApply = { applied = it }, stashPop = { popped = it }, stashDrop = { dropped = it }),
        )
        snapshot("git-stash")

        compose.onNodeWithText("On feature/gift-cards: half done balance tooltip").assertExists()
        compose.onNodeWithText("Apply").performClick()
        compose.onNodeWithText("Pop").performClick()
        compose.onNodeWithContentDescription("Drop stash@{0}").performClick()
        assertEquals(listOf("stash@{0}", "stash@{0}", "stash@{0}"), listOf(applied, popped, dropped))
    }

    @Test
    fun aStashInTheListOpens() {
        var opened: String? = null
        show(
            view(
                tab = GitTab.BRANCHES,
                history = null,
                stashes = listOf(GitStashView("stash@{0}", "On main: try a smaller hero", "abc1234", null)),
            ),
            GitIntents(openStash = { opened = it }),
        )

        compose.onNodeWithText("On main: try a smaller hero").performClick()
        assertEquals("stash@{0}", opened)
    }

    @Test
    fun aBranchCanShowItsHistory() {
        var shown: String? = null
        show(
            view(tab = GitTab.BRANCHES, history = null, branches = listOf(GitBranchView("dev", false, true))),
            GitIntents(showHistory = { shown = it }),
        )

        compose.onNodeWithContentDescription("History of dev").performClick()
        assertEquals("dev", shown)
    }

    @Test
    fun aFileOfACommitIsReadOnly() {
        val diff = GitDiffView(
            "src/cart/total.ts", GitGroup.STAGED, false, false, false,
            listOf(
                DiffLineView(DiffLineKind.HUNK, "@@ -10 +10 @@", null, null, 0u, false),
                DiffLineView(DiffLineKind.REMOVED, "old", 10u, null, 0u, false),
                DiffLineView(DiffLineKind.ADDED, "new", null, 10u, 0u, false),
            ),
            name = "total.ts",
            folder = "src/cart",
            position = "1 of 4",
            hasNext = true,
            commit = HASH,
        )
        show(view(commit = commit(), diff = diff))

        compose.onNodeWithText("total.ts").assertExists()
        compose.onNodeWithText("1 of 4").assertExists()
        compose.onNodeWithText("Unstage file").assertDoesNotExist()
        compose.onNodeWithText("Stage file").assertDoesNotExist()
        compose.onNodeWithText("Hide whitespace").assertDoesNotExist()
        compose.onNodeWithText("7d2e4f1", substring = true).assertExists()
    }
}

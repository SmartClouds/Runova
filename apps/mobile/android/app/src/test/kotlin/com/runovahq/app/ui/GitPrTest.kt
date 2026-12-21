package com.runovahq.app.ui

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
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
import uniffi.runova_ffi.GitMoreScreen
import uniffi.runova_ffi.GitPrCheckState
import uniffi.runova_ffi.GitPrCheckView
import uniffi.runova_ffi.GitPrCommentView
import uniffi.runova_ffi.GitPrInfoView
import uniffi.runova_ffi.GitPrMergeResultView
import uniffi.runova_ffi.GitPrMethodView
import uniffi.runova_ffi.GitPrStepView
import uniffi.runova_ffi.GitPrThreadView
import uniffi.runova_ffi.GitPrView
import uniffi.runova_ffi.GitScreen
import uniffi.runova_ffi.GitStateView
import uniffi.runova_ffi.GitTab

private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val computer = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, "483921", true, null)

private val methods = listOf(
    GitPrMethodView("squash", "Squash and merge", "All commits become one commit on main"),
    GitPrMethodView("merge", "Create a merge commit", "Every commit is kept, joined by a merge commit"),
    GitPrMethodView("rebase", "Rebase and merge", "Commits are replayed onto main one by one"),
)

private val info = GitPrInfoView(
    214u, "#214", "Pay with gift cards at checkout", "https://x/214", "Open", "Review needed",
    "+412 -38", "1 open review thread", false,
    head = "feat/gift-cards",
    base = "main",
    checks = listOf(
        GitPrCheckView("e2e (chromium)", GitPrCheckState.FAILED, "https://ci/88"),
        GitPrCheckView("lint", GitPrCheckState.RUNNING, null),
        GitPrCheckView("build", GitPrCheckState.PASSED, "https://ci/87"),
        GitPrCheckView("unit tests", GitPrCheckState.PASSED, "https://ci/87"),
    ),
    checksLabel = "1 failed · 1 running · 2 passed",
    openThreads = listOf(
        GitPrThreadView(
            "t1", "src/checkout/giftCard.ts · line 42", false, false,
            listOf(
                GitPrCommentView("priya", "Should a card with no balance left still show up here?", "3h ago"),
                GitPrCommentView("sam", "Good catch, I'll hide empty ones.", "2h ago"),
            ),
        ),
    ),
    resolvedThreads = listOf(
        GitPrThreadView("t2", "README.md", true, false, listOf(GitPrCommentView("lee", "Mention the new env var.", "1d ago"))),
    ),
    threadsLabel = "1 open · 1 resolved",
    warnings = listOf("1 check failed.", "It needs an approving review."),
    methods = methods,
    isOpen = true,
    canMerge = true,
)

private val page = GitPrView(
    false, "Pull request", "Open on GitHub", "Open pull request", "Finish on GitHub", "feat/gift-cards", "main",
    "0 commits to send", false, false, null, info, false, null, false, null, null, null, null,
)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class GitPrTest {
    @get:Rule val compose = createComposeRule()

    private fun view(pr: GitPrView): AppView = appView(
        connection = computer,
        projects = listOf(project("p1", "Website", emptyList(), true, true)),
        selected = "p1",
        git = GitScreen(
            GitStateView(
                true, "feat/gift-cards", false, "origin/feat/gift-cards", 0u, 0u, true, null, emptyList(), false,
                "GitHub", "Pull request", syncLabel = "Sync", syncDetail = "Up to date", canSync = true,
            ),
            false, null, emptyList(), emptyList(), tab = GitTab.PULL_REQUEST,
        ),
        gitMore = GitMoreScreen(pr, null),
    )

    private fun show(pr: GitPrView, intents: GitIntents = GitIntents()) {
        compose.setContent { RunovaTheme(dark = true) { AppRoot(view(pr), "git", {}, AppIntents(git = intents)) } }
    }

    private fun scrollTo(text: String) {
        compose.onNodeWithTag("git-pr").performScrollToNode(hasText(text))
    }

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    @Test
    fun theChecksShowFailedFirstWithTheirCount() {
        show(page)
        snapshot("git-pr-checks")

        scrollTo("1 failed · 1 running · 2 passed")
        compose.onNodeWithText("e2e (chromium)").assertExists()
        compose.onNodeWithContentDescription("e2e (chromium) failed").assertExists()
    }

    @Test
    fun anOpenThreadShowsWhereItIsAndCanBeAnswered() {
        var replied: Pair<String, String>? = null
        show(page, GitIntents(prReply = { id, body -> replied = id to body }))

        scrollTo("Show 1 resolved")
        snapshot("git-pr-threads")
        compose.onNodeWithText("Good catch, I'll hide empty ones.").assertExists()
        scrollTo("Reply to priya")
        compose.onNode(hasSetTextAction() and hasText("Reply to priya")).performTextInput("Hidden now.")
        compose.onNodeWithContentDescription("Send the reply").performClick()

        assertEquals("t1" to "Hidden now.", replied)
    }

    @Test
    fun threadsAreResolvedAndResolvedOnesWaitBehindAToggle() {
        val resolved = mutableListOf<Pair<String, Boolean>>()
        show(page, GitIntents(prResolveThread = { id, done -> resolved += id to done }))

        scrollTo("Resolve")
        compose.onNodeWithText("Resolve").performClick()
        compose.onNodeWithText("README.md").assertDoesNotExist()
        scrollTo("Show 1 resolved")
        compose.onNodeWithText("Show 1 resolved").performClick()
        scrollTo("Open again")
        compose.onNodeWithText("README.md").assertExists()
        compose.onNodeWithText("Open again").performClick()

        assertEquals(listOf("t1" to true, "t2" to false), resolved)
    }

    @Test
    fun theMergeGoesTheChosenWayWithOrWithoutTheCleanup() {
        var merged: Pair<String, Boolean>? = null
        show(page, GitIntents(prMerge = { method, cleanup -> merged = method to cleanup }))

        scrollTo("Rebase and merge")
        compose.onNodeWithText("Rebase and merge").performClick()
        scrollTo("Commits are replayed onto main one by one")
        compose.onNodeWithContentDescription("Clean up after the merge").performScrollTo().performClick()
        compose.onNodeWithText("Merge #214").performScrollTo()
        snapshot("git-pr-merge")
        compose.onNodeWithText("Merge #214").performClick()

        assertEquals("rebase" to false, merged)
    }

    @Test
    fun aDraftIsMarkedReadyButCannotBeMerged() {
        var ready = 0
        val draft = page.copy(
            pr = info.copy(
                stateLabel = "Draft",
                blockers = listOf("It is still a draft. Mark it ready for review."),
                canMerge = false,
                canMarkReady = true,
            ),
        )
        show(draft, GitIntents(prMarkReady = { ready++ }))

        scrollTo("It is still a draft. Mark it ready for review.")
        compose.onNodeWithText("Merge #214").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithText("Mark ready for review").performScrollTo().performClick()

        assertEquals(1, ready)
    }

    @Test
    fun changesInTheTreeHoldTheCleanupBack() {
        var merged: Pair<String, Boolean>? = null
        val dirty = page.copy(pr = info.copy(cleanupNote = "Commit or stash your changes first. Cleaning up switches branches."))
        show(dirty, GitIntents(prMerge = { method, cleanup -> merged = method to cleanup }))

        scrollTo("Commit or stash your changes first. Cleaning up switches branches.")
        compose.onNodeWithText("Merge #214").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithContentDescription("Clean up after the merge").performScrollTo().performClick()
        compose.onNodeWithText("Merge #214").performScrollTo().assertIsEnabled().performClick()

        assertEquals("squash" to false, merged)
    }

    @Test
    fun eachStepOfTheMergeIsShownAndAStoppedCleanupCanRunAgain() {
        var cleaned = 0
        var seen = 0
        val result = GitPrMergeResultView(
            "Merged, but the cleanup stopped", true, false,
            listOf(
                GitPrStepView("Merge on GitHub", true, "Merged #214."),
                GitPrStepView("Switch to main", true, "Switched to main."),
                GitPrStepView("Pull main", true, "Pulled 3 commits."),
                GitPrStepView("Delete feat/gift-cards", false, "feat/gift-cards has commits nowhere else."),
            ),
            true,
        )
        show(page.copy(mergeResult = result), GitIntents(prCleanUp = { cleaned++ }, prMergeResultSeen = { seen++ }))
        snapshot("git-pr-merged")

        compose.onNodeWithText("Merged, but the cleanup stopped").assertExists()
        compose.onNodeWithText("feat/gift-cards has commits nowhere else.").assertExists()
        compose.onNodeWithText("Clean up again").performClick()
        compose.onNodeWithContentDescription("Put the result away").performClick()

        assertEquals(1, cleaned)
        assertEquals(1, seen)
    }

    @Test
    fun aMergedOneStillCheckedOutOffersTheCleanup() {
        var cleaned = 0
        val merged = page.copy(
            pr = info.copy(
                stateLabel = "Merged",
                isOpen = false,
                blockers = listOf("This pull request is merged."),
                warnings = emptyList(),
                canMerge = false,
                canCleanUp = true,
            ),
        )
        show(merged, GitIntents(prCleanUp = { cleaned++ }))

        compose.onNodeWithText("Clean up").performScrollTo().performClick()
        compose.onNodeWithText("Merge #214").assertDoesNotExist()

        assertEquals(1, cleaned)
    }
}

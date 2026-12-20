package com.runovahq.app.ui

import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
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
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.ConfirmView
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.DiffLineKind
import uniffi.runova_ffi.DiffLineView
import uniffi.runova_ffi.GitBranchView
import uniffi.runova_ffi.GitDiffView
import uniffi.runova_ffi.GitFileAction
import uniffi.runova_ffi.GitFileView
import uniffi.runova_ffi.GitGroup
import uniffi.runova_ffi.GitGroupView
import uniffi.runova_ffi.GitScreen
import uniffi.runova_ffi.GitSelectionView
import uniffi.runova_ffi.GitStashView
import uniffi.runova_ffi.GitStateView
import uniffi.runova_ffi.GitTab
import uniffi.runova_ffi.GitTone
import uniffi.runova_ffi.GitUndoView
import uniffi.runova_ffi.Section

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val connected = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, null, true, null)

private fun file(
    path: String,
    group: GitGroup,
    letter: String,
    tone: GitTone,
    conflict: String? = null,
    added: UInt? = 3u,
    removed: UInt? = 1u,
    selected: Boolean = false,
) = GitFileView(
    path, null, group, letter, conflict, added, removed, false,
    name = path.substringAfterLast('/'),
    folder = path.substringBeforeLast('/', "").ifEmpty { null },
    letter = letter,
    statusLabel = letter,
    tone = tone,
    selected = selected,
)

private val files = listOf(
    file("src/conflict.ts", GitGroup.CONFLICT, "!", GitTone.DANGER, "UU", null, null),
    file("src/checkout/staged.ts", GitGroup.STAGED, "M", GitTone.WARNING),
    file("src/changed.ts", GitGroup.UNSTAGED, "M", GitTone.WARNING, added = 24u, removed = 7u),
    file("old/legacy.ts", GitGroup.UNSTAGED, "D", GitTone.DANGER, added = 0u, removed = 41u),
    file("notes/new.md", GitGroup.UNTRACKED, "U", GitTone.SUCCESS, added = 12u, removed = 0u),
)

private val groups = listOf(
    GitGroupView(GitGroup.CONFLICT, "Conflicts", 1u, null, null, false),
    GitGroupView(GitGroup.STAGED, "Staged", 1u, GitFileAction.UNSTAGE, "Unstage all", false),
    GitGroupView(GitGroup.UNSTAGED, "Changes", 2u, GitFileAction.STAGE, "Stage all", true),
    GitGroupView(GitGroup.UNTRACKED, "Untracked", 1u, GitFileAction.STAGE, "Stage all", true),
)

private fun state(
    list: List<GitFileView> = files,
    operation: String? = null,
    isRepo: Boolean = true,
    upstream: String? = "origin/master",
) = GitStateView(
    isRepo, "master", false, upstream, 1u, 2u, true, operation, list, false, "GitHub", "Pull request",
    groups = groups.filter { g -> list.any { it.group == g.group } },
    syncLabel = if (upstream == null) "Publish" else "Sync",
    syncDetail = if (upstream == null) "Not on the remote yet" else "1 to push, 2 to pull",
    canSync = true,
    stagedCount = list.count { it.group == GitGroup.STAGED }.toUInt(),
    commitLabel = "Commit 1 file",
    operationLabel = operation?.let { "A $it is in progress" },
)

private fun screen(
    state: GitStateView? = state(),
    diff: GitDiffView? = null,
    tab: GitTab = GitTab.CHANGES,
    branches: List<GitBranchView> = emptyList(),
    stashes: List<GitStashView> = emptyList(),
    selection: GitSelectionView? = null,
    undo: GitUndoView? = null,
    working: String? = null,
) = GitScreen(state, false, diff, branches, stashes, tab = tab, selection = selection, undo = undo, working = working)

private fun view(
    git: GitScreen = screen(),
    selected: String? = "p1",
    confirm: ConfirmView? = null,
    notice: String? = null,
    error: String? = null,
) = appView(connection = connected, selected = selected, git = git, notice = notice, confirm = confirm, error = error)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class GitTest {
    @get:Rule val compose = createComposeRule()

    private fun show(view: AppView, git: GitIntents = GitIntents(), intents: AppIntents = AppIntents(git = git)) {
        compose.setContent { RunovaTheme(dark = true) { AppRoot(view, "git", {}, intents) } }
    }

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    @Test
    fun theHeaderSaysWhereTheBranchStandsAndTheChangesAreGrouped() {
        show(view())

        compose.onNodeWithText("master").assertExists()
        compose.onNodeWithText("1 to push, 2 to pull").assertExists()
        compose.onNodeWithText("CONFLICTS").assertExists()
        compose.onNodeWithText("STAGED").assertExists()
        compose.onNodeWithText("CHANGES").assertExists()
        compose.onNodeWithText("UNTRACKED").assertExists()
        compose.onNodeWithText("changed.ts").assertExists()
        compose.onNodeWithText("src/checkout").assertExists()
        snapshot("git")
    }

    @Test
    fun theScreenRefreshesWhileOnShow() {
        val sections = mutableListOf<Section?>()
        show(view(), intents = AppIntents(openSection = { sections += it }))

        compose.waitForIdle()

        assertEquals(listOf<Section?>(Section.GIT), sections)
    }

    @Test
    fun withNoProjectItAsksForOne() {
        show(view(selected = null, git = screen(state = null)))

        compose.onNodeWithText("Choose a project").assertExists()
    }

    @Test
    fun aFolderThatIsNotARepoSaysSo() {
        show(view(git = screen(state(emptyList(), isRepo = false))))

        compose.onNodeWithText("Not a git repository").assertExists()
    }

    @Test
    fun aCleanTreeSaysThereIsNothingToCommit() {
        show(view(git = screen(state(emptyList()))))

        compose.onNodeWithText("Nothing to commit").assertExists()
        snapshot("git-clean")
    }

    @Test
    fun theTabsSwitchThroughTheCore() {
        val shown = mutableListOf<GitTab>()
        show(view(), GitIntents(showTab = { shown += it }))

        compose.onNodeWithText("Branches").performClick()
        compose.onNodeWithText("Pull request").performClick()

        assertEquals(listOf(GitTab.BRANCHES, GitTab.PULL_REQUEST), shown)
    }

    @Test
    fun oneButtonSyncsAndTheOthersStayAtHand() {
        var synced = 0
        var fetched = 0
        show(view(), GitIntents(sync = { synced++ }, fetch = { fetched++ }))

        compose.onNodeWithText("Sync").performClick()
        compose.onNodeWithText("Fetch").performClick()

        assertEquals(1, synced)
        assertEquals(1, fetched)
    }

    @Test
    fun whileTheComputerWorksTheButtonsWait() {
        var fetched = 0
        show(view(git = screen(working = "Syncing")), GitIntents(fetch = { fetched++ }))

        compose.onNodeWithText("Syncing on the computer").assertExists()
        compose.onNodeWithText("Fetch").performClick()

        assertEquals(0, fetched)
    }

    @Test
    fun aFileStagesOrUnstagesFromItsRow() {
        var staged = emptyList<String>()
        var unstaged = emptyList<String>()
        show(view(), GitIntents(stage = { staged = it }, unstage = { unstaged = it }))

        compose.onNodeWithContentDescription("Stage changed.ts").performClick()
        compose.onNodeWithContentDescription("Unstage staged.ts").performClick()

        assertEquals(listOf("src/changed.ts"), staged)
        assertEquals(listOf("src/checkout/staged.ts"), unstaged)
    }

    @Test
    fun aWholeGroupCanBeStagedOrDiscarded() {
        val done = mutableListOf<Pair<GitGroup, GitFileAction>>()
        show(view(), GitIntents(actOnGroup = { group, action -> done += group to action }))

        compose.onAllNodesWithText("Stage all")[0].performClick()
        compose.onNodeWithText("Unstage all").performClick()
        compose.onNodeWithContentDescription("Discard all changes").performClick()

        assertEquals(
            listOf(
                GitGroup.UNSTAGED to GitFileAction.STAGE,
                GitGroup.STAGED to GitFileAction.UNSTAGE,
                GitGroup.UNSTAGED to GitFileAction.DISCARD,
            ),
            done,
        )
    }

    @Test
    fun tappingAFileOpensItsDiffAndHoldingItSelectsIt() {
        var opened: Pair<String, GitGroup>? = null
        var selected: Pair<String, GitGroup>? = null
        show(
            view(),
            GitIntents(
                openDiff = { path, group -> opened = path to group },
                toggleSelect = { path, group -> selected = path to group },
            ),
        )

        compose.onNodeWithText("changed.ts").performClick()
        compose.onNodeWithText("legacy.ts").performTouchInput { longClick() }

        assertEquals("src/changed.ts" to GitGroup.UNSTAGED, opened)
        assertEquals("old/legacy.ts" to GitGroup.UNSTAGED, selected)
    }

    @Test
    fun aSelectionGetsItsOwnBar() {
        val list = files.map { if (it.group == GitGroup.UNSTAGED) it.copy(selected = true) else it }
        val selection = GitSelectionView(
            GitGroup.UNSTAGED,
            listOf("src/changed.ts", "old/legacy.ts"),
            2u,
            "2 files selected",
            listOf(GitFileAction.STAGE, GitFileAction.DISCARD),
        )
        val done = mutableListOf<GitFileAction>()
        var toggled: String? = null
        var cleared = false
        show(
            view(git = screen(state(list), selection = selection)),
            GitIntents(
                actOnSelection = { done += it },
                toggleSelect = { path, _ -> toggled = path },
                clearSelection = { cleared = true },
            ),
        )

        compose.onNodeWithText("2 files selected").assertExists()
        snapshot("git-selection")
        compose.onNodeWithText("Stage").performClick()
        compose.onNodeWithText("Discard").performClick()
        compose.onNodeWithText("new.md").performClick()
        compose.onNodeWithContentDescription("Clear the selection").performClick()

        assertEquals(listOf(GitFileAction.STAGE, GitFileAction.DISCARD), done)
        assertEquals("notes/new.md", toggled)
        assertTrue(cleared)
    }

    @Test
    fun aConflictKeepsOneSide() {
        var resolved: Pair<String, String>? = null
        show(view(), GitIntents(resolve = { path, pick -> resolved = path to pick }))

        compose.onNodeWithText("Theirs").performClick()

        assertEquals("src/conflict.ts" to "theirs", resolved)
    }

    @Test
    fun theCommitSheetSendsTheMessage() {
        var committed: Pair<String, Boolean>? = null
        show(view(), GitIntents(commit = { message, push -> committed = message to push }))

        compose.onNodeWithText("Commit 1 file").performClick()
        compose.onNode(hasSetTextAction()).performTextInput("Fix the total")
        snapshot("git-commit")
        compose.onNodeWithText("Commit and push").performClick()

        assertEquals("Fix the total" to true, committed)
    }

    @Test
    fun theStashSheetSendsItsOptions() {
        var stashed: Triple<String?, Boolean, Boolean>? = null
        show(view(), GitIntents(stashPush = { message, untracked, keep -> stashed = Triple(message, untracked, keep) }))

        compose.onNodeWithText("Stash").performClick()
        compose.onNode(hasSetTextAction()).performTextInput("Half done")
        compose.onNodeWithContentDescription("Include new files").performClick()
        compose.onAllNodesWithText("Stash").onLast().performClick()

        assertEquals(Triple("Half done", true, false), stashed)
    }

    @Test
    fun aDiscardCanBePutBack() {
        var undone = 0
        var waved = 0
        show(
            view(git = screen(undo = GitUndoView("Discarded changes in 2 files.", "t"))),
            GitIntents(undoDiscard = { undone++ }, dismissUndo = { waved++ }),
        )

        compose.onNodeWithText("Discarded changes in 2 files.").assertExists()
        snapshot("git-undo")
        compose.onNodeWithText("Undo").performClick()
        compose.onNodeWithContentDescription("Dismiss").performClick()

        assertEquals(1, undone)
        assertEquals(1, waved)
    }

    @Test
    fun anOperationInProgressOffersAWayOut() {
        var stopped = false
        show(view(git = screen(state(operation = "merge"))), GitIntents(abort = { stopped = true }))

        compose.onNodeWithText("A merge is in progress").assertExists()
        compose.onNodeWithText("Stop").performClick()

        assertTrue(stopped)
    }

    @Test
    fun aBranchNotOnTheRemoteOffersToPublish() {
        show(view(git = screen(state(upstream = null))))

        compose.onNodeWithText("Publish").assertExists()
        compose.onNodeWithText("Not on the remote yet").assertExists()
    }

    @Test
    fun aDiffShowsItsLines() {
        val lines = listOf(
            DiffLineView(DiffLineKind.HUNK, "@@ -1,2 +1,2 @@"),
            DiffLineView(DiffLineKind.CONTEXT, "same"),
            DiffLineView(DiffLineKind.REMOVED, "old line"),
            DiffLineView(DiffLineKind.ADDED, "new line"),
        )
        show(view(git = screen(diff = GitDiffView("changed.ts", GitGroup.UNSTAGED, false, false, false, lines))))

        compose.onNodeWithText("new line").assertExists()
        compose.onNodeWithText("old line").assertExists()
        snapshot("git-diff")
    }

    @Test
    fun aDiffOffersWhatItsGroupAllows() {
        var discarded: Pair<String, GitGroup>? = null
        show(
            view(git = screen(diff = GitDiffView("changed.ts", GitGroup.UNSTAGED, false, false, false, emptyList()))),
            GitIntents(discard = { path, group -> discarded = path to group }),
        )

        compose.onNodeWithText("Discard").performClick()

        assertEquals("changed.ts" to GitGroup.UNSTAGED, discarded)
    }

    @Test
    fun aTooLargeFileSaysSo() {
        show(view(git = screen(diff = GitDiffView("big.bin", GitGroup.STAGED, false, false, true, emptyList()))))

        compose.onNodeWithText("Too large to show on a phone").assertExists()
    }

    @Test
    fun branchesAndStashesAreListed() {
        var checkedOut = ""
        var popped = ""
        var applied = ""
        show(
            view(
                git = screen(
                    tab = GitTab.BRANCHES,
                    branches = listOf(GitBranchView("master", true, true), GitBranchView("dev", false, true)),
                    stashes = listOf(GitStashView("stash@{0}", "WIP on master")),
                ),
            ),
            GitIntents(checkout = { checkedOut = it }, stashPop = { popped = it }, stashApply = { applied = it }),
        )

        compose.onNodeWithText("dev").performClick()
        compose.onNodeWithText("Pop").performClick()
        compose.onNodeWithText("Apply").performClick()

        assertEquals("dev", checkedOut)
        assertEquals("stash@{0}", popped)
        assertEquals("stash@{0}", applied)
        snapshot("git-branches")
    }

    @Test
    fun aQuestionIsAnsweredBeforeAnythingHappens() {
        var confirmed = false
        var dismissed = false
        show(
            view(confirm = ConfirmView("Discard these changes?", "a.ts goes back.", "Discard", true)),
            intents = AppIntents(confirm = { confirmed = true }, dismissConfirm = { dismissed = true }),
        )

        compose.onNodeWithText("Discard these changes?").assertExists()
        snapshot("confirm")
        compose.onNodeWithText("Cancel").performClick()
        assertTrue(dismissed)
        compose.onAllNodesWithText("Discard").onLast().performClick()
        assertTrue(confirmed)
    }

    @Test
    fun aNoticeAppearsAndCanBeDismissed() {
        var dismissed = false
        show(view(notice = "Pushed master."), intents = AppIntents(dismissNotice = { dismissed = true }))

        compose.onNodeWithText("Pushed master.").performClick()

        assertTrue(dismissed)
    }

    @Test
    fun gitsReasonIsShownWhenSomethingFails() {
        show(view(error = "rejected: non-fast-forward"))

        compose.onNodeWithText("rejected: non-fast-forward").assertExists()
    }
}

package com.runovahq.app.ui

import android.graphics.Bitmap
import android.graphics.Color
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.runovahq.app.design.RunovaTheme
import java.io.ByteArrayOutputStream
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.DiffHunkView
import uniffi.runova_ffi.DiffLineKind
import uniffi.runova_ffi.DiffLineView
import uniffi.runova_ffi.GitDiffView
import uniffi.runova_ffi.GitFileAction
import uniffi.runova_ffi.GitGroup
import uniffi.runova_ffi.GitImageDiffView
import uniffi.runova_ffi.GitImageSideView
import uniffi.runova_ffi.GitScreen
import uniffi.runova_ffi.GitStateView
import uniffi.runova_ffi.GitTab
import uniffi.runova_ffi.GitUndoView

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val connected = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, null, true, null)

private fun line(kind: DiffLineKind, text: String, old: Int? = null, new: Int? = null, hunk: Int? = null, picked: Boolean = false) =
    DiffLineView(kind, text, old?.toUInt(), new?.toUInt(), hunk?.toUInt(), picked)

private fun twoHunks(picked: Set<Int> = emptySet()) = listOf(
    line(DiffLineKind.HUNK, "@@ -10,3 +12,4 @@ export function cartTotal(cart: Cart): Money {", hunk = 0),
    line(DiffLineKind.CONTEXT, "  const subtotal = sumLines(cart.lines);", 10, 12, 0),
    line(DiffLineKind.REMOVED, "  return subtotal - discount;", 11, null, 0, 2 in picked),
    line(DiffLineKind.ADDED, "  const before = subtotal - discount;", null, 13, 0, 3 in picked),
    line(DiffLineKind.ADDED, "  return Math.max(before - giftCards, 0);", null, 14, 0, 4 in picked),
    line(DiffLineKind.CONTEXT, "}", 12, 15, 0),
    line(DiffLineKind.HUNK, "@@ -40 +43,0 @@", hunk = 1),
    line(DiffLineKind.REMOVED, "export const legacy = true;", 40, null, 1),
)

private val hunks = listOf(
    DiffHunkView(0u, 0u, "Lines 12 to 15", "export function cartTotal(cart: Cart): Money {", 2u, 1u, false),
    DiffHunkView(1u, 6u, "Old line 40", null, 0u, 1u, false),
)

private fun diff(
    group: GitGroup = GitGroup.UNSTAGED,
    lines: List<DiffLineView> = twoHunks(),
    hunkViews: List<DiffHunkView> = hunks,
    actions: List<GitFileAction> = listOf(GitFileAction.STAGE, GitFileAction.DISCARD),
    canPick: Boolean = true,
    picked: String? = null,
    hideWhitespace: Boolean = false,
    wrap: Boolean = false,
    image: GitImageDiffView? = null,
    note: String? = null,
    loading: Boolean = false,
    tooLarge: Boolean = false,
    path: String = "src/cart/total.ts",
    hasPrevious: Boolean = true,
) = GitDiffView(
    path, group, loading, false, tooLarge, lines,
    name = path.substringAfterLast('/'),
    folder = path.substringBeforeLast('/', "").ifEmpty { null },
    additions = lines.count { it.kind == DiffLineKind.ADDED }.toUInt(),
    deletions = lines.count { it.kind == DiffLineKind.REMOVED }.toUInt(),
    hunks = hunkViews,
    actions = actions,
    canPick = canPick,
    selectionLabel = picked,
    hideWhitespace = hideWhitespace,
    wrap = wrap,
    position = "2 of 3",
    hasPrevious = hasPrevious,
    hasNext = true,
    image = image,
    note = note,
)

private val state = GitStateView(
    true, "master", false, "origin/master", 0u, 0u, true, null, emptyList(), false, "GitHub", "Pull request",
)

private fun view(diff: GitDiffView, undo: GitUndoView? = null): AppView = appView(
    connection = connected,
    selected = "p1",
    git = GitScreen(state, false, diff, emptyList(), emptyList(), tab = GitTab.CHANGES, undo = undo),
)

/** A real picture, so the screen draws it as a phone would. */
private fun png(color: Int): ByteArray {
    val bitmap = Bitmap.createBitmap(48, 32, Bitmap.Config.ARGB_8888)
    bitmap.eraseColor(color)
    return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
}

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class GitReviewTest {
    @get:Rule val compose = createComposeRule()

    private fun show(view: AppView, git: GitIntents = GitIntents()) {
        compose.setContent { RunovaTheme(dark = true) { AppRoot(view, "git", {}, AppIntents(git = git)) } }
    }

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    @Test
    fun aDiffShowsLineNumbersHunksAndWhereTheFileSits() {
        show(view(diff()))
        snapshot("git-diff")

        compose.onNodeWithText("total.ts").assertExists()
        compose.onNodeWithText("src/cart").assertExists()
        compose.onNodeWithText("Lines 12 to 15").assertExists()
        compose.onNodeWithText("export function cartTotal(cart: Cart): Money {").assertExists()
        compose.onNodeWithText("2 of 3").assertExists()
        compose.onAllNodesWithText("13").fetchSemanticsNodes().also { assertEquals(1, it.size) }
        compose.onNodeWithText("  return Math.max(before - giftCards, 0);").assertExists()
    }

    @Test
    fun aLineIsPickedByTappingIt() {
        val toggled = mutableListOf<UInt>()
        show(view(diff()), GitIntents(diffToggleLine = { toggled += it }))

        compose.onNodeWithText("  const before = subtotal - discount;").performClick()
        compose.onNodeWithText("  const subtotal = sumLines(cart.lines);").performClick()

        // A line that did not change is not one to pick.
        assertEquals(listOf(3u), toggled)
    }

    @Test
    fun aHunkCanBePickedOrActedOnWhole() {
        val hunksToggled = mutableListOf<UInt>()
        val acted = mutableListOf<Pair<GitFileAction, UInt?>>()
        show(
            view(diff()),
            GitIntents(diffToggleHunk = { hunksToggled += it }, diffAct = { action, hunk -> acted += action to hunk }),
        )

        compose.onNodeWithContentDescription("Pick lines 12 to 15").performClick()
        compose.onNodeWithContentDescription("Stage lines 12 to 15").performClick()
        compose.onNodeWithContentDescription("Discard old line 40").performClick()

        assertEquals(listOf(0u), hunksToggled)
        assertEquals(listOf(GitFileAction.STAGE to 0u, GitFileAction.DISCARD to 1u), acted)
    }

    @Test
    fun pickedLinesGetTheirOwnBar() {
        var acted: Pair<GitFileAction, UInt?>? = null
        var cleared = 0
        show(
            view(diff(lines = twoHunks(picked = setOf(2, 3)), picked = "2 lines picked")),
            GitIntents(diffAct = { action, hunk -> acted = action to hunk }, diffClearSelection = { cleared++ }),
        )
        snapshot("git-diff-picked")

        compose.onNodeWithText("2 lines picked").assertExists()
        // While lines are picked, the hunks wait, so the bar is the one place to act.
        compose.onNodeWithContentDescription("Stage lines 12 to 15").assertDoesNotExist()
        compose.onNodeWithText("Stage").performClick()
        compose.onNodeWithContentDescription("Let go of the picked lines").performClick()

        assertEquals(GitFileAction.STAGE to null, acted)
        assertEquals(1, cleared)
    }

    @Test
    fun theWholeFileCanStillBeStagedOrDiscarded() {
        var staged = emptyList<String>()
        var discarded: Pair<String, GitGroup>? = null
        show(
            view(diff()),
            GitIntents(stage = { staged = it }, discard = { path, group -> discarded = path to group }),
        )

        compose.onNodeWithText("Stage file").performClick()
        compose.onNodeWithText("Discard file").performClick()

        assertEquals(listOf("src/cart/total.ts"), staged)
        assertEquals("src/cart/total.ts" to GitGroup.UNSTAGED, discarded)
    }

    @Test
    fun aStagedFileCanOnlyBeUnstaged() {
        var unstaged = emptyList<String>()
        show(
            view(diff(group = GitGroup.STAGED, actions = listOf(GitFileAction.UNSTAGE))),
            GitIntents(unstage = { unstaged = it }),
        )

        compose.onNodeWithContentDescription("Unstage lines 12 to 15").assertExists()
        compose.onNodeWithContentDescription("Discard old line 40").assertDoesNotExist()
        compose.onNodeWithText("Discard file").assertDoesNotExist()
        compose.onNodeWithText("Unstage file").performClick()

        assertEquals(listOf("src/cart/total.ts"), unstaged)
    }

    @Test
    fun wrappingWhitespaceAndStepping() {
        val steps = mutableListOf<Boolean>()
        var wrapped = 0
        var whitespace = 0
        var closed = 0
        show(
            view(diff()),
            GitIntents(
                diffStep = { steps += it },
                diffToggleWrap = { wrapped++ },
                diffToggleWhitespace = { whitespace++ },
                closeDiff = { closed++ },
            ),
        )

        compose.onNodeWithText("Wrap").performClick()
        compose.onNodeWithText("Hide whitespace").performClick()
        compose.onNodeWithContentDescription("Next file").performClick()
        compose.onNodeWithContentDescription("Previous file").performClick()
        compose.onNodeWithContentDescription("Back").performClick()

        assertEquals(listOf(true, false), steps)
        assertEquals(1 to 1, wrapped to whitespace)
        assertEquals(1, closed)
    }

    @Test
    fun theFirstFileHasNoPreviousOne() {
        show(view(diff(hasPrevious = false)))

        compose.onNodeWithContentDescription("Previous file").assertIsNotEnabled()
    }

    @Test
    fun hiddenWhitespaceSaysWhyNothingCanBePicked() {
        val toggled = mutableListOf<UInt>()
        show(
            view(
                diff(
                    canPick = false,
                    hideWhitespace = true,
                    note = "Changes to whitespace are hidden, so lines can't be picked.",
                ),
            ),
            GitIntents(diffToggleLine = { toggled += it }),
        )

        compose.onNodeWithText("Changes to whitespace are hidden, so lines can't be picked.").assertExists()
        compose.onNodeWithText("  const before = subtotal - discount;").performClick()
        compose.onNodeWithContentDescription("Stage lines 12 to 15").assertDoesNotExist()

        assertEquals(emptyList<UInt>(), toggled)
    }

    @Test
    fun aConflictShowsItsMarkersAndTheWaysOut() {
        var resolved: Pair<String, String>? = null
        val lines = listOf(
            line(DiffLineKind.CONTEXT, "export const rate = {", null, 1),
            line(DiffLineKind.MARKER, "<<<<<<< HEAD", null, 2),
            line(DiffLineKind.CONTEXT, "  vat: 0.21,", null, 3),
            line(DiffLineKind.MARKER, "=======", null, 4),
            line(DiffLineKind.CONTEXT, "  vat: 0.2,", null, 5),
            line(DiffLineKind.MARKER, ">>>>>>> feature/rates", null, 6),
            line(DiffLineKind.CONTEXT, "};", null, 7),
        )
        show(
            view(
                diff(
                    group = GitGroup.CONFLICT,
                    lines = lines,
                    hunkViews = emptyList(),
                    actions = emptyList(),
                    canPick = false,
                    note = "1 conflict in this file",
                    path = "src/rates.ts",
                ),
            ),
            GitIntents(resolve = { path, pick -> resolved = path to pick }),
        )
        snapshot("git-diff-conflict")

        compose.onNodeWithText("1 conflict in this file").assertExists()
        compose.onNodeWithText("Stage file").assertDoesNotExist()
        compose.onNodeWithText("Keep mine").performClick()

        assertEquals("src/rates.ts" to "ours", resolved)
    }

    @Test
    fun aPictureShowsWhatItWasAndWhatItIs() {
        val image = GitImageDiffView(
            GitImageSideView(png(Color.rgb(16, 185, 129)), "3 KB"),
            GitImageSideView(png(Color.rgb(245, 158, 11)), "4 KB"),
            false,
        )
        show(view(diff(lines = emptyList(), hunkViews = emptyList(), canPick = false, image = image, path = "public/gift-card.png")))
        snapshot("git-diff-image")

        compose.onNodeWithText("Before").assertExists()
        compose.onNodeWithText("After").assertExists()
        compose.onNodeWithText("3 KB").assertExists()
        compose.onNodeWithContentDescription("gift-card.png before").assertExists()
    }

    @Test
    fun aNewPictureHasNothingBefore() {
        val image = GitImageDiffView(null, GitImageSideView(png(Color.WHITE), "1 KB"), false)
        show(view(diff(lines = emptyList(), hunkViews = emptyList(), canPick = false, image = image, path = "a.png")))

        compose.onNodeWithText("New picture").assertExists()
    }

    @Test
    fun aPictureTooLargeForAPhoneSaysSo() {
        val image = GitImageDiffView(null, null, true)
        show(view(diff(lines = emptyList(), hunkViews = emptyList(), canPick = false, image = image, path = "big.png")))

        compose.onNodeWithText("Too large to show on a phone").assertExists()
    }

    @Test
    fun aTooLargeFileSaysSo() {
        show(view(diff(lines = emptyList(), hunkViews = emptyList(), tooLarge = true, canPick = false)))

        compose.onNodeWithText("Too large to show on a phone").assertExists()
    }

    @Test
    fun aFileWithNothingLeftOffersTheNextOne() {
        val steps = mutableListOf<Boolean>()
        show(view(diff(lines = emptyList(), hunkViews = emptyList(), canPick = false)), GitIntents(diffStep = { steps += it }))

        compose.onNodeWithText("Nothing left to review here").assertExists()
        compose.onNodeWithText("Next file").performClick()

        assertEquals(listOf(true), steps)
    }

    @Test
    fun discardedLinesCanBePutBack() {
        var undone = 0
        show(view(diff(), undo = GitUndoView("Discarded 1 line.", "t1")), GitIntents(undoDiscard = { undone++ }))

        compose.onNodeWithText("Discarded 1 line.").assertExists()
        compose.onNodeWithText("Undo").performClick()

        assertEquals(1, undone)
    }
}

package com.runovahq.app.ui

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.CompositionLocalProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.ui.boards.BoardIntents
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.runova_ffi.BoardIntent
import uniffi.runova_ffi.BoardPanel
import uniffi.runova_ffi.BoardViewKind
import uniffi.runova_ffi.BoardsPlace
import uniffi.runova_ffi.BoardsScreen
import uniffi.runova_ffi.MessageFileState
import uniffi.runova_ffi.MessageFileView
import uniffi.runova_ffi.PutAt
import uniffi.runova_ffi.ReturnedCardView

/** Boards on Android (E144), drawn from the demo's boards as the core has them. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class BoardsTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private val asked = mutableListOf<BoardIntent>()
    private var screen by mutableStateOf(noBoards)

    private fun show(boards: BoardsScreen, dark: Boolean = true, size: Float = 1f, error: String? = null, intents: BoardIntents = BoardIntents(act = { asked += it })) {
        screen = boards
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, size)) {
                RunovaTheme(dark) { AppRoot(appView(boards = screen, error = error), "boards", {}, AppIntents(boards = intents)) }
            }
        }
    }

    private fun snapshot(name: String) {
        compose.waitForIdle()
        compose.onRoot().captureRoboImage(
            "src/test/snapshots/$name.png",
            RoborazziOptions(compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f)),
        )
    }

    private fun back() = compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }

    private fun tap(text: String) = compose.onNodeWithText(text).performClick()
    private fun tapLabel(label: String) = compose.onNodeWithContentDescription(label).performClick()

    @Test
    fun theHomeOpensStarsAndMakesBoards() {
        show(boards())
        snapshot("boards-home")

        compose.onAllNodesWithText("Spring launch").onFirst().performClick()
        compose.onAllNodesWithContentDescription("Star Support").onFirst().performClick()
        val launch = screen.sections[0].boards[0].id
        assertEquals(BoardIntent.OpenBoard(launch), asked[0])
        assertTrue(asked[1] is BoardIntent.StarBoard)

        tapLabel("New board")
        compose.onNodeWithContentDescription("Name of the board").performTextInput("Autumn")
        snapshot("boards-new")
        compose.onNodeWithText("Create board").performScrollTo().performClick()
        assertEquals(BoardIntent.CreateBoard(-21, "Autumn", false, "runova", null), asked.last())
    }

    @Test
    fun someoneWithoutATeamReadsWhatToDo() {
        show(noBoards.copy(hasTeams = false))
        snapshot("boards-no-team")
        compose.onNodeWithText("Boards belong to a team").assertExists()
    }

    @Test
    fun myWorkTicksOffAndOpens() {
        show(boards(BoardsPlace.WORK))
        snapshot("boards-work")

        compose.onNodeWithContentDescription("Done: Write the shipping page").performClick()
        compose.onNodeWithText("Works on a small phone").performClick()

        assertTrue(asked[0] is BoardIntent.CompleteCard)
        assertTrue(asked[1] is BoardIntent.OpenCard)
    }

    @Test
    fun aSearchSendsWhatIsTypedAndItsHints() {
        show(boards(BoardsPlace.SEARCH))
        snapshot("boards-search")

        tap("Overdue")
        assertEquals(BoardIntent.SearchHint("due:overdue"), asked.last())
    }

    @Test
    fun aBoardShowsItsListsAndTakesACard() {
        show(boards(board = BoardViewKind.BOARD))
        snapshot("board-lists")
        val ideas = screen.board!!.lists[0]

        compose.onAllNodesWithText("Add a card").onFirst().performClick()
        compose.onNodeWithContentDescription("New card in Ideas").performTextInput("A video")
        tap("Add card")
        assertEquals(BoardIntent.AddCard(ideas.id, "A video", "", false), asked.last())

        compose.onNodeWithContentDescription("Customer stories with photos, labels Copy").performClick()
        assertEquals(BoardIntent.OpenCard(ideas.cards[0].id), asked.last())
    }

    private val photo = MessageFileView("1", "shop-front.jpg", "2.4 MB", "h1", MessageFileState.Ready)
    private val notes = MessageFileView("2", "measures.pdf", "310 KB", "h2", MessageFileState.Ready)

    private fun writing(vararg files: MessageFileView, returned: ReturnedCardView? = null): BoardsScreen {
        val boards = boards(board = BoardViewKind.BOARD)
        return boards.copy(board = boards.board!!.copy(newCardFiles = files.toList(), returnedCard = returned))
    }

    private fun title() = compose.onNodeWithContentDescription("New card in Ideas")

    private fun openTheBox() = compose.onAllNodesWithText("Add a card").onFirst().performClick()

    @Test
    fun aNewCardOpensToTheWholeScreenForItsDescription() {
        show(writing())
        openTheBox()
        title().performTextInput("Paint the shop")

        tapLabel("Open the full-screen editor")
        compose.waitForIdle()
        // The title is there already, so the cursor waits where there is more to say.
        val about = compose.onNodeWithContentDescription("Description")
        about.assertIsFocused().assertHeightIsAtLeast(400.dp)
        compose.onNodeWithContentDescription("Title").assertTextContains("Paint the shop")
        about.performTextInput("Green.\n\nTwo coats, the second on Friday.")
        snapshot("board-new-card-editor")
        compose.onAllNodesWithText("Add card").onLast().performClick()

        val ideas = screen.board!!.lists[0]
        assertEquals(
            BoardIntent.AddCard(ideas.id, "Paint the shop", "Green.\n\nTwo coats, the second on Friday.", false),
            asked.last(),
        )
        // Back on the board, with an empty box for the next one.
        compose.onNodeWithContentDescription("Description").assertDoesNotExist()
        title().assertExists()
        compose.onNodeWithText("Paint the shop").assertDoesNotExist()
    }

    @Test
    fun theSmallBoxGrowsWithALongTitle() {
        show(writing())
        openTheBox()
        val before = title().getUnclippedBoundsInRoot()

        title().performTextInput("Ask the printer whether the big posters can be ready before the shop opens again")

        val after = title().getUnclippedBoundsInRoot()
        assertTrue(after.bottom - after.top > before.bottom - before.top + 30.dp)
    }

    @Test
    fun theBackKeyMakesTheEditorSmallAndThenClosesTheBoxWithoutLosingAWord() {
        show(writing())
        openTheBox()
        tapLabel("Open the full-screen editor")
        compose.onNodeWithContentDescription("Title").performTextInput("Half a card")
        compose.onNodeWithContentDescription("Description").performTextInput("and half a thought")

        back()
        title().assertTextContains("Half a card")
        compose.onNodeWithText("and half a thought").assertExists()
        back()
        title().assertDoesNotExist()
        assertTrue(asked.none { it is BoardIntent.LeaveBoard })

        openTheBox()
        title().assertTextContains("Half a card")
    }

    @Test
    fun photosAndFilesGoWithANewCard() {
        val picked = mutableListOf<String>()
        val intents = BoardIntents(
            act = { asked += it },
            newCard = ComposerIntents(
                pickPhotos = { picked += "photos $it" },
                pickFiles = { picked += "files $it" },
                detach = { picked += "detach $it" },
                picture = { Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888).apply { eraseColor(0xFF2E7D5B.toInt()) } },
            ),
        )
        show(writing(photo, notes), intents = intents)
        openTheBox()
        title().performTextInput("Paint the shop before the spring launch")
        snapshot("board-new-card")

        tapLabel("Attach")
        tap("Photos")
        tapLabel("Open the full-screen editor")
        compose.onAllNodesWithText("Files").onLast().performClick()
        compose.onAllNodesWithContentDescription("Remove shop-front.jpg").onLast().performClick()

        val id = screen.board!!.id
        assertEquals(listOf("photos $id", "files $id", "detach 1"), picked)
        snapshot("board-new-card-editor-files")
    }

    @Test
    fun theBoxCanBeReadInTheLightThemeToo() {
        show(writing(photo), dark = false)
        openTheBox()
        title().performTextInput("Paint the shop")
        snapshot("board-new-card-light")
    }

    @Test
    fun aCardTheWebsiteDidNotTakeComesBackToItsBox() {
        val list = boards(board = BoardViewKind.BOARD).board!!.lists[0].id
        show(writing(returned = ReturnedCardView(list, "Paint the shop", "Green.")), error = "Runova can't be reached.")
        compose.waitForIdle()

        title().assertTextContains("Paint the shop")
        compose.onNodeWithText("Green.").assertExists()
        assertEquals(listOf<BoardIntent>(BoardIntent.TakeReturnedCard), asked)
    }

    @Test
    fun aCardThatCameBackWaitsForTheOneBeingWritten() {
        show(writing())
        openTheBox()
        title().performTextInput("Another")

        val list = screen.board!!.lists[0].id
        screen = writing(returned = ReturnedCardView(list, "Paint the shop", ""))
        compose.waitForIdle()

        title().assertTextContains("Another")
        assertTrue(asked.isEmpty())
        tap("Add card")
        compose.waitForIdle()
        title().assertTextContains("Paint the shop")
        assertEquals(BoardIntent.TakeReturnedCard, asked.last())
    }

    @Test
    fun aProblemInTheEditorCoversNothing() {
        show(writing(), error = "film.mov is over 25 MB, the most a card takes at once.")
        openTheBox()
        tapLabel("Open the full-screen editor")
        compose.waitForIdle()

        val problem = compose.onNodeWithText("film.mov is over 25 MB, the most a card takes at once.").getUnclippedBoundsInRoot()
        val files = compose.onNodeWithText("Files").getUnclippedBoundsInRoot()
        assertTrue(problem.bottom <= files.top)
    }

    /** The demo's boards with a team of five, so that there is something to put in order. */
    private fun fiveBoards(): BoardsScreen {
        val home = boards()
        val team = home.sections.last()
        val more = listOf("Events" to "plum", "Roadmap" to "ocean", "Support" to "dusk", "Website" to "forest")
        val tiles = team.boards.take(1) + more.mapIndexed { at, (name, background) ->
            team.boards[0].copy(id = 900L + at, name = name, background = background, picture = null, starred = false)
        }
        return home.copy(sections = listOf(team.copy(boards = tiles, movable = true)))
    }

    private fun boundsOf(name: String) = compose.onNodeWithText(name).fetchSemanticsNode().boundsInRoot

    @Test
    fun aHeldBoardTakesAnotherPlaceAndTheOthersMakeRoom() {
        show(fiveBoards())
        val ids = screen.sections[0].boards.map { it.id }
        val first = screen.sections[0].boards[0].name
        val from = boundsOf(first)
        val to = boundsOf("Support")

        compose.onRoot().performTouchInput {
            down(from.center)
            advanceEventTime(700)
            moveBy(Offset(0f, 20f))
            moveBy(to.topLeft - from.topLeft - Offset(0f, 20f))
        }
        compose.waitForIdle()
        snapshot("boards-dragging")
        assertTrue("a hold does not open the board", asked.isEmpty())
        // Events went to where the first one was.
        assertEquals(from.left, boundsOf("Events").left, 2f)
        compose.onRoot().performTouchInput { up() }
        compose.waitForIdle()

        val order = listOf(ids[1], ids[2], ids[3], ids[0], ids[4])
        assertEquals(listOf<BoardIntent>(BoardIntent.ArrangeBoards(order)), asked)
        // It stays there before the core has drawn it.
        assertEquals(to.top, boundsOf(first).top, 2f)
    }

    @Test
    fun aBoardLetGoWhereItWasAsksForNothing() {
        show(fiveBoards())
        val first = boundsOf("Events")
        compose.onRoot().performTouchInput {
            down(first.center)
            advanceEventTime(700)
            moveBy(Offset(12f, 12f))
            up()
        }
        compose.waitForIdle()
        assertEquals(emptyList<BoardIntent>(), asked)
    }

    @Test
    fun theBoardsGoBackWhenTheCoreSaysSo() {
        show(fiveBoards())
        val before = screen
        val events = boundsOf("Events")
        val sections = before.sections
        screen = before.copy(sections = listOf(sections[0].copy(boards = sections[0].boards.reversed())))
        compose.waitForIdle()
        assertTrue(boundsOf("Events").top > events.top)
        screen = before
        compose.waitForIdle()
        assertEquals(events.top, boundsOf("Events").top, 2f)
    }

    @Test
    fun aScreenReaderMovesABoardWithoutDragging() {
        show(fiveBoards())
        val ids = screen.sections[0].boards.map { it.id }
        fun actions(name: String) =
            compose.onNodeWithText(name).fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty()

        assertEquals(listOf("Move later"), actions(screen.sections[0].boards[0].name).map { it.label })
        assertEquals(listOf("Move earlier"), actions("Website").map { it.label })
        compose.runOnUiThread { actions("Events")[1].action() }
        assertEquals(BoardIntent.ArrangeBoards(listOf(ids[0], ids[2], ids[1], ids[3], ids[4])), asked.last())
    }

    @Test
    fun aBoardInTheLightTheme() {
        show(boards(board = BoardViewKind.BOARD), dark = false)
        snapshot("board-lists-light")
    }

    @Test
    fun aHeldCardIsDroppedUnderAnother() {
        show(boards(board = BoardViewKind.BOARD))
        val (first, second) = screen.board!!.lists[0].cards
        val from = compose.onNodeWithContentDescription(first.spoken).fetchSemanticsNode().boundsInRoot
        val below = compose.onNodeWithContentDescription(second.spoken).fetchSemanticsNode().boundsInRoot

        // From the root, since the held card leaves its list.
        compose.onRoot().performTouchInput {
            down(from.center)
            advanceEventTime(700)
            moveBy(Offset(0f, 20f))
            moveBy(Offset(0f, below.bottom - from.center.y))
        }
        snapshot("board-dragging")
        assertTrue("a hold does not open the card", asked.isEmpty())
        compose.onRoot().performTouchInput { up() }
        compose.waitForIdle()

        val list = screen.board!!.lists[0].id
        assertEquals(listOf<BoardIntent>(BoardIntent.MoveCard(first.id, list, PutAt.After(second.id))), asked)
    }

    @Test
    fun aScreenReaderMovesACardWithoutDragging() {
        show(boards(board = BoardViewKind.BOARD))
        val lists = screen.board!!.lists
        val card = lists[0].cards[0]
        val node = compose.onNodeWithContentDescription(card.spoken).fetchSemanticsNode()
        val actions = node.config.getOrNull(SemanticsActions.CustomActions).orEmpty()

        assertEquals(listOf("Move down", "Move to To do", "Mark as done"), actions.map { it.label })
        compose.runOnUiThread { actions[1].action() }
        assertEquals(BoardIntent.MoveCard(card.id, lists[1].id, PutAt.Top), asked.last())
    }

    @Test
    fun aListIsChangedFromItsMenu() {
        show(boards(board = BoardViewKind.BOARD))
        tapLabel("Actions for the list Ideas")
        snapshot("board-list-menu")
        tap("Name, color and limit")
        compose.onNodeWithContentDescription("Purple").performClick()
        compose.onNodeWithContentDescription("How many cards at most").performTextInput("4")
        tap("Save")

        val ideas = screen.board!!.lists[0]
        assertEquals(BoardIntent.EditList(ideas.id, "Ideas", "purple", 4u), asked.last())
    }

    @Test
    fun theFilterIsSetFromItsSheet() {
        show(boards(board = BoardViewKind.BOARD))
        tap("Filter")
        snapshot("board-filter")
        compose.onNodeWithText("Overdue").performScrollTo().performClick()

        val filter = (asked.last() as BoardIntent.Filter).filter
        assertEquals("OVERDUE", filter.due?.name)
    }

    @Test
    fun theMenuLeadsToEverythingAboutTheBoard() {
        show(boards(board = BoardViewKind.BOARD))
        tapLabel("Board menu")
        snapshot("board-menu")
        compose.onNodeWithText("Automation").performScrollTo().performClick()
        assertEquals(BoardIntent.ShowPanel(BoardPanel.RULES), asked.last())

        tapLabel("Board menu")
        compose.onNodeWithText("People").performScrollTo().performClick()
        snapshot("board-people")
        tap("Omar Haddad")
        tap("Manages the board")
        assertEquals(BoardIntent.SetMember(-3, "admin"), asked.last())
    }

    @Test
    fun theOtherViewsDrawTheSameCards() {
        show(boards(board = BoardViewKind.TABLE))
        for ((kind, name) in listOf(
            BoardViewKind.TABLE to "table",
            BoardViewKind.CALENDAR to "calendar",
            BoardViewKind.TIMELINE to "timeline",
            BoardViewKind.DASHBOARD to "dashboard",
        )) {
            screen = boards(board = kind)
            snapshot("board-$name")
        }
    }

    @Test
    fun aCardIsPutOnTheDayThatIsPicked() {
        show(boards(board = BoardViewKind.CALENDAR))
        val calendar = screen.board!!.calendar!!
        compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("Put a card here"))
        tap("Put a card here")
        tap(calendar.undated[0].title)
        assertEquals(BoardIntent.PutOnDay(calendar.undated[0].id, calendar.picked), asked.last())
    }

    @Test
    fun aCardShowsWhatIsOnItAndTakesAComment() {
        show(boards(board = BoardViewKind.BOARD, card = true))
        snapshot("card")
        val id = screen.card!!.id

        compose.onNodeWithContentDescription("Write a comment").performTextInput("Looks good")
        tapLabel("Send the comment")
        assertEquals(BoardIntent.AddComment("Looks good"), asked.last())

        // The card lies over the board, so its list is the last of them.
        compose.onAllNodes(hasScrollToNodeAction()).onLast().performScrollToNode(hasText("Comments"))
        snapshot("card-comments")
        tapLabel("More about this card")
        tap("Archive the card")
        assertEquals(BoardIntent.ArchiveCard(id, true), asked.last())
    }

    @Test
    fun aCardInTheLightThemeAtALargeSize() {
        show(boards(board = BoardViewKind.BOARD, card = true), dark = false, size = 1.6f)
        snapshot("card-light-large")
    }

    @Test
    fun theDatesOfACardAreSavedTogether() {
        show(boards(board = BoardViewKind.BOARD, card = true))
        tap("Dates")
        snapshot("card-dates")
        compose.onNodeWithText("Every week").performScrollTo().performClick()
        compose.onNodeWithText("Save").performScrollTo().performClick()

        val dates = asked.last() as BoardIntent.SetDates
        assertEquals("2026-12-13", dates.dueDate)
        assertEquals("18:30", dates.dueTime)
        assertEquals("week", dates.repeatUnit)
        assertEquals(60L, dates.remindMinutes)
    }

    @Test
    fun aCardMovesToAnotherListFromASheet() {
        show(boards(board = BoardViewKind.BOARD, card = true))
        tap("Move")
        snapshot("card-move")
        tap("Done")

        val done = screen.board!!.lists.last()
        assertEquals(BoardIntent.MoveCard(screen.card!!.id, done.id, PutAt.Top), asked.last())
    }

    @Test
    fun aLabelIsPutOnACard() {
        show(boards(board = BoardViewKind.BOARD, card = true))
        tap("Labels")
        snapshot("card-labels")
        compose.onAllNodesWithText("Urgent").onLast().performClick()
        val label = screen.board!!.labels.first { it.name == "Urgent" }
        assertEquals(BoardIntent.LabelCard(screen.card!!.id, label.id, true), asked.last())
    }

    @Test
    fun aRuleIsWrittenAsAForm() {
        show(boards(board = BoardViewKind.BOARD, panel = BoardPanel.RULES))
        snapshot("board-rules")
        screen = boards(board = BoardViewKind.BOARD, panel = BoardPanel.RULES, editor = true)
        snapshot("board-rule")

        compose.onNodeWithContentDescription("Name of the rule").performTextInput("Cheer")
        compose.onNodeWithText("Save the rule").performScrollTo().performClick()
        assertEquals(BoardIntent.NameRule("Cheer"), asked[0])
        assertEquals(BoardIntent.SaveRule, asked[1])
    }

    @Test
    fun theActivityAndAnErrorAreShown() {
        show(boards(board = BoardViewKind.BOARD, panel = BoardPanel.ACTIVITY), error = "Only people who can change the board may do that.")
        snapshot("board-activity")
        compose.onNodeWithText("Only people who can change the board may do that.").assertExists()
    }

    @Test
    fun aBoardThatIsGoneSaysWhy() {
        show(noBoards.copy(boardProblem = "There is no board here for you."))
        snapshot("board-gone")
        tapLabel("Back")
        assertEquals(BoardIntent.LeaveBoard, asked.last())
    }

    @Test
    fun aScreenReaderReadsACardAndASheetPartByPart() {
        show(boards(board = BoardViewKind.BOARD, card = true))
        compose.onNodeWithText("Description").assertExists()
        tap("Labels")
        compose.onNodeWithText("New label").assertExists()
        val whole = compose.onAllNodes(androidx.compose.ui.test.hasAnyChild(hasText("New label"))).fetchSemanticsNodes()
        assertTrue(whole.all { it.config.getOrNull(SemanticsProperties.Text).isNullOrEmpty() })
    }

    @Test
    fun everyButtonWithoutTextHasAName() {
        show(boards(board = BoardViewKind.BOARD, card = true))
        val silent = compose.onAllNodes(androidx.compose.ui.test.hasClickAction()).fetchSemanticsNodes().filter { node ->
            node.config.getOrNull(SemanticsProperties.ContentDescription).isNullOrEmpty() &&
                node.config.getOrNull(SemanticsProperties.Text).isNullOrEmpty() &&
                node.config.getOrNull(SemanticsProperties.EditableText) == null
        }
        assertEquals(emptyList<String>(), silent.map { it.boundsInRoot.toString() })
    }
}

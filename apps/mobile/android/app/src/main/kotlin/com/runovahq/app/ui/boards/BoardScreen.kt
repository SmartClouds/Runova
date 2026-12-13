package com.runovahq.app.ui.boards

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaTopBar
import com.runovahq.app.design.RunovaType
import com.runovahq.app.ui.LoadingRows
import uniffi.runova_ffi.BoardIntent
import uniffi.runova_ffi.BoardListView
import uniffi.runova_ffi.BoardView
import uniffi.runova_ffi.BoardViewKind
import uniffi.runova_ffi.BoardsScreen
import uniffi.runova_ffi.CardTileView
import uniffi.runova_ffi.PutAt
import kotlin.math.roundToInt

private val Views = listOf(
    Triple(BoardViewKind.BOARD, "Board", RunovaIcons.Boards),
    Triple(BoardViewKind.TABLE, "Table", RunovaIcons.Table),
    Triple(BoardViewKind.CALENDAR, "Calendar", RunovaIcons.Calendar),
    Triple(BoardViewKind.TIMELINE, "Timeline", RunovaIcons.Timeline),
    Triple(BoardViewKind.DASHBOARD, "Dashboard", RunovaIcons.Chart),
)

/** What is open over a board and belongs to the screen alone. */
internal enum class BoardSheet { Menu, Filter, Details, People, Labels, Fields, Copy }

@Composable
internal fun BoardScreen(screen: BoardsScreen, intents: BoardIntents) {
    val leave = { intents.act(BoardIntent.LeaveBoard) }
    val board = screen.board
    BackHandler(onBack = leave)
    if (board == null) {
        Column(Modifier.fillMaxSize().background(RunovaTheme.colors.background)) {
            RunovaTopBar("Board", onBack = leave)
            val problem = screen.boardProblem
            if (problem == null) {
                LoadingRows()
            } else {
                RunovaEmptyState(RunovaIcons.Boards, "This board can't be shown", problem)
                RunovaButton("Try again", { intents.act(BoardIntent.Reload) }, Modifier.align(Alignment.CenterHorizontally), ButtonKind.Soft)
            }
        }
        return
    }
    var sheet by remember { mutableStateOf<BoardSheet?>(null) }
    var listOpen by remember { mutableStateOf<Long?>(null) }
    val show = { kind: BoardSheet? -> sheet = kind }
    BoardBackdrop(board.background, board.picture, screen.pictures, Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            Header(board, intents, show)
            if (board.closed || board.template) Ribbon(board, intents)
            Box(Modifier.weight(1f).fillMaxWidth()) {
                when (board.kind) {
                    BoardViewKind.BOARD -> Columns(board, screen.pictures, intents) { listOpen = it }
                    BoardViewKind.TABLE -> TableView(board, intents)
                    BoardViewKind.CALENDAR -> CalendarView(board, screen.pictures, intents)
                    BoardViewKind.TIMELINE -> TimelineView(board, intents)
                    BoardViewKind.DASHBOARD -> DashboardView(board)
                }
            }
        }
        BoardPanels(board, screen, intents)
        val close = { sheet = null }
        when (sheet) {
            BoardSheet.Menu -> BoardMenuSheet(board, screen, intents, show)
            BoardSheet.Filter -> FilterSheet(board, intents, close)
            BoardSheet.Details -> DetailsSheet(board, screen, intents, close)
            BoardSheet.People -> PeopleSheet(board, intents, close)
            BoardSheet.Labels -> LabelsSheet(board, screen, intents, null, close)
            BoardSheet.Fields -> FieldsSheet(board, screen, intents, close)
            BoardSheet.Copy -> CopySheet(board, screen, intents, close)
            null -> {}
        }
        board.lists.firstOrNull { it.id == listOpen }?.let { ListSheet(it, board, screen, intents) { listOpen = null } }
    }
}

@Composable
private fun Header(board: BoardView, intents: BoardIntents, show: (BoardSheet) -> Unit) {
    val glass = Color.White.copy(alpha = 0.14f)
    Column(Modifier.background(Color.Black.copy(alpha = 0.22f)).padding(bottom = 8.dp)) {
        Row(Modifier.fillMaxWidth().height(54.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(RunovaIcons.Back, "Back", ink = Color.White) { intents.act(BoardIntent.LeaveBoard) }
            RunovaText(board.name, Modifier.weight(1f).padding(horizontal = 6.dp).semantics { heading() }, RunovaType.heading, Color.White, maxLines = 1)
            board.buttons.take(1).forEach { button ->
                val paint = paintOf(button.color)
                Box(
                    Modifier.clip(CircleShape).background(paint.solid).clickable(role = Role.Button) { intents.act(BoardIntent.PressBoardButton(button.id)) }
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                ) { RunovaText(button.name, Modifier.width(90.dp), RunovaType.caption, paint.ink, maxLines = 1) }
            }
            IconButton(
                RunovaIcons.Star,
                if (board.starred) "Take the star off" else "Star this board",
                ink = if (board.starred) paintOf("yellow").solid else Color.White.copy(alpha = 0.6f),
            ) { intents.act(BoardIntent.StarBoard(board.id, !board.starred)) }
            IconButton(RunovaIcons.More, "Board menu", ink = Color.White) { show(BoardSheet.Menu) }
        }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Views.forEach { (kind, title, icon) ->
                    val on = board.kind == kind
                    Row(
                        Modifier
                            .clip(CircleShape)
                            .background(if (on) Color.White else Color.Transparent)
                            .clickable(role = Role.Tab) { intents.act(BoardIntent.ShowView(kind)) }
                            .semantics {
                                selected = on
                                contentDescription = title
                            }
                            .heightIn(min = 36.dp)
                            .padding(horizontal = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(7.dp),
                    ) {
                        val ink = if (on) Color(0xFF15181F) else Color.White.copy(alpha = 0.85f)
                        RunovaIcon(icon, size = 14.dp, color = ink)
                        if (on) RunovaText(title, Modifier.clearAndSetSemantics {}, RunovaType.labelStrong, ink, maxLines = 1)
                    }
                }
            }
            Row(
                Modifier
                    .clip(CircleShape)
                    .background(if (board.filterCount > 0u) Color.White else glass)
                    .clickable(role = Role.Button) { show(BoardSheet.Filter) }
                    .heightIn(min = 36.dp)
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                val ink = if (board.filterCount > 0u) Color(0xFF15181F) else Color.White
                RunovaIcon(RunovaIcons.Filter, size = 12.dp, color = ink)
                RunovaText(if (board.filterCount > 0u) "Filter ${board.filterCount}" else "Filter", style = RunovaType.label, color = ink)
            }
        }
    }
}

/** That a board is closed or a template, which explains what can not be done on it. */
@Composable
private fun Ribbon(board: BoardView, intents: BoardIntents) {
    Row(
        Modifier.fillMaxWidth().background(Color.Black.copy(alpha = 0.35f)).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RunovaText(
            if (board.closed) "This board is closed. Nobody can change it." else "This board is a template. Nothing on it reminds anyone.",
            Modifier.weight(1f),
            RunovaType.small,
            Color.White,
        )
        if (board.closed && board.canManage) {
            RunovaText(
                "Open it again",
                Modifier.clip(CircleShape).clickable(role = Role.Button) { intents.act(BoardIntent.ReopenBoard(board.id)) }.padding(8.dp),
                RunovaType.labelStrong,
                Color.White,
            )
        }
    }
}

// ---- Dragging

/** Where a held card is, and where it would land. */
@Stable
internal class CardDrag {
    var card by mutableStateOf<CardTileView?>(null)
    var at by mutableStateOf(Offset.Zero)
    /** From the finger to the corner of the card. */
    var grip = Offset.Zero
    var size = Offset.Zero
    /** The list, and the place in it without the held card. */
    var target by mutableStateOf<Pair<Long, Int>?>(null)
    var origin = Offset.Zero
    private var droppedAt = 0L

    val lists = mutableMapOf<Long, Rect>()
    val cards = mutableMapOf<Long, Pair<Long, Rect>>()

    fun start(point: Offset, board: BoardView): Boolean {
        val root = point + origin
        val (id, place) = cards.entries.firstOrNull { (_, place) ->
            place.second.contains(root) && lists[place.first]?.contains(root) == true
        } ?: return false
        val found = board.lists.firstNotNullOfOrNull { list -> list.cards.firstOrNull { it.id == id } }
        if (found == null || found.saving) return false
        val bounds = place.second
        grip = root - bounds.topLeft
        size = Offset(bounds.width, bounds.height)
        at = root
        card = found
        aim(board)
        return true
    }

    /** Which list the finger is over, and between which of its cards. */
    fun aim(board: BoardView) {
        val held = card ?: return
        val list = board.lists.firstOrNull { lists[it.id]?.let { bounds -> at.x in bounds.left..bounds.right } == true } ?: return
        val others = list.cards.filter { it.id != held.id }
        val middle = at.y - grip.y + size.y / 2
        val index = others.indexOfFirst { card ->
            cards[card.id]?.second?.let { middle < it.center.y } ?: false
        }
        target = list.id to if (index >= 0) index else others.size
    }

    /** The move to ask for, or null when it lands where it was. */
    fun drop(board: BoardView): BoardIntent? {
        val held = card ?: return null
        val (listId, index) = target ?: (0L to 0)
        val list = board.lists.firstOrNull { it.id == listId }
        card = null
        target = null
        droppedAt = System.nanoTime()
        if (list == null) return null
        if (list.cards.indexOfFirst { it.id == held.id } == index) return null
        val before = list.cards.filter { it.id != held.id }.getOrNull(index - 1)
        return BoardIntent.MoveCard(held.id, listId, if (before == null) PutAt.Top else PutAt.After(before.id))
    }

    fun cancel() {
        card = null
        target = null
        droppedAt = System.nanoTime()
    }

    /** A tap that ends a hold is not a tap on the card. */
    fun isTap() = card == null && System.nanoTime() - droppedAt > 300_000_000L
}

@Composable
private fun Columns(board: BoardView, pictures: List<String>, intents: BoardIntents, onList: (Long) -> Unit) {
    val drag = remember(board.id) { CardDrag() }
    val row = rememberLazyListState()
    val haptics = LocalHapticFeedback.current
    val density = LocalDensity.current
    val now by rememberUpdatedState(board)
    val edge = with(density) { 48.dp.toPx() }
    val columnStates = remember(board.id) { mutableMapOf<Long, LazyListState>() }

    BoxWithConstraints(
        Modifier
            .fillMaxSize()
            .imePadding()
            .onGloballyPositioned { drag.origin = it.boundsInRoot().topLeft }
            .then(
                if (!board.canWrite) {
                    Modifier
                } else {
                    Modifier.pointerInput(board.id) {
                        detectDragGesturesAfterLongPress(
                            onDragStart = { if (drag.start(it, now)) haptics.performHapticFeedback(HapticFeedbackType.LongPress) },
                            onDrag = { change, amount ->
                                if (drag.card != null) {
                                    change.consume()
                                    drag.at += amount
                                    drag.aim(now)
                                }
                            },
                            onDragEnd = { drag.drop(now)?.let(intents.act) },
                            onDragCancel = { drag.cancel() },
                        )
                    }
                },
            ),
    ) {
        val width: Dp = min(maxWidth - 56.dp, 320.dp)
        val wide = with(density) { maxWidth.toPx() }
        // Held at an edge, the board or the list under it moves along.
        val bottom = with(density) { maxHeight.toPx() }
        // -1, 0 or 1, across and down.
        val pull by remember(board.id, wide, bottom) {
            derivedStateOf {
                val at = drag.at - drag.origin
                when {
                    drag.card == null -> 0 to 0
                    at.x > wide - edge -> 1 to 0
                    at.x < edge -> -1 to 0
                    at.y > bottom - edge -> 0 to 1
                    at.y < edge * 1.6f -> 0 to -1
                    else -> 0 to 0
                }
            }
        }
        LaunchedEffect(pull) {
            val (across, down) = pull
            val step = with(density) { 9.dp.toPx() }
            while (across != 0 || down != 0) {
                withFrameNanos { }
                if (across != 0) row.scrollBy(step * across)
                if (down != 0) drag.target?.first?.let { columnStates[it] }?.scrollBy(step * down)
                drag.aim(now)
            }
        }
        LazyRow(
            Modifier.fillMaxSize(),
            state = row,
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            flingBehavior = rememberSnapFlingBehavior(row),
            userScrollEnabled = drag.card == null,
        ) {
            itemsIndexed(board.lists, key = { _, list -> list.id }) { at, list ->
                val state = rememberLazyListState()
                columnStates[list.id] = state
                ListColumn(list, at, board, pictures, drag, state, intents, Modifier.width(width).fillMaxHeight(), onList)
            }
            if (board.canWrite) {
                item(key = "add") { AddList(intents, Modifier.width(width)) }
            }
        }
        drag.card?.let { held ->
            val place = drag.at - drag.grip - drag.origin
            val wideCard = with(density) { drag.size.x.toDp() }
            Box(
                Modifier
                    .offset { IntOffset(place.x.roundToInt(), place.y.roundToInt()) }
                    .width(wideCard)
                    .rotate(2.5f)
                    .shadow(18.dp, RoundedCornerShape(11.dp))
                    .clearAndSetSemantics {},
            ) { CardTile(held, pictures) }
        }
    }
}

@Composable
private fun ListColumn(
    list: BoardListView,
    at: Int,
    board: BoardView,
    pictures: List<String>,
    drag: CardDrag,
    state: LazyListState,
    intents: BoardIntents,
    modifier: Modifier,
    onList: (Long) -> Unit,
) {
    var adding by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(16.dp)
    Box(modifier) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(Color(0xFF101319).copy(alpha = 0.66f))
                .border(1.dp, Color.White.copy(alpha = 0.07f), shape)
                .alpha(if (list.saving) 0.6f else 1f)
                .onGloballyPositioned {
                    // As tall as the board, so a card can be dropped under a short list.
                    val bounds = it.boundsInRoot()
                    drag.lists[list.id] = bounds.copy(bottom = maxOf(bounds.bottom, drag.origin.y + 4000f))
                },
        ) {
            list.color?.let { Box(Modifier.fillMaxWidth().height(4.dp).background(paintOf(it).solid)) }
            Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 4.dp, top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                RunovaText(list.name, Modifier.weight(1f).semantics { heading() }, RunovaType.labelStrong, Color.White, maxLines = 1)
                Box(
                    Modifier
                        .clip(CircleShape)
                        .background(if (list.overLimit) RunovaTheme.colors.severityCritical.copy(alpha = 0.28f) else Color.White.copy(alpha = 0.12f))
                        .padding(horizontal = 8.dp, vertical = 2.dp)
                        .semantics { contentDescription = if (list.overLimit) "${list.count} cards, over the limit" else "${list.count} cards" },
                ) { RunovaText(list.count, Modifier.clearAndSetSemantics {}, RunovaType.caption, Color.White) }
                IconButton(RunovaIcons.More, "Actions for the list ${list.name}", ink = Color.White.copy(alpha = 0.7f)) { onList(list.id) }
            }
            val target = drag.target?.takeIf { it.first == list.id }
            val held = drag.card
            val others = list.cards.filter { it.id != held?.id }
            LazyColumn(
                Modifier.weight(1f, fill = false),
                state = state,
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                userScrollEnabled = held == null,
            ) {
                if (list.cards.isEmpty() && target == null && !adding) {
                    item(key = "empty") {
                        RunovaText(
                            if (board.filterCount > 0u) "Nothing here with this filter." else "No cards yet.",
                            Modifier.padding(horizontal = 6.dp, vertical = 8.dp),
                            RunovaType.small,
                            Color.White.copy(alpha = 0.55f),
                        )
                    }
                }
                itemsIndexed(others, key = { _, card -> card.id }) { index, card ->
                    Column {
                        if (target?.second == index) Landing(drag)
                        CardTile(
                            card,
                            pictures,
                            Modifier
                                .onGloballyPositioned { drag.cards[card.id] = list.id to it.boundsInRoot() }
                                .clickable(enabled = !card.saving, role = Role.Button, onClickLabel = "Open") {
                                    if (drag.isTap()) intents.act(BoardIntent.OpenCard(card.id))
                                }
                                .semantics { customActions = moves(card, list, at, board, intents) },
                        )
                    }
                }
                if (held != null && target != null && target.second >= others.size) {
                    item(key = "landing") { Landing(drag) }
                }
            }
            if (board.canWrite) {
                if (adding) {
                    AddCard(list, intents) { adding = false }
                } else {
                    Row(
                        Modifier
                            .padding(6.dp)
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(11.dp))
                            .clickable(role = Role.Button) { adding = true }
                            .heightIn(min = 42.dp)
                            .padding(horizontal = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(9.dp),
                    ) {
                        RunovaIcon(RunovaIcons.Add, size = 13.dp, color = Color.White.copy(alpha = 0.75f))
                        RunovaText("Add a card", style = RunovaType.label, color = Color.White.copy(alpha = 0.85f))
                    }
                }
            } else {
                Box(Modifier.height(8.dp))
            }
        }
    }
}

/** Moving a card without dragging it, for a screen reader. */
private fun moves(card: CardTileView, list: BoardListView, at: Int, board: BoardView, intents: BoardIntents): List<CustomAccessibilityAction> {
    if (!board.canWrite || card.saving) return emptyList()
    val index = list.cards.indexOfFirst { it.id == card.id }
    fun action(label: String, intent: BoardIntent) = CustomAccessibilityAction(label) {
        intents.act(intent)
        true
    }
    return buildList {
        if (index > 0) {
            val before = list.cards.getOrNull(index - 2)
            add(action("Move up", BoardIntent.MoveCard(card.id, list.id, if (before == null) PutAt.Top else PutAt.After(before.id))))
        }
        list.cards.getOrNull(index + 1)?.let { add(action("Move down", BoardIntent.MoveCard(card.id, list.id, PutAt.After(it.id)))) }
        for (to in listOfNotNull(board.lists.getOrNull(at - 1), board.lists.getOrNull(at + 1))) {
            add(action("Move to ${to.name}", BoardIntent.MoveCard(card.id, to.id, PutAt.Top)))
        }
        add(action(if (card.done) "Open it again" else "Mark as done", BoardIntent.CompleteCard(card.id, !card.done)))
    }
}

/** The gap a held card would fall into. */
@Composable
private fun Landing(drag: CardDrag) {
    val height = with(LocalDensity.current) { drag.size.y.toDp() }
    Box(
        Modifier
            .padding(bottom = 8.dp)
            .fillMaxWidth()
            .height(min(height, 120.dp))
            .clip(RoundedCornerShape(11.dp))
            .background(Color.White.copy(alpha = 0.1f))
            .border(1.dp, Color.White.copy(alpha = 0.25f), RoundedCornerShape(11.dp)),
    )
}

@Composable
private fun AddCard(list: BoardListView, intents: BoardIntents, onClose: () -> Unit) {
    var title by remember { mutableStateOf("") }
    val add = {
        if (title.isNotBlank()) intents.act(BoardIntent.AddCard(list.id, title, false))
        title = ""
    }
    BackHandler(onBack = onClose)
    Column(Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        // Stays open, since cards are often written several at a time.
        RunovaTextField(title, { title = it }, "What has to be done", label = "New card in ${list.name}", onDone = add)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaButton("Add card", add, enabled = title.isNotBlank())
            RunovaButton("Close", onClose, kind = ButtonKind.Soft)
        }
    }
}

@Composable
private fun AddList(intents: BoardIntents, modifier: Modifier) {
    var open by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    val shape = RoundedCornerShape(16.dp)
    val add = {
        if (name.isNotBlank()) intents.act(BoardIntent.AddList(name))
        name = ""
        open = false
    }
    Box(modifier.clip(shape).background(Color.White.copy(alpha = 0.1f))) {
        if (open) {
            Column(Modifier.background(Color(0xFF101319).copy(alpha = 0.6f)).padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                RunovaTextField(name, { name = it }, "In review", label = "Name of the list", onDone = add)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    RunovaButton("Add list", add, enabled = name.isNotBlank())
                    RunovaButton("Close", { open = false }, kind = ButtonKind.Soft)
                }
            }
        } else {
            Row(
                Modifier.fillMaxWidth().clickable(role = Role.Button) { open = true }.padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                RunovaIcon(RunovaIcons.Add, size = 14.dp, color = Color.White)
                RunovaText("Add a list", style = RunovaType.labelStrong, color = Color.White)
            }
        }
    }
}

/** A card as it lies on a board: its cover, labels, title and what is on it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CardTile(card: CardTileView, pictures: List<String>, modifier: Modifier = Modifier) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(11.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.card)
            .border(1.dp, colors.foreground.copy(alpha = 0.08f), shape)
            .alpha(if (card.saving) 0.55f else 1f)
            .then(modifier)
            .semantics(mergeDescendants = true) { contentDescription = card.spoken },
    ) {
        Column(Modifier.clearAndSetSemantics {}) {
            val picture = boardPicture(card.picture, pictures)
            if (picture != null) {
                Image(picture, contentDescription = null, Modifier.fillMaxWidth().heightIn(max = 130.dp), contentScale = ContentScale.Crop)
            } else {
                card.coverColor?.let { Box(Modifier.fillMaxWidth().height(28.dp).background(paintOf(it).solid)) }
            }
            Column(Modifier.padding(horizontal = 11.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (card.labels.isNotEmpty()) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        card.labels.forEach { LabelPill(it) }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (card.done) RunovaIcon(RunovaIcons.Success, Modifier.padding(top = 2.dp), 14.dp, colors.success)
                    RunovaText(
                        card.title,
                        style = RunovaType.body.copy(
                            fontWeight = FontWeight.Medium,
                            textDecoration = if (card.done) TextDecoration.LineThrough else null,
                        ),
                        color = if (card.done) colors.mutedForeground else colors.foreground,
                    )
                }
                card.fields.forEach { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1) }
                CardMarks(card)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CardMarks(card: CardTileView) {
    val colors = RunovaTheme.colors
    val marks = card.due != null || card.described || card.comments > 0u || card.files > 0u || card.checklist != null || card.votes > 0u || card.template
    if (!marks && card.people.isEmpty()) return
    Row(verticalAlignment = Alignment.Bottom) {
        FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            if (card.template) Mark(RunovaIcons.Copy, "Template")
            card.due?.let { DuePill(it) }
            if (card.described) Mark(RunovaIcons.Timeline, null)
            if (card.comments > 0u) Mark(RunovaIcons.Comment, card.comments.toString())
            if (card.files > 0u) Mark(RunovaIcons.Attach, card.files.toString())
            card.checklist?.let { Mark(RunovaIcons.Checklist, it, if (card.checklistDone) colors.success else colors.mutedForeground) }
            if (card.votes > 0u) Mark(RunovaIcons.Like, card.votes.toString())
        }
        if (card.people.isNotEmpty()) People(card.people.take(3), card.people.size - 3)
    }
}

@Composable
private fun Mark(icon: String, text: String?, ink: Color = RunovaTheme.colors.mutedForeground) {
    Row(Modifier.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        RunovaIcon(icon, size = 11.dp, color = ink)
        if (text != null) RunovaText(text, style = RunovaType.caption, color = ink)
    }
}

/** A few people side by side, and how many more there are. */
@Composable
internal fun People(people: List<uniffi.runova_ffi.PersonChip>, more: Int = 0, size: Dp = 24.dp) {
    val colors = RunovaTheme.colors
    Row(horizontalArrangement = Arrangement.spacedBy((-5).dp), verticalAlignment = Alignment.CenterVertically) {
        people.forEach { person ->
            Box(Modifier.clip(CircleShape).background(colors.card).padding(1.5.dp)) { PersonDot(person, size) }
        }
        if (more > 0) RunovaText("+$more", Modifier.padding(start = 9.dp), RunovaType.caption, colors.mutedForeground)
    }
}

/** For a thing that is a button to the eye but not yet to a screen reader. */
internal fun Modifier.saysButton(label: String, onTap: () -> Unit): Modifier = semantics {
    role = Role.Button
    contentDescription = label
    onClick {
        onTap()
        true
    }
}

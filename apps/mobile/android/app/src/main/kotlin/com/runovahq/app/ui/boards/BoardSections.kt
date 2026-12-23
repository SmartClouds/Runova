package com.runovahq.app.ui.boards

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector2D
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.round
import androidx.compose.ui.unit.toSize
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import uniffi.runova_ffi.BoardIntent
import uniffi.runova_ffi.BoardSectionView
import uniffi.runova_ffi.BoardTileView
import uniffi.runova_ffi.BoardsScreen

private const val ACROSS = 2
private val Gap = 10.dp
private val TileHeight = 104.dp

/** A board in a section, which can also be in another one: a starred board is under its team too. */
private data class Spot(val section: String, val board: Long)

private data class Slot(val section: String, val index: Int)

/** Where a slot is in its section, counted in tiles. */
private fun cell(index: Int) = Offset((index % ACROSS).toFloat(), (index / ACROSS).toFloat())

/**
 * The boards as they are drawn. That is as the core has them, but while one is held, and until the
 * core has drawn the new order, it is as the finger left them. So nothing jumps back in between.
 */
@Stable
private class BoardArranger(first: List<BoardSectionView>) {
    private var core = first
    var sections by mutableStateOf(first)
        private set

    /** The board that is held, or on its way to its place after it. */
    var held by mutableStateOf<BoardTileView?>(null)
        private set
    var dragging by mutableStateOf(false)
        private set
    private var from = ""
    private var before = emptyList<Long>()
    private var droppedAt = 0L

    /** The top left corner of the held board, in the root. */
    var corner by mutableStateOf(Offset.Zero)
        private set
    var size by mutableStateOf(Offset.Zero)
        private set
    private var finger = Offset.Zero
    private var grip = Offset.Zero
    var origin = Offset.Zero

    /** Where the tiles go in the root. They stay put while the boards move between them. */
    val slots = mutableMapOf<Slot, Rect>()
    private val places = mutableMapOf<Spot, Animatable<Offset, AnimationVector2D>>()

    fun isHeld(section: String, board: Long) = held?.id == board && from == section

    /** A touch that ends a hold is not a tap on the board. */
    fun isTap() = held == null && System.nanoTime() - droppedAt > 300_000_000L

    fun place(section: String, board: Long, index: Int) =
        places.getOrPut(Spot(section, board)) { Animatable(cell(index), Offset.VectorConverter) }

    /** The core drew the boards again. While one is held that waits. */
    fun take(latest: List<BoardSectionView>, always: Boolean = false) {
        if (dragging || (!always && latest == core)) return
        core = latest
        sections = latest
    }

    /** Lets every board glide from where it is to where it belongs now. */
    suspend fun glide() = coroutineScope {
        val spots = mutableSetOf<Spot>()
        for (section in sections) {
            section.boards.forEachIndexed { index, board ->
                spots += Spot(section.title, board.id)
                val place = place(section.title, board.id, index)
                val to = cell(index)
                if (place.value != to) launch { place.animateTo(to, spring(Spring.DampingRatioNoBouncy, Spring.StiffnessMediumLow, Offset(0.002f, 0.002f))) }
            }
        }
        places.keys.retainAll(spots)
    }

    private fun boards(section: String) = sections.firstOrNull { it.title == section }?.boards.orEmpty()

    fun start(point: Offset): Boolean {
        val root = point + origin
        val (slot, bounds) = slots.entries.firstOrNull { it.value.contains(root) } ?: return false
        val section = sections.firstOrNull { it.title == slot.section && it.movable } ?: return false
        val board = section.boards.getOrNull(slot.index) ?: return false
        from = section.title
        before = section.boards.map { it.id }
        size = Offset(bounds.width, bounds.height)
        finger = root
        grip = root - bounds.topLeft
        held = board
        dragging = true
        corner = bounds.topLeft
        return true
    }

    fun drag(by: Offset): Boolean {
        finger += by
        corner = finger - grip
        return aim()
    }

    /** Puts the held board in the slot it is nearest to. True when that is another one than before. */
    fun aim(): Boolean {
        val board = held ?: return false
        val middle = finger - grip + size / 2f
        val boards = boards(from)
        val to = slots.entries
            .filter { it.key.section == from && it.key.index < boards.size }
            .minByOrNull { (it.value.center - middle).getDistanceSquared() }?.key?.index ?: return false
        val now = boards.indexOfFirst { it.id == board.id }
        if (now < 0 || now == to) return false
        put(from, now, to)
        return true
    }

    private fun put(section: String, now: Int, to: Int) {
        sections = sections.map { each ->
            if (each.title != section) {
                each
            } else {
                each.copy(boards = each.boards.toMutableList().apply { add(to, removeAt(now)) })
            }
        }
    }

    /** Moves a board without a hold, and says what to ask for. */
    fun step(section: String, index: Int, by: Int): BoardIntent {
        put(section, index, index + by)
        return BoardIntent.ArrangeBoards(boards(section).map { it.id })
    }

    /** What to ask for, or null when the board is where it was. */
    fun drop(): BoardIntent? {
        dragging = false
        droppedAt = System.nanoTime()
        val now = boards(from).map { it.id }
        return if (now == before) null else BoardIntent.ArrangeBoards(now)
    }

    fun cancel() {
        dragging = false
        droppedAt = System.nanoTime()
        sections = core
    }

    /** The board that was let go glides into its slot. */
    suspend fun settle() {
        val index = boards(from).indexOfFirst { it.id == held?.id }
        slots[Slot(from, index)]?.let { slot ->
            val way = spring(Spring.DampingRatioNoBouncy, Spring.StiffnessMedium, Offset.VisibilityThreshold)
            Animatable(corner, Offset.VectorConverter).animateTo(slot.topLeft, way) { corner = value }
        }
        droppedAt = System.nanoTime()
        held = null
    }
}

/**
 * The boards section by section, two to a row. A hold picks one up, and the others make room for it
 * under the finger.
 */
@Composable
internal fun BoardSections(screen: BoardsScreen, intents: BoardIntents) {
    // Two teams can have one name, and a list takes no key twice.
    val latest = remember(screen.sections) {
        val seen = mutableMapOf<String, Int>()
        screen.sections.map { it.copy(title = it.title + "\u200b".repeat(seen.merge(it.title, 1, Int::plus)!! - 1)) }
    }
    val arranger = remember { BoardArranger(latest) }
    val now by rememberUpdatedState(latest)
    LaunchedEffect(latest, arranger.dragging) { arranger.take(latest) }
    LaunchedEffect(arranger.sections) { arranger.glide() }

    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val density = LocalDensity.current
    val act by rememberUpdatedState(intents.act)
    var settling by remember { mutableStateOf<Job?>(null) }
    fun letGo(ask: BoardIntent?) {
        ask?.let(act)
        settling = scope.launch {
            arranger.settle()
            // The core draws an order at once. If it had nothing to draw, it knows better.
            delay(1500)
            arranger.take(now, always = true)
        }
    }

    BoxWithConstraints(
        Modifier
            .fillMaxSize()
            .onGloballyPositioned { arranger.origin = it.positionInRoot() }
            .pointerInput(Unit) {
                detectDragGesturesAfterLongPress(
                    onDragStart = { point ->
                        settling?.cancel()
                        if (arranger.start(point)) haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                    },
                    onDrag = { change, amount ->
                        if (arranger.dragging) {
                            change.consume()
                            if (arranger.drag(amount)) haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                        }
                    },
                    onDragEnd = { if (arranger.dragging) letGo(arranger.drop()) },
                    onDragCancel = {
                        if (arranger.dragging) {
                            arranger.cancel()
                            letGo(null)
                        }
                    },
                )
            },
    ) {
        // Held at the top or the bottom, the page moves along.
        val edge = with(density) { 56.dp.toPx() }
        val bottom = with(density) { maxHeight.toPx() }
        val pull by remember(bottom) {
            derivedStateOf {
                val top = arranger.corner.y - arranger.origin.y
                when {
                    !arranger.dragging -> 0
                    top + arranger.size.y > bottom - edge / 2 -> 1
                    top < edge / 2 -> -1
                    else -> 0
                }
            }
        }
        LaunchedEffect(pull) {
            val step = with(density) { 8.dp.toPx() }
            while (pull != 0) {
                withFrameNanos { }
                list.scrollBy(step * pull)
                arranger.aim()
            }
        }
        LazyColumn(
            Modifier.fillMaxSize(),
            state = list,
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(Gap),
            userScrollEnabled = !arranger.dragging,
        ) {
            arranger.sections.forEach { section ->
                item(key = "title-${section.title}") {
                    RunovaText(section.title, Modifier.padding(top = 6.dp).semantics { heading() }, RunovaType.labelStrong)
                }
                // By their number, or the page would follow the first board when that one moves.
                itemsIndexed(section.boards.chunked(ACROSS), key = { row, _ -> "${section.title}-$row" }) { row, boards ->
                    Row(horizontalArrangement = Arrangement.spacedBy(Gap)) {
                        boards.forEachIndexed { column, board ->
                            key(board.id) {
                                BoardSlot(board, section, row * ACROSS + column, screen.pictures, arranger, intents, Modifier.weight(1f))
                            }
                        }
                        if (boards.size < ACROSS) Box(Modifier.weight(1f))
                    }
                }
            }
        }
        arranger.held?.let { HeldBoard(it, screen.pictures, arranger) }
    }
}

/** One place in the grid, and the board that is in it or gliding to it. */
@Composable
private fun BoardSlot(
    board: BoardTileView,
    section: BoardSectionView,
    index: Int,
    pictures: List<String>,
    arranger: BoardArranger,
    intents: BoardIntents,
    modifier: Modifier,
) {
    val slot = Slot(section.title, index)
    val place = arranger.place(section.title, board.id, index)
    DisposableEffect(slot) { onDispose { arranger.slots.remove(slot) } }
    Box(
        modifier
            .height(TileHeight)
            .onGloballyPositioned { arranger.slots[slot] = Rect(it.positionInRoot(), it.size.toSize()) },
    ) {
        if (arranger.isHeld(section.title, board.id)) {
            Box(Modifier.fillMaxSize().border(1.dp, RunovaTheme.colors.mutedForeground.copy(alpha = 0.35f), RoundedCornerShape(14.dp)))
        } else {
            val moves = if (!section.movable) {
                emptyList()
            } else {
                listOf("Move earlier" to -1, "Move later" to 1).filter { (_, by) -> index + by in section.boards.indices }.map { (label, by) ->
                    CustomAccessibilityAction(label) {
                        intents.act(arranger.step(section.title, index, by))
                        true
                    }
                }
            }
            BoardTile(
                board,
                pictures,
                intents,
                Modifier
                    .fillMaxWidth()
                    .graphicsLayer {
                        val away = place.value - cell(index)
                        translationX = away.x * (size.width + Gap.toPx())
                        translationY = away.y * (size.height + Gap.toPx())
                    }
                    .semantics { customActions = moves },
                arranger::isTap,
            )
        }
    }
}

/** The held board, a little larger and over all others. */
@Composable
private fun HeldBoard(board: BoardTileView, pictures: List<String>, arranger: BoardArranger) {
    var up by remember { mutableStateOf(false) }
    LaunchedEffect(arranger.dragging) { up = arranger.dragging }
    val lift by animateFloatAsState(if (up) 1f else 0f, spring(stiffness = Spring.StiffnessMedium), label = "lift")
    val width = with(LocalDensity.current) { arranger.size.x.toDp() }
    Box(
        Modifier
            .offset { (arranger.corner - arranger.origin).round() }
            .width(width)
            .graphicsLayer {
                scaleX = 1f + 0.05f * lift
                scaleY = scaleX
            }
            .shadow((18 * lift).dp, RoundedCornerShape(14.dp))
            .clearAndSetSemantics {},
    ) { BoardTile(board, pictures, BoardIntents(), Modifier.fillMaxWidth()) }
}

package com.runovahq.app.ui.boards

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import uniffi.runova_ffi.BoardDashboardView
import uniffi.runova_ffi.BoardIntent
import uniffi.runova_ffi.BoardTimelineView
import uniffi.runova_ffi.BoardView
import uniffi.runova_ffi.CalendarBarView
import uniffi.runova_ffi.CalendarWeekView
import uniffi.runova_ffi.CardTileView
import uniffi.runova_ffi.ChoiceView
import uniffi.runova_ffi.DueTone
import uniffi.runova_ffi.LaneBy
import uniffi.runova_ffi.StatRowView
import uniffi.runova_ffi.TimelineScale

/** The opaque panel the other views are drawn on, over the board's background. */
@Composable
private fun ViewPanel(content: @Composable () -> Unit) {
    val colors = RunovaTheme.colors
    Box(
        Modifier
            .fillMaxSize()
            .padding(8.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(colors.background.copy(alpha = 0.97f)),
    ) { content() }
}

// ---- Table

/** A phone has no room for columns, so every row says what it has, and the order is picked above. */
@Composable
internal fun TableView(board: BoardView, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    val table = board.table ?: return
    var sorting by remember { mutableStateOf(false) }
    val sort = table.sorts.firstOrNull { it.value == table.sort }
    ViewPanel {
        Column {
            Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 8.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                RunovaText(board.shownLabel ?: "${table.rows.size} cards", Modifier.weight(1f), RunovaType.small, colors.mutedForeground)
                RunovaChip(
                    sort?.label.orEmpty() + if (table.down) ", turned round" else "",
                    { sorting = true },
                    icon = RunovaIcons.Sort,
                )
            }
            if (table.rows.isEmpty()) Quiet("No cards to show.", Modifier.padding(16.dp))
            LazyColumn(contentPadding = PaddingValues(8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                items(table.rows, key = { it.card.id }) { row ->
                    TableRow(row.card, row.list, row.listColor, board.canWrite, intents)
                }
            }
        }
    }
    if (sorting) {
        Sheet("Sort the cards", { sorting = false }) {
            table.sorts.forEach { each ->
                val on = each.value == table.sort
                MenuRow(
                    each.label,
                    detail = if (on && each.value != "board") "Tap again to turn it round" else null,
                    picked = on,
                    trailing = if (on && each.value != "board") {
                        { RunovaIcon(if (table.down) RunovaIcons.Down else RunovaIcons.Up, size = 12.dp, color = colors.mutedForeground) }
                    } else {
                        null
                    },
                ) {
                    intents.act(BoardIntent.SortTable(each.value))
                    if (!on) sorting = false
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TableRow(card: CardTileView, list: String, listColor: String?, canWrite: Boolean, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable(enabled = !card.saving, role = Role.Button) { intents.act(BoardIntent.OpenCard(card.id)) },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        DoneCircle(card.done, "Done: ${card.title}", canWrite && !card.saving) { intents.act(BoardIntent.CompleteCard(card.id, it)) }
        Column(Modifier.weight(1f).padding(vertical = 9.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            RunovaText(
                card.title,
                style = RunovaType.label.copy(textDecoration = if (card.done) TextDecoration.LineThrough else null),
                color = if (card.done) colors.mutedForeground else colors.foreground,
                maxLines = 2,
            )
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Box(Modifier.size(7.dp).clip(CircleShape).background(listColor?.let { paintOf(it).solid } ?: colors.mutedForeground.copy(alpha = 0.5f)))
                    RunovaText(list, style = RunovaType.small, color = colors.mutedForeground)
                }
                card.due?.let { DuePill(it) }
                card.labels.forEach { LabelPill(it) }
                card.checklist?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
                card.fields.forEach { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
            }
        }
        if (card.people.isNotEmpty()) Box(Modifier.padding(horizontal = 8.dp)) { People(card.people.take(2), card.people.size - 2, 22.dp) }
    }
}

// ---- Calendar

@Composable
internal fun CalendarView(board: BoardView, pictures: List<String>, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    val calendar = board.calendar ?: return
    var placing by remember { mutableStateOf(false) }
    ViewPanel {
        LazyColumn(contentPadding = PaddingValues(bottom = 16.dp)) {
            item(key = "month") {
                Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 4.dp, top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    RunovaText(calendar.title, Modifier.weight(1f).semantics { heading() }, RunovaType.title)
                    RunovaChip("Today", { intents.act(BoardIntent.ShowToday) })
                    IconButton(RunovaIcons.Back, "Month before") { intents.act(BoardIntent.ShowMonth(-1)) }
                    IconButton(RunovaIcons.Forward, "Month after") { intents.act(BoardIntent.ShowMonth(1)) }
                }
                Row(Modifier.padding(horizontal = 6.dp)) {
                    for (name in listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")) {
                        RunovaText(name, Modifier.weight(1f).padding(vertical = 6.dp).clearAndSetSemantics {}, RunovaType.caption, colors.mutedForeground, align = TextAlign.Center)
                    }
                }
            }
            items(calendar.weeks, key = { it.days.first().day }) { Week(it, intents) }
            item(key = "picked") {
                Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 8.dp, top = 16.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    RunovaText(calendar.pickedTitle, Modifier.weight(1f).semantics { heading() }, RunovaType.labelStrong)
                    if (board.canWrite && calendar.undated.isNotEmpty()) RunovaChip("Put a card here", { placing = true }, icon = RunovaIcons.Add)
                }
                if (calendar.pickedCards.isEmpty()) Quiet("Nothing on this day.", Modifier.padding(horizontal = 12.dp))
            }
            items(calendar.pickedCards, key = { it.id }) { card ->
                Box(Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) {
                    CardTile(card, pictures, Modifier.clickable(role = Role.Button) { intents.act(BoardIntent.OpenCard(card.id)) })
                }
            }
        }
    }
    if (placing) {
        Sheet("Due on ${calendar.pickedTitle}", { placing = false }) {
            calendar.undated.forEach { card ->
                MenuRow(card.title, icon = RunovaIcons.Calendar) {
                    intents.act(BoardIntent.PutOnDay(card.id, calendar.picked))
                    placing = false
                }
            }
        }
    }
}

private val BarHeight = 16.dp

@Composable
private fun Week(week: CalendarWeekView, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    BoxWithConstraints(
        Modifier
            .padding(horizontal = 6.dp)
            .fillMaxWidth()
            .height(84.dp)
            .drawBehind { drawRect(colors.foreground.copy(alpha = 0.08f), size = Size(size.width, 1.dp.toPx())) },
    ) {
        val day: Dp = maxWidth / 7
        Row(Modifier.fillMaxSize()) {
            week.days.forEach { each ->
                Column(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .background(if (each.picked) colors.primary.copy(alpha = 0.09f) else Color.Transparent)
                        .clickable(role = Role.Button) { intents.act(BoardIntent.PickDay(each.day)) }
                        .semantics(mergeDescendants = true) {
                            contentDescription = each.spoken
                            selected = each.picked
                        }
                        .padding(top = 4.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(
                        Modifier.size(22.dp).clip(CircleShape).background(if (each.today) colors.primary else Color.Transparent),
                        contentAlignment = Alignment.Center,
                    ) {
                        RunovaText(
                            each.number,
                            Modifier.clearAndSetSemantics {},
                            RunovaType.caption,
                            when {
                                each.today -> colors.primaryForeground
                                each.inMonth -> colors.foreground
                                else -> colors.mutedForeground.copy(alpha = 0.5f)
                            },
                        )
                    }
                    Box(Modifier.weight(1f))
                    if (each.hidden > 0u) {
                        RunovaText("+${each.hidden}", Modifier.clearAndSetSemantics {}.padding(bottom = 1.dp), RunovaType.caption.copy(fontSize = 10.sp), colors.mutedForeground)
                    }
                }
            }
        }
        // Drawn over the days and without a tap of their own: a day is a better target than a thin bar.
        week.bars.forEach { bar ->
            Bar(
                bar,
                Modifier
                    .offset(x = day * bar.from.toInt(), y = 28.dp + (BarHeight + 2.dp) * bar.row.toInt())
                    .width(day * (bar.to - bar.from + 1u).toInt())
                    .height(BarHeight)
                    .clearAndSetSemantics {},
            )
        }
    }
}

@Composable
private fun Bar(bar: CalendarBarView, modifier: Modifier) {
    val colors = RunovaTheme.colors
    val paint = bar.color?.let(::paintOf)
    val start = if (bar.starts) 5.dp else 0.dp
    val end = if (bar.ends) 5.dp else 0.dp
    Box(
        modifier
            .padding(start = if (bar.starts) 2.dp else 0.dp, end = if (bar.ends) 2.dp else 0.dp)
            .clip(RoundedCornerShape(topStart = start, bottomStart = start, topEnd = end, bottomEnd = end))
            .background((paint?.solid ?: colors.foreground.copy(alpha = 0.14f)).let { if (bar.done) it.copy(alpha = it.alpha * 0.45f) else it }),
        contentAlignment = Alignment.CenterStart,
    ) {
        if (bar.late && bar.starts) Box(Modifier.fillMaxHeight().width(3.dp).background(colors.severityCritical))
        RunovaText(
            bar.title,
            Modifier.padding(start = if (bar.late) 6.dp else 4.dp, end = 2.dp),
            RunovaType.caption.copy(fontSize = 10.sp, lineHeight = 12.sp, letterSpacing = (-0.1).sp),
            if (bar.done) colors.mutedForeground else paint?.ink ?: colors.foreground,
            maxLines = 1,
        )
    }
}

// ---- Timeline

private val LaneNames = listOf(LaneBy.LIST to "Lists", LaneBy.PERSON to "People", LaneBy.LABEL to "Labels")
private val Scales = listOf(TimelineScale.DAYS to "Days", TimelineScale.WEEKS to "Weeks", TimelineScale.MONTHS to "Months")
private val RowHeight = 30.dp

private fun dayWidth(scale: TimelineScale): Dp = when (scale) {
    TimelineScale.DAYS -> 38.dp
    TimelineScale.WEEKS -> 15.dp
    TimelineScale.MONTHS -> 5.dp
}

@Composable
internal fun TimelineView(board: BoardView, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    val timeline = board.timeline ?: return
    val day = dayWidth(timeline.scale)
    val across = rememberScrollState()
    val density = LocalDensity.current
    LaunchedEffect(timeline.scale, board.id) {
        across.scrollTo(with(density) { (day * timeline.today.toInt() - 90.dp).roundToPx() }.coerceAtLeast(0))
    }
    ViewPanel {
        Column {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(8.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ChoiceRow(LaneNames.map { it.second }, LaneNames.first { it.first == timeline.by }.second) { name ->
                    intents.act(BoardIntent.ShowLanes(LaneNames.first { it.second == name }.first, timeline.scale))
                }
                Box(Modifier.width(1.dp).height(20.dp).background(colors.foreground.copy(alpha = 0.12f)))
                ChoiceRow(Scales.map { it.second }, Scales.first { it.first == timeline.scale }.second) { name ->
                    intents.act(BoardIntent.ShowLanes(timeline.by, Scales.first { it.second == name }.first))
                }
            }
            timeline.undatedLabel?.let { RunovaText(it, Modifier.padding(horizontal = 14.dp), RunovaType.small, colors.mutedForeground) }
            if (timeline.lanes.isEmpty()) {
                Quiet("Cards with a date show up here.", Modifier.padding(16.dp))
            } else {
                Box(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState())) {
                    Column(Modifier.horizontalScroll(across).width(day * timeline.days.toInt())) {
                        TimelineHead(timeline, day)
                        timeline.lanes.forEach { lane ->
                            Box(
                                Modifier
                                    .fillMaxWidth()
                                    .height(26.dp + RowHeight * lane.rows.toInt() + 8.dp)
                                    .days(timeline, day),
                            ) {
                                lane.bars.forEach { bar ->
                                    val paint = bar.color?.let(::paintOf)
                                    val length = day * bar.days.toInt()
                                    Row(
                                        Modifier
                                            .offset(x = day * bar.from, y = 26.dp + RowHeight * bar.row.toInt())
                                            .heightIn(min = 26.dp)
                                            .clickable(role = Role.Button) { intents.act(BoardIntent.OpenCard(bar.cardId)) }
                                            .semantics(mergeDescendants = true) { contentDescription = bar.spoken },
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        Box(
                                            Modifier
                                                .width(length.coerceAtLeast(8.dp))
                                                .height(24.dp)
                                                .clip(RoundedCornerShape(7.dp))
                                                .background((paint?.solid ?: colors.mutedForeground.copy(alpha = 0.4f)).copy(alpha = if (bar.done) 0.45f else 1f))
                                                .border(1.5.dp, if (bar.late) colors.severityCritical else Color.Transparent, RoundedCornerShape(7.dp)),
                                        )
                                        RunovaText(bar.title, Modifier.clearAndSetSemantics {}, RunovaType.small, if (bar.done) colors.mutedForeground else colors.foreground, maxLines = 1)
                                    }
                                }
                            }
                        }
                    }
                    // The names of the lanes stay where they are while the days move under them.
                    Column(Modifier.clearAndSetSemantics {}) {
                        Box(Modifier.height(40.dp))
                        timeline.lanes.forEach { lane ->
                            Box(Modifier.height(26.dp + RowHeight * lane.rows.toInt() + 8.dp).padding(start = 8.dp, top = 4.dp)) {
                                Row(
                                    Modifier.clip(CircleShape).background(colors.popover.copy(alpha = 0.92f)).padding(horizontal = 8.dp, vertical = 2.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                                ) {
                                    lane.color?.let { Box(Modifier.size(7.dp).clip(CircleShape).background(paintOf(it).solid)) }
                                    RunovaText(lane.name, style = RunovaType.caption, maxLines = 1)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ChoiceRow(names: List<String>, picked: String, onPick: (String) -> Unit) {
    ChoiceChips(names.map { ChoiceView(it, it, null, "") }, picked, onPick)
}

/** The weekends behind a lane, and the line of today. */
@Composable
private fun Modifier.days(timeline: BoardTimelineView, day: Dp): Modifier {
    val colors = RunovaTheme.colors
    return drawBehind {
        val width = day.toPx()
        for (at in 0 until timeline.days.toInt()) {
            val weekday = (timeline.firstWeekday.toInt() + at) % 7
            if (weekday == 0 || weekday == 6) {
                drawRect(colors.foreground.copy(alpha = 0.035f), Offset(width * at, 0f), Size(width, size.height))
            }
        }
        drawRect(colors.primary, Offset(width * (timeline.today.toInt() + 0.5f), 0f), Size(1.5.dp.toPx(), size.height))
        drawRect(colors.foreground.copy(alpha = 0.08f), Offset(0f, size.height - 1), Size(size.width, 1f))
    }
}

@Composable
private fun TimelineHead(timeline: BoardTimelineView, day: Dp) {
    val colors = RunovaTheme.colors
    Box(Modifier.fillMaxWidth().height(40.dp).clearAndSetSemantics {}) {
        timeline.months.forEach { month ->
            RunovaText(
                month.label,
                Modifier.offset(x = day * month.at.toInt() + 6.dp, y = 2.dp).width((day * month.days.toInt() - 6.dp).coerceAtLeast(0.dp)),
                RunovaType.caption.copy(fontWeight = FontWeight.SemiBold),
                maxLines = 1,
            )
        }
        timeline.ticks.forEach { tick ->
            RunovaText(tick.label, Modifier.offset(x = day * tick.at.toInt() + 4.dp, y = 21.dp), RunovaType.caption, colors.mutedForeground, maxLines = 1)
        }
    }
}

// ---- Dashboard

@Composable
internal fun DashboardView(board: BoardView) {
    val colors = RunovaTheme.colors
    val stats = board.dashboard ?: return
    ViewPanel {
        LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item(key = "numbers") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Number(stats.open, "Open", stats.openDetail, colors.foreground, Modifier.weight(1f))
                        Number(stats.overdue, "Overdue", "Past the due date", if (stats.overdue > 0u) colors.severityCritical else colors.foreground, Modifier.weight(1f))
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Number(stats.soon, "Due soon", "In the next 7 days", colors.foreground, Modifier.weight(1f))
                        Number(stats.done, "Done", stats.doneDetail, colors.success, Modifier.weight(1f))
                    }
                }
            }
            item(key = "weeks") { Weeks(stats) }
            item(key = "lists") { Bars("Cards by list", stats.lists, "Open", "Done", colors.severityInfo, colors.success) { it.done } }
            item(key = "people") { Bars("Open cards by person", stats.people, "On time", "Overdue", colors.severityInfo, colors.severityCritical, inside = true) { it.overdue } }
            item(key = "labels") { Bars("Open cards by label", stats.labels, "On time", "Overdue", colors.severityInfo, colors.severityCritical, inside = true) { it.overdue } }
            item(key = "note") { Quiet("Templates and archived cards do not count.") }
        }
    }
}

@Composable
private fun Panel(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(14.dp)
    Box(modifier.clip(shape).background(colors.card).border(1.dp, colors.foreground.copy(alpha = 0.08f), shape).padding(14.dp)) { content() }
}

@Composable
private fun Number(value: UInt, name: String, detail: String, ink: Color, modifier: Modifier) {
    Panel(modifier.semantics(mergeDescendants = true) {}) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            RunovaText(value.toString(), style = RunovaType.heading.copy(fontSize = 28.sp, lineHeight = 32.sp, fontWeight = FontWeight.Bold), color = ink)
            RunovaText(name, style = RunovaType.labelStrong)
            RunovaText(detail, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground, maxLines = 1)
        }
    }
}

@Composable
private fun Weeks(stats: BoardDashboardView) {
    val colors = RunovaTheme.colors
    val most = stats.weeks.maxOfOrNull { it.done } ?: 0u
    Panel(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            RunovaText("Done each week", style = RunovaType.labelStrong)
            Row(Modifier.fillMaxWidth().height(110.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
                stats.weeks.forEach { week ->
                    Column(
                        Modifier.weight(1f).semantics(mergeDescendants = true) { contentDescription = "${week.label}: ${week.done} done" },
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        if (week.done > 0u) RunovaText(week.done.toString(), Modifier.clearAndSetSemantics {}, RunovaType.caption)
                        val share = if (most == 0u) 0f else week.done.toFloat() / most.toFloat()
                        Box(
                            Modifier
                                .fillMaxWidth()
                                .height(2.dp + 66.dp * share)
                                .clip(RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp))
                                .background(if (week.done > 0u) colors.success else colors.foreground.copy(alpha = 0.12f)),
                        )
                        RunovaText(week.label, Modifier.clearAndSetSemantics {}, RunovaType.caption.copy(fontSize = 9.sp), colors.mutedForeground, maxLines = 1)
                    }
                }
            }
        }
    }
}

/** Two parts in one bar. `inside` is for a second part that is some of the first and not beside it. */
@Composable
private fun Bars(title: String, rows: List<StatRowView>, first: String, second: String, one: Color, two: Color, inside: Boolean = false, other: (StatRowView) -> UInt) {
    val colors = RunovaTheme.colors
    if (rows.isEmpty()) return
    val most = rows.maxOf { it.open + if (inside) 0u else other(it) }.coerceAtLeast(1u)
    Panel(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
            RunovaText(title, Modifier.semantics { heading() }, RunovaType.labelStrong)
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                listOf(first to one, second to two).forEach { (name, paint) ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        Box(Modifier.size(8.dp).clip(CircleShape).background(paint))
                        RunovaText(name, style = RunovaType.caption, color = colors.mutedForeground)
                    }
                }
            }
            rows.forEach { row ->
                val b = other(row)
                val a = if (inside) row.open - b else row.open
                Column(
                    Modifier.semantics(mergeDescendants = true) { contentDescription = "${row.name}: $a $first, $b $second" },
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Row(Modifier.clearAndSetSemantics {}, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        row.color?.let { Box(Modifier.size(8.dp).clip(CircleShape).background(paintOf(it).solid)) }
                        RunovaText(row.name, Modifier.weight(1f), RunovaType.small, maxLines = 1)
                        RunovaText(if (b > 0u) "$a ${first.lowercase()}, $b ${second.lowercase()}" else "$a", style = RunovaType.caption, color = colors.mutedForeground)
                    }
                    Row(Modifier.fillMaxWidth().height(8.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                        if (a > 0u) Box(Modifier.weight(a.toFloat()).fillMaxHeight().clip(RoundedCornerShape(3.dp)).background(one))
                        if (b > 0u) Box(Modifier.weight(b.toFloat()).fillMaxHeight().clip(RoundedCornerShape(3.dp)).background(two))
                        val rest = most - a - b
                        if (rest > 0u) Box(Modifier.weight(rest.toFloat()))
                    }
                }
            }
        }
    }
}

/** The color a date has in a row of its own. */
internal fun isLate(tone: DueTone?) = tone == DueTone.OVERDUE
